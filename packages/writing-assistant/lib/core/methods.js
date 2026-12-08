/**
 * 写作方法路由（技术方案 §4.2 / §5.2）。
 *
 * 这里**不用 LLM 打黑箱分**：候选排序完全由显式规则构成，每条规则都能在输出里
 * 被解释（reason[]）、被否定（scope_warning[]）、被人工覆盖。
 * 方法库的适用条件来自 catalog/methods.json；本文件只补充「可检索的证据探针」。
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { compactText } from './text.js'
import { probeEvidence } from './search.js'

/** 内置规则：关键词、证据探针、反例条件。methods.json 决定名称与槽位。 */
export const METHOD_RULES = {
  'pattern-case': {
    strong: ['工作模式', '模式凝练', '总体模式', '机制体系', '格局', '育人模式'],
    weak: ['模式', '机制', '体系', '框架', '组成部分', '协同'],
    evidence: [
      { label: '目标依据', probes: ['工作目标', '思路', '原则', '定位'] },
      { label: '机制运行实例', probes: ['机制', '制度', '平台', '载体'], },
      { label: '可核验成效', probes: ['成效', '成果', '入选', '覆盖', '提升'] },
    ],
    avoidWhen: ['只是单个活动', '没有共同机制'],
    needsFacts: ['机制要素清单', '每个要素的实施载体', '可追溯的成效'],
  },
  'problem-driven': {
    strong: ['问题导向', '改革', '攻坚', '靶向', '瓶颈', '破解', '短板'],
    weak: ['问题', '难点', '痛点', '举措', '改革'],
    evidence: [
      { label: '问题的实例或业务依据', probes: ['问题', '困难', '不足', '挑战'] },
      { label: '举措与问题的映射', probes: ['举措', '推进', '建立', '完善', '实施'] },
      { label: '效果佐证', probes: ['成效', '成果', '数据', '增长', '提升'] },
    ],
    avoidWhen: ['没有问题证据', '只为凑标题'],
    needsFacts: ['真实的问题现象', '举措与问题的对应关系', '结果证据与时间边界'],
  },
  'experience-summary': {
    strong: ['经验', '典型案例', '示范', '启示', '可复制', '推广'],
    weak: ['做法', '总结', '协同', '案例'],
    evidence: [
      { label: '机制举措', probes: ['机制', '举措', '做法', '推进'] },
      { label: '相关成果', probes: ['成效', '成果', '覆盖', '获奖'] },
      { label: '可复用经验的事实依据', probes: ['启示', '经验', '复制', '推广'] },
    ],
    avoidWhen: ['项目仅在设想阶段'],
    needsFacts: ['已发生的实践', '成效证据', '可迁移条件的依据'],
  },
}

const EMPTY_RULE = { strong: [], weak: [], evidence: [], avoidWhen: [], needsFacts: [] }

function asList(value) {
  if (!Array.isArray(value)) return null
  return value.filter(item => item !== null && item !== undefined && item !== '')
}

function asEvidence(value) {
  if (!Array.isArray(value)) return null
  return value
    .map(item => {
      if (typeof item === 'string') return { label: item, probes: [item] }
      const label = String(item?.label ?? '').trim()
      const probes = Array.isArray(item?.probes) ? item.probes.map(String).filter(Boolean) : []
      return { label, probes: probes.length > 0 ? probes : (label === '' ? [] : [label]) }
    })
    .filter(item => item.probes.length > 0)
}

/**
 * 取一个方法的路由规则：内置规则 + `catalog/methods.json` 里那条自带的 `rules`。
 *
 * 为什么允许方法自带规则：关键词与证据探针原本写死在本文件里，只认那三个
 * method_id——宣传部想在素材库里加第四种写法时，非改代码不可。现在只要在
 * methods.json 里写一条（含 rules），路由就能按它自己的词表打分；
 * 不写 rules 的方法也仍然可用：靠文体匹配进入候选，只是不打关键词分。
 */
export function ruleOf(method) {
  const id = method && method.method_id ? String(method.method_id) : ''
  const base = METHOD_RULES[id] ?? EMPTY_RULE
  const raw = method && method.rules && typeof method.rules === 'object' ? method.rules : {}
  return {
    strong: asList(raw.strong) ?? base.strong ?? [],
    weak: asList(raw.weak) ?? base.weak ?? [],
    evidence: asEvidence(raw.evidence) ?? base.evidence ?? [],
    avoidWhen: asList(raw.avoid_when) ?? asList(raw.avoidWhen) ?? base.avoidWhen ?? [],
    needsFacts: asList(raw.needs_facts) ?? asList(raw.needsFacts) ?? base.needsFacts ?? [],
  }
}

