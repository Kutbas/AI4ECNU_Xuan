import assert from 'node:assert/strict'
import { loadCorpus } from '../packages/writing-assistant/lib/core/corpus.js'
import { buildIndex } from '../packages/writing-assistant/lib/core/search.js'
import { auditDraft } from '../packages/writing-assistant/lib/core/audit.js'
import { hardFacts, splitSentences } from '../packages/writing-assistant/lib/core/text.js'
import { libraryTest as test, corpusRoot } from './helpers.mjs'

async function setup() {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  return { corpus, index }
}

/** 从素材里挑一个含硬事实的句子，作为"有出处"的主张。 */
function pickSupportedSpan(corpus, sourceId) {
  const entry = corpus.sources.get(sourceId)
  for (const paragraph of entry.paragraphs) {
    for (const sentence of splitSentences(paragraph.text)) {
      const facts = hardFacts(sentence)
      if (facts.length > 0 && facts.every(fact => fact.kind !== 'org')) {
        return { span: sentence.trim(), paragraphId: paragraph.paragraph_id, paragraphText: paragraph.text }
      }
    }
  }
  throw new Error('素材中找不到可用于测试的硬事实句')
}

test('审计：引用正确段落的主张判为 supported', async () => {
  const { corpus, index } = await setup()
  const picked = pickSupportedSpan(corpus, 'S003')
  const audit = auditDraft({
    draftText: picked.span,
    claims: [{
      claim_id: 'C001',
      text_span: picked.span,
      source_refs: [{ source_id: 'S003', paragraph_ids: [picked.paragraphId] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.equal(audit.claims.length, 1)
  assert.equal(audit.claims[0].support, 'supported')
  assert.ok(audit.claims[0].evidence_quote.length > 0)
  assert.equal(audit.summary.blocking_issues, 0)
})

test('审计：没有来源的主张一律 unsupported 并阻断', async () => {
  const { corpus, index } = await setup()
  const span = '2023年，学校获评全国文明校园。'
  const audit = auditDraft({
    draftText: span,
    claims: [{ claim_id: 'C001', text_span: span, source_refs: [] }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.equal(audit.claims[0].support, 'unsupported')
  assert.ok(audit.review_issues.some(issue => issue.kind === 'missing_source' && issue.severity === 'blocking'))
})

test('审计：数字在引用段落里查不到 → unsupported', async () => {
  const { corpus, index } = await setup()
  const entry = corpus.sources.get('S003')
  const paragraph = entry.paragraphs.find(item => item.text.length > 40)
  const span = '该校累计开展 987 次活动。'
  const audit = auditDraft({
    draftText: span,
    claims: [{
      claim_id: 'C001',
      text_span: span,
      source_refs: [{ source_id: 'S003', paragraph_ids: [paragraph.paragraph_id] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.ok(['unsupported', 'partial'].includes(audit.claims[0].support))
  assert.ok(audit.claims[0].facts_missing.length > 0)
})

test('审计：时间冲突判为 conflict，不自行取舍', async () => {
  const { corpus, index } = await setup()
  const entry = corpus.sources.get('S003')
  let paragraph = null
  let sourceYear = null
  for (const item of entry.paragraphs) {
    const match = /((?:19|20)\d{2})年/.exec(item.text)
    if (match) {
      paragraph = item
      sourceYear = Number(match[1])
      break
    }
  }
  assert.ok(paragraph !== null, 'S003 中应存在含年份的段落')
  const conflictingYear = sourceYear + 5
  const span = `${conflictingYear}年，学校启动某项育人项目。`
  const audit = auditDraft({
    draftText: span,
    claims: [{
      claim_id: 'C001',
      text_span: span,
      source_refs: [{ source_id: 'S003', paragraph_ids: [paragraph.paragraph_id] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.equal(audit.claims[0].support, 'conflict')
  assert.ok(audit.review_issues.some(issue => issue.kind === 'conflict'))
})

test('审计：无硬事实的评价性表达 → needs_external_verification', async () => {
  const { corpus, index } = await setup()
  const entry = corpus.sources.get('S003')
  const paragraph = entry.paragraphs.find(item => item.text.length > 40)
  const span = '学校持续深入推进相关工作，取得显著成效。'
  const audit = auditDraft({
    draftText: span,
    claims: [{
      claim_id: 'C001',
      text_span: span,
      source_refs: [{ source_id: 'S003', paragraph_ids: [paragraph.paragraph_id] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.equal(audit.claims[0].support, 'needs_external_verification')
  assert.ok(audit.claims[0].note.includes('评价性'))
})

test('审计：越界素材不能当依据', async () => {
  const { corpus, index } = await setup()
  const picked = pickSupportedSpan(corpus, 'S001')
  const audit = auditDraft({
    draftText: picked.span,
    claims: [{
      claim_id: 'C001',
      text_span: picked.span,
      source_refs: [{ source_id: 'S001', paragraph_ids: [picked.paragraphId] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.equal(audit.claims[0].support, 'unsupported')
  assert.ok(audit.review_issues.some(issue => issue.kind === 'source_out_of_scope'))
})

test('审计：不存在的段落被拒绝', async () => {
  const { corpus, index } = await setup()
  const audit = auditDraft({
    draftText: '2021年，学校建成红色文化研究中心。',
    claims: [{
      claim_id: 'C001',
      text_span: '2021年，学校建成红色文化研究中心。',
      source_refs: [{ source_id: 'S003', paragraph_ids: ['P9999'] }],
    }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.ok(audit.review_issues.some(issue => issue.kind === 'invalid_paragraph'))
})

test('审计：自动抽取主张会标记机器定位并要求人工确认', async () => {
  const { corpus, index } = await setup()
  const entry = corpus.sources.get('S003')
  const paragraph = entry.paragraphs.find(item => item.text.includes('红色文化资源'))
  const supportedSentence = paragraph.text.split('。')[0]
  const draft = [
    '# 测试稿',
    '',
    `${supportedSentence}。`,
    '',
    '2029年，学校获评全国红色文化育人示范校。',
  ].join('\n')

  const audit = auditDraft({
    draftText: draft,
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.ok(audit.claims.length >= 1)
  assert.ok(audit.claims.some(claim => claim.auto_located), '自动定位的来源应被标记')
  assert.ok(audit.summary.uncovered_facts >= 0)
  // 编造的 2029 不可能被来源支持
  assert.ok(audit.claims.some(claim => claim.support === 'unsupported' || claim.support === 'partial'))
  assert.ok(!audit.safe_clean_draft.includes('2029年'), '清洁稿不得包含未核实主张')
})

test('审计：标记稿包含待核实标记而清洁稿不含', async () => {
  const { corpus, index } = await setup()
  const span = '2030年，学校建成 8 个红色育人基地。'
  const audit = auditDraft({
    draftText: `导语。${span}结尾。`,
    claims: [{ claim_id: 'C001', text_span: span, source_refs: [] }],
    context: { corpus, index },
    allowedSourceIds: ['S003'],
  })
  assert.ok(audit.draft_with_markers.includes('【待核实:C001】'))
  assert.ok(!audit.safe_clean_draft.includes('2030年'))
  assert.ok(audit.statement.includes('不等于对外发布批准'))
})
