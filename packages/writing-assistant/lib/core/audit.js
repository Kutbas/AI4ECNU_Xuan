/**
 * Claim–Evidence 对齐与草稿审计（技术方案 §8.2）。
 *
 * 原则：
 * - `supported` 必须有来源引用，且引用段落里能查到同一硬事实；来源为空绝不判 supported。
 * - 机器定位出来的来源一律标记 `auto_located=true`，必须人工确认后才能当依据。
 * - 因果推断、评价性表达无法机验，只能给 `needs_external_verification`，不假装已核实。
 * - 审核通过只代表「程序检查完成」，不是对外发布批准。
 */

import {
  compactText,
  evaluativeSpans,
  hardFacts,
  splitSentences,
} from './text.js'
import { searchIndex } from './search.js'

export const SUPPORT_VALUES = [
  'supported',
  'partial',
  'unsupported',
  'conflict',
  'needs_external_verification',
]

function paragraphText(corpus, sourceId, paragraphId) {
  const entry = corpus.sources.get(sourceId)
  if (!entry) return null
  const paragraph = entry.paragraphs.find(p => p.paragraph_id === paragraphId)
  return paragraph ? paragraph.text : null
}

const YEAR_ANY_RE = /(?:19|20)\d{2}\s*年/g

/** 取前 N 个字符作为可读证据句。 */
function quoteOf(text, max = 180) {
  const source = String(text ?? '').replace(/\s+/g, '')
  return source.length <= max ? source : `${source.slice(0, max)}…`
}

function summarizeRefs(refs) {
  return refs.map(ref => `${ref.source_id}:${(ref.paragraph_ids ?? []).join(',')}`).join(' ')
}

/**
 * 单个主张的判定。
 * @param {{claim_id: string, text_span: string, source_refs?: Array<{source_id: string, paragraph_ids: string[]}>}} claim
 * @param {{corpus: any, allowedSourceIds: string[]}} context
 */