/** 方法库出处：素材库里的 catalog/methods.json（可自行扩充）还是包内内置兜底。 */
export function methodSource(root) {
  const path = join(root, 'catalog', 'methods.json')
  return { path, exists: existsSync(path) }
}

const DOCUMENT_TYPE_MAP = [  { match: ['工作模式总结', '模式总结', '工作模式'], method: 'pattern-case' },
  { match: ['问题导向', '改革案例', '改革经验', '攻坚'], method: 'problem-driven' },
  { match: ['经验案例', '典型案例', '经验总结', '案例总结'], method: 'experience-summary' },
]

const CLAUSE_FOR_METHOD = {
  'pattern-case': 'ecnu-pattern-case',
  'problem-driven': 'ecnu-problem-driven',
  'experience-summary': 'ecnu-experience-summary',
}

/** 读取方法库。缺失时用内置骨架，不让路由整体失败。 */
export async function loadMethods(root) {
  const path = join(root, 'catalog', 'methods.json')
  if (!existsSync(path)) {
    return Object.entries(METHOD_RULES).map(([method_id, rule]) => ({
      method_id,
      name: method_id,
      slots: [],
      when_to_use: [],
      do_not_use: rule.avoidWhen,
      required_evidence: rule.needsFacts,
      skill: CLAUSE_FOR_METHOD[method_id],
    }))
  }
  const parsed = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(parsed)) throw new Error('catalog/methods.json 必须是数组')
  // 只认有 method_id 的条目：写错一条不该让整份方法库失效。
  const usable = parsed.filter(entry => entry && typeof entry === 'object' && typeof entry.method_id === 'string' && entry.method_id !== '')
  if (usable.length === 0) throw new Error('catalog/methods.json 里没有可用的方法（每条都要有 method_id）')
  return usable
}

function matchDocumentType(documentType) {
  if (!documentType) return []
  const needle = compactText(documentType)
  return DOCUMENT_TYPE_MAP.filter(entry => entry.match.some(key => needle.includes(compactText(key))))
    .map(entry => entry.method)
}

function countKeywordHits(compactRequest, keywords) {
  return keywords.filter(keyword => compactRequest.includes(compactText(keyword)))
}

/**
 * 方法推荐。
 * @param {object} input
 * @param {string} input.request 写作需求（自然语言）
 * @param {string} [input.documentType] 文体
 * @param {string[]} [input.selectedSourceIds] 已选素材
 * @param {Awaited<ReturnType<import('./corpus.js').loadCorpus>>} input.corpus
 * @param {ReturnType<import('./search.js').buildIndex>} input.index
 * @param {Array<Record<string, any>>} [input.methods]
 * @param {number} [input.limit]
 */
