import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVerification, buildWorkbenchState, summarizeWorkbench } from '../packages/writing-assistant/lib/core/workbench.js'

const EMPTY_CORPUS = {
  materials: [],
  sources: new Map(),
  stats: { materials: 0, paragraphs: 0, images: 0 },
  warnings: [],
}

function makeTask(overrides = {}) {
  return {
    task_id: 'T20261126120000-TEST',
    status: 'REVIEW_REQUIRED',
    user_request: '写一篇经验案例',
    source_ids: ['S001'],
    no_sources: false,
    method_id: 'pattern-case',
    method_reason: [],
    outline_version: 1,
    outline_md: '## 一、建设思路',
    draft_version: 1,
    drafts: [],
    review_issues: [],
    history: [],
    exports: [],
    ...overrides,
  }
}

function claim(overrides = {}) {
  return {
    claim_id: 'C001',
    text_span: '2025年建成一站式学生社区',
    support: 'unsupported',
    note: '引用段落中查不到以下硬事实：2025年',
    evidence_quote: '社区于2024年投入使用',
    facts_missing: ['2025年'],
    source_refs: [{ source_id: 'S001', paragraph_ids: ['P0008', 'P0009'] }],
    auto_located: false,
    ...overrides,
  }
}

test('待核实：只把非 supported 的主张列成条目，并统计已核实数', () => {
  const latestDraft = {
    version: 1,
    audit_claims: [
      claim({ claim_id: 'C001', support: 'supported' }),
      claim({ claim_id: 'C002', support: 'unsupported' }),
      claim({ claim_id: 'C003', support: 'partial', note: '部分硬事实未出现：300人' }),
      claim({ claim_id: 'C004', support: 'conflict', note: '时间冲突' }),
      claim({ claim_id: 'C005', support: 'needs_external_verification', auto_located: true }),
    ],
    audit_summary: { claims: 5, supported: 1, partial: 1, unsupported: 1, conflict: 1, needs_external_verification: 1, blocking_issues: 2, warning_issues: 2 },
    audited_at: '2026-11-26T08:00:00.000Z',
  }

  const verification = buildVerification(makeTask(), latestDraft)
  assert.equal(verification.total, 4)
  assert.equal(verification.claims, 5)
  assert.equal(verification.counts.supported, 1)
  assert.equal(verification.counts.auto_located, 1)
  assert.deepEqual(verification.items.map(item => item.id), ['C002', 'C003', 'C004', 'C005'])
  assert.deepEqual(verification.items.map(item => item.support), ['unsupported', 'partial', 'conflict', 'needs_external_verification'])
  assert.equal(verification.audited_at, '2026-11-26T08:00:00.000Z')
  // 来源扁平化成 source:paragraph，便于一眼回原文
  assert.deepEqual(verification.items[0].sources, ['S001:P0008,P0009'])
  // 有判定明细时，同一条 claim 的 issue 不重复列
  assert.equal(verification.items.filter(item => item.id === 'C002').length, 1)
})

test('待核实：没有 claims 时退回 review_issues，claim_id 为空也算一条', () => {
  const task = makeTask({
    review_issues: [
      { kind: 'fact_not_found', severity: 'blocking', message: '查不到 2031年', text_span: '2031年建成', claim_id: 'A001' },
      { kind: 'uncovered_fact', severity: 'blocking', message: '草稿里出现未引用的事实：500万', text_span: '500万' },
      { kind: 'partial_evidence', severity: 'warning', message: '部分硬事实缺失', text_span: '3个学院', claim_id: 'A002' },
    ],
  })
  const verification = buildVerification(task, null)

  assert.equal(verification.total, 3)
  assert.equal(verification.claims, 0)
  assert.equal(verification.counts.blocking_issues, 2)
  assert.equal(verification.counts.warning_issues, 1)
  assert.equal(verification.counts.uncovered_facts, 1)
  assert.deepEqual(verification.items.map(item => item.support), ['unsupported', 'unsupported', 'partial'])
  assert.equal(verification.items[1].id, '')
  assert.equal(verification.items[1].reason, '草稿里出现未引用的事实：500万')
  // counts 必须和列出来的条目对得上，否则界面上会出现「chip 0 条、清单 3 条」
  assert.deepEqual(
    { unsupported: verification.counts.unsupported, partial: verification.counts.partial },
    { unsupported: 2, partial: 1 },
  )
})

test('待核实：没有任务时返回 null，空审计返回空清单', () => {
  assert.equal(buildVerification(null, null), null)
  const empty = buildVerification(makeTask({ review_issues: [] }), null)
  assert.equal(empty.total, 0)
  assert.deepEqual(empty.items, [])
})

test('待核实：条目上限 25 条，长文本被截断', () => {
  const claims = []
  for (let index = 1; index <= 30; index += 1) {
    claims.push(claim({
      claim_id: `C${String(index).padStart(3, '0')}`,
      text_span: `${index}号主张`.repeat(60),
      evidence_quote: '证据'.repeat(200),
    }))
  }
  const verification = buildVerification(makeTask(), { version: 1, audit_claims: claims })
  assert.equal(verification.total, 30)
  assert.equal(verification.items.length, 25)
  assert.equal(verification.truncated, true)
  assert.ok(verification.items[0].text.length <= 201)
  assert.ok(verification.items[0].evidence.length <= 161)
})

test('工作台快照：v3 带 task.verification，摘要里给出待核实统计', () => {
  const task = makeTask({
    drafts: [{
      version: 1,
      text_md: '正文',
      claims: [],
      audit_claims: [claim()],
      audit_summary: { claims: 1, supported: 0, unsupported: 1, blocking_issues: 1, warning_issues: 0 },
      audited_at: '2026-11-26T08:00:00.000Z',
    }],
  })
  const state = buildWorkbenchState({ corpus: EMPTY_CORPUS, task, methods: [] })

  assert.equal(state.kind, 'writing-workbench')
  assert.equal(state.version, 3)
  assert.equal(state.task.verification.total, 1)
  assert.equal(state.task.verification.items[0].id, 'C001')
  assert.equal(state.task.audit.summary.unsupported, 1, 'v1 的 audit 字段继续保留')
  assert.equal(state.task.draft.version, 1)

  const summary = summarizeWorkbench(state)
  assert.match(summary, /待核实 1 条/)
  assert.match(summary, /右侧栏/)
})

test('工作台快照：没有任务时 verification 为 null，摘要不崩', () => {
  const state = buildWorkbenchState({ corpus: EMPTY_CORPUS, task: null, methods: [] })
  assert.equal(state.task, null)
  const summary = summarizeWorkbench(state)
  assert.match(summary, /素材库/)
})