function evaluateClaim(claim, context) {
  const { corpus, allowedSourceIds } = context
  const span = String(claim.text_span ?? '').trim()
  const refs = Array.isArray(claim.source_refs) ? claim.source_refs.filter(Boolean) : []
  const issues = []

  const facts = hardFacts(span)
  const result = {
    claim_id: claim.claim_id,
    text_span: span,
    source_refs: refs,
    support: 'unsupported',
    review_status: claim.review_status === 'approved' ? 'approved' : 'unreviewed',
    evidence_quote: '',
    facts_checked: facts.map(f => f.value),
    facts_missing: [],
    auto_located: Boolean(claim.auto_located),
    note: '',
  }

  if (span === '') {
    result.note = '空主张，已忽略'
    return { claim: result, issues }
  }

  // 1) 来源为空 → unsupported（不能因为"看起来对"就判支持）
  if (refs.length === 0) {
    result.note = '没有任何来源引用：判定为 unsupported，必须补出处或标为待核实'
    issues.push({
      kind: 'missing_source',
      severity: 'blocking',
      text_span: span,
      message: '硬事实主张没有来源引用',
      claim_id: claim.claim_id,
    })
    return { claim: result, issues }
  }

  // 2) 来源必须存在、可定位，且在允许范围内
  const resolved = []
  for (const ref of refs) {
    const sourceId = String(ref.source_id ?? '')
    const paragraphIds = Array.isArray(ref.paragraph_ids) ? ref.paragraph_ids.map(String) : []
    if (!corpus.sources.has(sourceId)) {
      issues.push({
        kind: 'invalid_source',
        severity: 'blocking',
        text_span: span,
        message: `引用了不存在的素材 ${sourceId}`,
        claim_id: claim.claim_id,
      })
      continue
    }
    if (allowedSourceIds.length > 0 && !allowedSourceIds.includes(sourceId)) {
      issues.push({
        kind: 'source_out_of_scope',
        severity: 'blocking',
        text_span: span,
        message: `${sourceId} 不在本任务已授权的素材范围内，不能作为依据`,
        claim_id: claim.claim_id,
      })
      continue
    }
    for (const paragraphId of paragraphIds) {
      const text = paragraphText(corpus, sourceId, paragraphId)
      if (text === null) {
        issues.push({
          kind: 'invalid_paragraph',
          severity: 'blocking',
          text_span: span,
          message: `引用了 ${sourceId} 中不存在的段落 ${paragraphId}`,
          claim_id: claim.claim_id,
        })
        continue
      }
      resolved.push({ source_id: sourceId, paragraph_id: paragraphId, text })
    }
  }

  if (resolved.length === 0) {
    result.support = 'unsupported'
    result.note = '来源引用无法解析到任何段落'
    return { claim: result, issues }
  }

  const haystack = compactText(resolved.map(item => item.text).join(' '))
  const evidenceQuote = quoteOf(resolved.find(item => facts.some(f => compactText(item.text).includes(compactText(f.value))))?.text ?? resolved[0].text)
  result.evidence_quote = evidenceQuote

  // 3) 没有硬事实：评价性/推断性表达，机器无法核实
  if (facts.length === 0) {
    const evaluative = evaluativeSpans(span)
    result.support = 'needs_external_verification'
    result.note = evaluative.length > 0
      ? `含评价性表达「${evaluative.join('、')}」，需编辑确认是否成立且不过度`
      : '没有可机验的硬事实（年份/数量/引文/机构/荣誉），需编辑确认'
    issues.push({
      kind: 'no_hard_fact',
      severity: 'warning',
      text_span: span,
      message: result.note,
      claim_id: claim.claim_id,
    })
    return { claim: result, issues }
  }

  // 4) 硬事实逐项在引用段落中比对
  const matched = []
  const missing = []
  for (const fact of facts) {
    if (haystack.includes(compactText(fact.value))) matched.push(fact.value)
    else missing.push(fact.value)
  }
  result.facts_checked = matched
  result.facts_missing = missing

  if (missing.length === 0) {
    result.support = 'supported'
    result.note = `全部 ${facts.length} 项硬事实均可在引用段落中检出`
    return { claim: result, issues }
  }

  if (matched.length > 0) {
    result.support = 'partial'
    result.note = `部分硬事实未在引用段落中出现：${missing.join('、')}`
    issues.push({
      kind: 'partial_evidence',
      severity: 'warning',
      text_span: span,
      message: result.note,
      claim_id: claim.claim_id,
    })
    return { claim: result, issues }
  }

  // 5) 全部不匹配：区分"冲突"与"无支持"
  const spanYears = [...new Set([...span.matchAll(YEAR_ANY_RE)].map(m => m[0].replace(/\s+/g, '')))]
  const refYears = [...new Set([...resolved.map(i => i.text).join(' ').matchAll(YEAR_ANY_RE)].map(m => m[0].replace(/\s+/g, '')))]
  const hasYearConflict = spanYears.length > 0 && refYears.length > 0 && refYears.some(y => !spanYears.includes(y))
  if (hasYearConflict) {
    result.support = 'conflict'
    result.note = `时间冲突：主张含 ${spanYears.join('、')}，引用段落含 ${refYears.join('、')}，须人工裁定，不得自行取舍`
    issues.push({
      kind: 'conflict',
      severity: 'blocking',
      text_span: span,
      message: result.note,
      claim_id: claim.claim_id,
    })
    return { claim: result, issues }
  }

  result.support = 'unsupported'
  result.note = `引用段落中查不到以下硬事实：${missing.join('、')}`
  issues.push({
    kind: 'fact_not_found',
    severity: 'blocking',
    text_span: span,
    message: result.note,
    claim_id: claim.claim_id,
  })
  return { claim: result, issues }
}

/** 从草稿中抽取含硬事实的句子作为候选主张，并机器定位来源（标记自动定位）。 */
function autoExtractClaims({ draftText, allowedSourceIds, index, maxClaims }) {
  const sentences = splitSentences(draftText)
  const claims = []
  let counter = 0
  for (const sentence of sentences) {
    const trimmed = sentence.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const facts = hardFacts(trimmed)
    if (facts.length === 0) continue
    counter += 1
    if (counter > maxClaims) break
    const { results } = searchIndex(index, trimmed, {
      sourceIds: allowedSourceIds,
      limit: 2,
      excerptChars: 160,
      minScore: 1.5,
    })
    claims.push({
      claim_id: `A${String(counter).padStart(3, '0')}`,
      text_span: trimmed,
      source_refs: results.length === 0
        ? []
        : [{ source_id: results[0].source_id, paragraph_ids: [results[0].paragraph_id] }],
      auto_located: results.length > 0,
    })
  }
  return claims
}

/** 在草稿里为未核实主张插入可见标记。 */
function markDraft(draftText, claims) {
  let output = draftText
  for (const claim of claims) {
    if (claim.support === 'supported') continue
    const span = claim.text_span
    if (!span) continue
    const at = output.indexOf(span)
    if (at < 0) continue
    const marker = claim.support === 'conflict'
      ? `【冲突待裁定:${claim.claim_id}】`
      : `【待核实:${claim.claim_id}】`
    const insertAt = at + span.length
    if (output.slice(insertAt, insertAt + marker.length) === marker) continue
    output = output.slice(0, insertAt) + marker + output.slice(insertAt)
  }
  return output
}