export function recommendMethods(input) {
  const {
    request = '',
    documentType = '',
    selectedSourceIds = [],
    corpus,
    index,
    methods,
    limit = 3,
  } = input

  const methodList = methods ?? Object.entries(METHOD_RULES).map(([method_id, rule]) => ({
    method_id,
    name: method_id,
    slots: [],
    when_to_use: [],
    do_not_use: rule.avoidWhen,
    required_evidence: rule.needsFacts,
    skill: CLAUSE_FOR_METHOD[method_id],
  }))

  const compactRequest = compactText(`${request} ${documentType}`)
  const documentTypeMethods = matchDocumentType(documentType || request)
  // 只有用户显式选定的素材才参与「证据是否充足」判断：拿范文库当证据会给所有方法
  // 刷出虚高的覆盖率（样本里必然出现"机制""成效"这类词）。
  const hasSelection = selectedSourceIds.length > 0
  const probeIds = hasSelection ? selectedSourceIds : []
  const scopeMaterials = selectedSourceIds
    .map(id => corpus.sources.get(id)?.material)
    .filter(Boolean)

  const coverage = scopeMaterials.length > 0
    ? countKeywordHits(compactRequest, ['尚未', '计划', '设想', '筹备', '刚启动'])
    : []

  const candidates = []

  for (const method of methodList) {
    const rule = ruleOf(method)
    const strongHits = countKeywordHits(compactRequest, rule.strong)
    const weakHits = countKeywordHits(compactRequest, rule.weak)
    // 文体匹配有两条路：内置的三类映射，或「文体名与方法名互相包含」——
    // 后者是为了让 methods.json 里新加的方法（例如「新闻通稿型」）在用户指名文体时
    // 也能被选中，而不必回头改这份代码。
    const name = compactText(String(method.name ?? ''))
    const typeHit = documentTypeMethods.includes(method.method_id)
      || (name.length >= 2 && compactText(documentType).length >= 2 && name.includes(compactText(documentType)))

    const preferredMaterials = scopeMaterials.filter(m => m.preferred_method === method.method_id)
    const sourceFitRatio = scopeMaterials.length === 0 ? 0 : preferredMaterials.length / scopeMaterials.length

    const evidenceChecks = rule.evidence.map(item => {
      const hits = hasSelection ? probeEvidence(index, item.probes, { sourceIds: probeIds, limit: 2 }) : []
      return {
        label: item.label,
        covered: hits.length > 0,
        anchors: hits.slice(0, 2).map(hit => `${hit.top.source_id}:${hit.top.paragraph_id}`),
      }
    })
    const coveredCount = evidenceChecks.filter(item => item.covered).length
    const coverageRatio = evidenceChecks.length === 0 ? 0 : coveredCount / evidenceChecks.length

    const warnings = []
    let score = 2.4 * strongHits.length + 0.8 * weakHits.length
    if (hasSelection) {
      score += 2.0 * sourceFitRatio + 2.6 * coverageRatio
    } else if (method.method_id !== 'generic-model') {
      warnings.push('尚未选择素材：无法判断证据是否充足，请先 select_sources 再做最终选择。')
    }
    if (typeHit) score += 3

    if (coverage.length > 0 && (method.method_id === 'pattern-case' || method.method_id === 'experience-summary')) {
      score -= 1.2
      warnings.push(`需求中出现「${coverage.join('、')}」等未落地表述：该方法要求已有实施与成效，不能把计划写成既成事实。`)
    }
    if (hasSelection && rule.evidence.length > 0 && coveredCount === 0) {
      warnings.push('当前素材范围内未检索到该方法需要的证据类型，只能先出提纲与待补材料清单。')
    }

    const reasons = []
    if (typeHit) reasons.push(`文体「${documentType || request}」直接对应该方法`)
    if (strongHits.length > 0) reasons.push(`需求关键词命中：${strongHits.join('、')}`)
    if (weakHits.length > 0) reasons.push(`需求弱相关词：${weakHits.join('、')}`)
    if (preferredMaterials.length > 0) {
      reasons.push(`已选素材中 ${preferredMaterials.map(m => m.source_id).join('、')} 属于该类方法的参考样本`)
    }
    if (coveredCount > 0) {
      reasons.push(`证据覆盖 ${coveredCount}/${evidenceChecks.length}：${evidenceChecks.filter(i => i.covered).map(i => i.label).join('、')}`)
    }
    if (reasons.length === 0) reasons.push('无直接匹配信号：仅在人工确认后使用')

    candidates.push({
      method_id: method.method_id,
      name: method.name ?? method.method_id,
      skill: method.skill ?? CLAUSE_FOR_METHOD[method.method_id] ?? null,
      score: Number(score.toFixed(2)),
      reason: reasons,
      slots: method.slots ?? [],
      required_evidence: method.required_evidence ?? rule.needsFacts,
      missing_evidence: evidenceChecks.filter(i => !i.covered).map(i => i.label),
      evidence_checks: evidenceChecks,
      scope_warning: [...(method.do_not_use ?? []), ...warnings, ...(rule.avoidWhen ?? [])].slice(0, 6),
      contraindications: method.do_not_use ?? [],
      sample_sources: (method.source_examples ?? []).concat(
        preferredMaterials.map(m => m.source_id).filter(id => !(method.source_examples ?? []).includes(id)),
      ),
    })
  }

  candidates.sort((a, b) => b.score - a.score)
  const top = candidates.slice(0, limit)

  const result = {
    request,
    document_type: documentType || null,
    scope_sources: hasSelection ? selectedSourceIds : [],
    candidates: top,
    notes: [],
  }

  if (top.length === 0 || top[0].score < 3) {
    result.candidates.push({
      method_id: 'generic-model',
      name: '通用基模模式（未做模板验证）',
      skill: null,
      score: 0,
      reason: ['当前素材与三类已蒸馏方法均不匹配'],
      slots: ['背景/目标', '主要做法', '结果与说明'],
      required_evidence: ['可核验的目标依据', '动作与主体', '结果证据'],
      missing_evidence: [],
      evidence_checks: [],
      scope_warning: [
        '该方法**没有经过样本验证**，不得声称「符合本校宣传文体规范」。',
        '若用户接受该模式，仍必须为每个数字、日期、机构、荣誉、引文提供来源。',
      ],
      contraindications: [],
      sample_sources: [],
    })
    result.notes.push('没有足够匹配的方法：默认给出通用模式，并明确标注未经验证。')
  }

  result.notes.push('方法选择只说明「写法是否合适」，不代表素材事实已核实或可公开引用。')
  return result
}