/**
 * 移除未核实/冲突句子，得到"清洁稿"。
 * 清洁稿**不自动包含未经核实的主张**（技术方案 §6.1）。
 */
function cleanDraft(draftText, blockingSpans) {
  const sentences = splitSentences(draftText)
  const kept = sentences.filter(sentence => {
    const trimmed = sentence.trim()
    if (trimmed === '') return false
    return !blockingSpans.some(span => trimmed === span.trim() || trimmed.includes(span.trim()))
  })
  return kept.join('').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 审计主入口。
 * @param {object} input
 * @param {string} input.draftText
 * @param {Array<Record<string, any>>} [input.claims]
 * @param {{corpus: any, index: any}} input.context
 * @param {string[]} [input.allowedSourceIds]
 * @param {boolean} [input.autoLocate]
 * @param {boolean} [input.noSources] 任务已声明不引用素材（全校版允许先写后补材料）
 */
export function auditDraft(input) {
  const {
    draftText,
    claims: providedClaims,
    context,
    allowedSourceIds = [],
    autoLocate = true,
    noSources = false,
  } = input

  const draft = String(draftText ?? '')
  const { corpus, index } = context

  let claims = Array.isArray(providedClaims) && providedClaims.length > 0
    ? providedClaims.map((claim, i) => ({
      claim_id: claim.claim_id ?? `C${String(i + 1).padStart(3, '0')}`,
      text_span: String(claim.text_span ?? '').trim(),
      source_refs: Array.isArray(claim.source_refs) ? claim.source_refs : [],
      auto_located: Boolean(claim.auto_located),
      review_status: claim.review_status,
    }))
    : autoExtractClaims({
      draftText: draft,
      allowedSourceIds,
      index,
      maxClaims: 80,
    })

  const evaluated = []
  const issues = []
  for (const claim of claims) {
    const { claim: result, issues: claimIssues } = evaluateClaim(claim, { corpus, allowedSourceIds })
    evaluated.push(result)
    issues.push(...claimIssues)
  }

  // 覆盖检查：草稿里的硬事实是否都被主张覆盖（防止"有审计但漏句"）
  const coveredValues = new Set(
    evaluated.flatMap(claim => [...claim.facts_checked, ...claim.facts_missing].map(compactText)),
  )
  const uncovered = []
  for (const sentence of splitSentences(draft)) {
    const trimmed = sentence.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    for (const fact of hardFacts(trimmed)) {
      if (!coveredValues.has(compactText(fact.value))) {
        uncovered.push({ fact: fact.value, sentence: quoteOf(trimmed, 120) })
      }
    }
  }
  for (const item of uncovered) {
    issues.push({
      kind: 'uncovered_fact',
      severity: 'blocking',
      text_span: item.sentence,
      message: `草稿中的「${item.fact}」没有被任何主张覆盖，导出前必须补出处或删除`,
      claim_id: null,
    })
  }

  const counts = Object.fromEntries(SUPPORT_VALUES.map(value => [value, evaluated.filter(c => c.support === value).length]))
  const blockingSpans = evaluated
    .filter(claim => claim.support === 'unsupported' || claim.support === 'conflict')
    .map(claim => claim.text_span)

  if (noSources) {
    issues.push({
      kind: 'no_sources',
      severity: 'warning',
      text_span: '',
      message: '本任务声明不引用素材：全部事实都无法机器核对，导出前必须由人工逐条确认',
      claim_id: null,
    })
  }

  const withFacts = evaluated.filter(claim => claim.facts_checked.length + claim.facts_missing.length > 0).length
  const supportedWithFacts = evaluated.filter(claim => claim.support === 'supported').length

  return {
    summary: {
      claims: evaluated.length,
      ...counts,
      coverage_ratio: withFacts === 0 ? 0 : Number((supportedWithFacts / withFacts).toFixed(3)),
      blocking_issues: issues.filter(issue => issue.severity === 'blocking').length,
      warning_issues: issues.filter(issue => issue.severity === 'warning').length,
      uncovered_facts: uncovered.length,
      auto_located_claims: evaluated.filter(claim => claim.auto_located).length,
    },
    claims: evaluated,
    review_issues: issues,
    draft_with_markers: markDraft(draft, evaluated),
    safe_clean_draft: cleanDraft(draft, blockingSpans),
    statement: noSources
      ? '本任务未引用任何素材：所有主张均为 unsupported，只能作为草稿使用；审核通过只表示程序完成检查，不等于对外发布批准。'
      : '审核通过只表示程序完成检查，不等于对外发布批准；机器定位的来源必须人工确认。',
  }
}
