/**
 * 预览模拟引擎（Node 端，仅在本地预览服务器里运行）。
 *
 * 关键点：不复制插件的业务规则——直接动态加载 packages/writing-assistant/lib/core/*.js，
 * 在 preview/.sim/library 这个独立临时素材库里跑真实的：
 *   - importText / importDocument / ensureLibrary（素材导入）
 *   - TaskStore（状态机、草稿版本、人工核实结论、导出）
 *   - auditDraft（证据审计）
 *   - buildWorkbenchState / buildFlow（工作台快照与流程块）
 * 浏览器里的 client.js 只是消费这里产出的快照；素材与任务都只写 .sim，不碰真实素材库。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { FLOW_SESSION } from './constants.js'
import type { FlowLogEntry, FlowPlanStep, FlowStatePayload } from './flow-types.js'
import type { TaskBrief, WorkbenchState } from './types.js'

const PREVIEW_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export interface ImportReport {
  status: string
  source_id?: string
  material?: Record<string, unknown>
  report?: { paragraphs?: number; images?: number; tables?: number; warnings?: string[] }
  message?: string
  [key: string]: unknown
}

export interface CoreMaterial {
  source_id: string
  title: string
  normalized_path?: string
  [key: string]: unknown
}

export interface CoreParagraph {
  paragraph_id: string
  text: string
  heading?: boolean
  level?: number
  images?: string[]
}

export interface CoreCorpus {
  root?: string
  materials: CoreMaterial[]
  sources: Map<string, { material: CoreMaterial; paragraphs: CoreParagraph[] }>
  stats: { materials: number; paragraphs: number; images: number }
  warnings: string[]
}

export interface CoreMethod {
  method_id: string
  name?: string
  [key: string]: unknown
}

export interface AuditClaimInput {
  claim_id?: string
  text_span: string
  source_refs?: Array<{ source_id: string; paragraph_ids: string[] }>
  auto_located?: boolean
}

export interface AuditClaimResult extends Record<string, unknown> {
  claim_id?: string
  support: string
  text_span: string
  evidence_quote?: string
  facts_missing?: string[]
  source_refs?: Array<{ source_id: string; paragraph_ids: string[] }>
  auto_located?: boolean
}

export interface AuditIssue extends Record<string, unknown> {
  kind?: string
  severity?: string
  message?: string
  text_span?: string
  claim_id?: string | null
}

export interface AuditResult {
  summary: Record<string, number>
  claims: AuditClaimResult[]
  review_issues: AuditIssue[]
  draft_with_markers: string
  safe_clean_draft: string
  statement: string
}

export interface DraftRecord {
  version: number
  text_md: string
  claims?: AuditClaimInput[]
  audit_claims?: AuditClaimResult[]
  audit_summary?: Record<string, number> | null
  audited_at?: string | null
  note?: string
  created_at?: string
  [key: string]: unknown
}

export interface TaskRecord {
  task_id: string
  status: string
  user_request?: string
  source_ids?: string[]
  no_sources?: boolean
  method_id?: string | null
  outline_md?: string
  outline_version?: number
  draft_version?: number
  drafts?: DraftRecord[]
  review_issues?: AuditIssue[]
  verification_reviews?: Record<string, { status: string; note?: string; by?: string; at?: string | null }>
  session_id?: string | null
  approved_by?: string | null
  exports?: Array<{ filename?: string; path?: string; at?: string }>
  history?: unknown[]
  [key: string]: unknown
}

export interface TaskStoreInstance {
  list(): Promise<Array<Record<string, any>>>
  get(taskId: string): Promise<TaskRecord>
  create(input: { userRequest: string; constraints?: Record<string, unknown>; sourceIds?: string[]; sessionId?: string | null }): Promise<TaskRecord>
  apply(taskId: string, action: string, payload?: Record<string, unknown>, options?: { sessionId?: string | null }): Promise<TaskRecord>
  saveDraft(taskId: string, input: { textMd: string; claims?: AuditClaimInput[]; audit?: unknown; note?: string }, options?: { sessionId?: string | null }): Promise<TaskRecord>
  markVerification(taskId: string, input: { claimId: string; status: string; note?: string; by?: string }, options?: { sessionId?: string | null }): Promise<TaskRecord>
  writeExport(taskId: string, input: { content: string; filename: string }, options?: { sessionId?: string | null }): Promise<string>
  cancel(taskId: string, note?: string, options?: { sessionId?: string | null }): Promise<TaskRecord>
}

type TaskStoreCtor = new (root: string) => TaskStoreInstance

export interface Core {
  ensureLibrary(root: string): Promise<unknown>
  libraryPaths(root: string): { root: string; inbox: string }
  importText(input: { root: string; text: string; metadata?: Record<string, unknown>; approvalStatus?: string }): Promise<ImportReport>
  importDocument(input: {
    root: string
    sourcePath: string
    filename?: string
    origin?: string
    metadata?: Record<string, unknown>
  }): Promise<ImportReport>
  loadMaterials(root: string): Promise<CoreMaterial[]>
  loadCorpus(root: string): Promise<CoreCorpus>
  buildIndex(corpus: CoreCorpus): unknown
  loadMethods(root: string): Promise<CoreMethod[]>
  auditDraft(input: {
    draftText: string
    claims?: AuditClaimInput[]
    context: { corpus: CoreCorpus; index: unknown }
    allowedSourceIds?: string[]
    noSources?: boolean
  }): AuditResult
  TaskStore: TaskStoreCtor
  STATUS_LABELS: Record<string, string>
  buildWorkbenchState(input: {
    corpus: CoreCorpus
    task?: TaskRecord | null
    methods?: CoreMethod[]
    library?: { root: string; inbox: string } | null
    sessionId?: string | null
    tasks?: TaskBrief[]
  }): WorkbenchState
  buildFlow(task: TaskRecord, latestDraft?: unknown): Record<string, unknown> | null
  inspectPreferences(root: string): Promise<{ text: string; path: string; exists: boolean; updatedAt: number | null }>
  writePreferences(root: string, text: string): Promise<{ text: string; path: string; updatedAt: number | null }>
  isInside(parent: string, child: string): boolean
}

const DEMO_REQUEST = '写一篇「课程改革」经验材料，投校内简报'
const SEED_PREFS = '汇报材料用庄重、平实的口吻；不要使用破折号。'

const SEED_MATERIALS = [
  {
    title: '示例材料一 · 工作模式总结',
    category: '工作模式总结',
    method: 'pattern-case',
    blocks: [
      '# 一、工作思路',
      '学校围绕立德树人根本任务，把红色校史资源融入日常育人全过程。',
      '# 二、实施内容',
      '建立跨部门协同机制，每年联合开展主题教研 8 场，覆盖教师 260 人次。',
      '# 三、特色做法',
      '建设教学资源库，并于 2023 年 12 月完成验收，向全区学校开放。',
      '# 四、实际成效',
      '形成 3 个可复制的教学模块，在区内 12 所学校推广。',
    ],
  },
  {
    title: '示例材料二 · 问题导向改革经验',
    category: '问题导向改革经验',
    method: 'problem-driven',
    blocks: [
      '# 一、主要问题',
      '课程、师资、评价三个环节存在衔接断点，各学段目标梯度不清。',
      '# 二、针对性举措',
      '组建跨学段教研共同体，按主题开展联合备课。',
      '累计开展联合教研 12 场，覆盖教师 300 人次。',
      '# 三、主要成果',
      '形成 3 个可复制的教学模块，向 12 所学校推广。',
      '相关做法已在校内推广。',
    ],
  },
  {
    title: '示例材料三 · 经验案例总结',
    category: '经验案例总结',
    method: 'experience-summary',
    blocks: [
      '# 一、建设思路',
      '以案例教学为抓手，推动经验从个案走向常态。',
      '# 二、特色举措',
      '建立典型案例库，每学期遴选 10 个示范案例。',
      '# 三、育人成效',
      '学生参与度较上年提升 18 个百分点。',
    ],
  },
]

function seedText(blocks: string[]): string {
  return blocks.join('\n\n') + '\n'
}

let corePromise: Promise<Core> | null = null

async function loadCore(): Promise<Core> {
  if (corePromise) return corePromise
  corePromise = (async () => {
    const coreDir = join(PREVIEW_DIR, '..', 'packages', 'writing-assistant', 'lib', 'core')
    const load = async (name: string): Promise<Record<string, any>> => {
      const url = pathToFileURL(join(coreDir, name)).href
      return import(url) as Promise<Record<string, any>>
    }
    const [bootstrap, importMod, corpusMod, searchMod, methodsMod, auditMod, tasksMod, workbenchMod, apiMod, pathsMod] = await Promise.all([
      load('bootstrap.js'),
      load('import.js'),
      load('corpus.js'),
      load('search.js'),
      load('methods.js'),
      load('audit.js'),
      load('tasks.js'),
      load('workbench.js'),
      load('api.js'),
      load('paths.js'),
    ])
    return {
      ensureLibrary: bootstrap.ensureLibrary as Core['ensureLibrary'],
      libraryPaths: bootstrap.libraryPaths as Core['libraryPaths'],
      importText: importMod.importText as Core['importText'],
      importDocument: importMod.importDocument as Core['importDocument'],
      loadMaterials: corpusMod.loadMaterials as Core['loadMaterials'],
      loadCorpus: corpusMod.loadCorpus as Core['loadCorpus'],
      buildIndex: searchMod.buildIndex as Core['buildIndex'],
      loadMethods: methodsMod.loadMethods as Core['loadMethods'],
      auditDraft: auditMod.auditDraft as Core['auditDraft'],
      TaskStore: tasksMod.TaskStore as TaskStoreCtor,
      STATUS_LABELS: workbenchMod.STATUS_LABELS as Record<string, string>,
      buildWorkbenchState: workbenchMod.buildWorkbenchState as Core['buildWorkbenchState'],
      buildFlow: workbenchMod.buildFlow as Core['buildFlow'],
      inspectPreferences: apiMod.inspectPreferences as Core['inspectPreferences'],
      writePreferences: apiMod.writePreferences as Core['writePreferences'],
      isInside: pathsMod.isInside as Core['isInside'],
    }
  })()
  return corePromise
}

interface FlowMeta {
  sessionId: string
  taskId: string | null
  stepIndex: number
  logs: FlowLogEntry[]
}

interface StepContext {
  core: Core
  store: TaskStoreInstance
  sim: Simulation
  sessionId: string
  taskId: string | null
}

interface StepResult {
  taskId?: string
  message: string
}

interface FlowStepDef extends FlowPlanStep {
  run(ctx: StepContext): Promise<StepResult>
}

function paragraphIdOf(paragraphs: CoreParagraph[], needle: string): string {
  const hit = paragraphs.find(paragraph => paragraph.text.includes(needle))
  if (!hit) throw new Error('模拟素材里找不到段落：' + needle)
  return hit.paragraph_id
}

function paragraphsOf(corpus: CoreCorpus, sourceId: string): CoreParagraph[] {
  const entry = corpus.sources.get(sourceId)
  if (!entry) throw new Error('模拟素材库缺少素材：' + sourceId)
  return entry.paragraphs
}

function buildDemoDraftV1(corpus: CoreCorpus): { text: string; claims: AuditClaimInput[] } {
  const s1 = paragraphsOf(corpus, 'S001')
  const s2 = paragraphsOf(corpus, 'S002')
  const p = {
    s1Lib: paragraphIdOf(s1, '教学资源库'),
    s1Result: paragraphIdOf(s1, '可复制的教学模块'),
    s2Problem: paragraphIdOf(s2, '衔接断点'),
    s2Joint: paragraphIdOf(s2, '联合教研'),
  }
  const text = [
    '## 一、主要问题',
    '',
    `课程、师资、评价三个环节存在衔接断点（S002:${p.s2Problem}），各学段目标梯度不清。`,
    '',
    '## 二、针对性举措',
    '',
    `累计开展联合教研 12 场，覆盖教师 300 人次（S002:${p.s2Joint}）。`,
    '',
    `近三年累计开展联合教研 15 场（S002:${p.s2Joint}）。`,
    '',
    `建设教学资源库，并于 2024 年建成并投入使用（S001:${p.s1Lib}）。`,
    '',
    '## 三、主要成果',
    '',
    `形成 3 个可复制的教学模块，在区内 12 所学校推广（S001:${p.s1Result}）。`,
  ].join('\n')
  const ref = (source_id: string, paragraph_ids: string[]): Array<{ source_id: string; paragraph_ids: string[] }> => [
    { source_id, paragraph_ids },
  ]
  const claims: AuditClaimInput[] = [
    { claim_id: 'C001', text_span: '累计开展联合教研 12 场，覆盖教师 300 人次', source_refs: ref('S002', [p.s2Joint]), auto_located: false },
    { claim_id: 'C002', text_span: '建设教学资源库，并于 2024 年建成并投入使用', source_refs: ref('S001', [p.s1Lib]), auto_located: false },
    { claim_id: 'C003', text_span: '形成 3 个可复制的教学模块，在区内 12 所学校推广', source_refs: ref('S001', [p.s1Result]), auto_located: true },
    { claim_id: 'C004', text_span: '近三年累计开展联合教研 15 场', source_refs: ref('S002', [p.s2Joint]), auto_located: false },
    { claim_id: 'C005', text_span: '课程、师资、评价三个环节存在衔接断点', source_refs: ref('S002', [p.s2Problem]), auto_located: false },
  ]
  return { text, claims }
}

function buildDemoDraftV2(corpus: CoreCorpus): { text: string; claims: AuditClaimInput[] } {
  const s1 = paragraphsOf(corpus, 'S001')
  const s2 = paragraphsOf(corpus, 'S002')
  const p = {
    s1Lib: paragraphIdOf(s1, '教学资源库'),
    s2Problem: paragraphIdOf(s2, '衔接断点'),
    s2Joint: paragraphIdOf(s2, '联合教研'),
    s2Result: paragraphIdOf(s2, '可复制的教学模块'),
  }
  const text = [
    '## 一、主要问题',
    '',
    `课程、师资、评价三个环节存在衔接断点（S002:${p.s2Problem}），各学段目标梯度不清。`,
    '',
    '## 二、针对性举措',
    '',
    `累计开展联合教研 12 场，覆盖教师 300 人次（S002:${p.s2Joint}）。`,
    '',
    `建设教学资源库，并于 2023 年 12 月完成验收，向全区学校开放（S001:${p.s1Lib}）。`,
    '',
    '## 三、主要成果',
    '',
    `形成 3 个可复制的教学模块，向 12 所学校推广（S002:${p.s2Result}）。`,
  ].join('\n')
  const ref = (source_id: string, paragraph_ids: string[]): Array<{ source_id: string; paragraph_ids: string[] }> => [
    { source_id, paragraph_ids },
  ]
  const claims: AuditClaimInput[] = [
    { claim_id: 'C006', text_span: '累计开展联合教研 12 场，覆盖教师 300 人次', source_refs: ref('S002', [p.s2Joint]), auto_located: false },
    { claim_id: 'C007', text_span: '建设教学资源库，并于 2023 年 12 月完成验收，向全区学校开放', source_refs: ref('S001', [p.s1Lib]), auto_located: false },
    { claim_id: 'C008', text_span: '形成 3 个可复制的教学模块，向 12 所学校推广', source_refs: ref('S002', [p.s2Result]), auto_located: false },
    { claim_id: 'C009', text_span: '课程、师资、评价三个环节存在衔接断点', source_refs: ref('S002', [p.s2Problem]), auto_located: false },
  ]
  return { text, claims }
}

const DEMO_OUTLINE = [
  '## 一、主要问题',
  '1. 课程、师资、评价三个环节存在衔接断点，各学段目标梯度不清（S002 主要问题）。',
  '2. 各学段目标梯度不清，内容重复与倒挂并存。',
  '',
  '## 二、针对性举措',
  '1. 组建跨学段教研共同体，按主题开展联合备课（S002 针对性举措）。',
  '2. 建设教学资源库，向全区学校开放（S001 特色做法）。',
  '',
  '## 三、主要成果',
  '1. 累计开展联合教研 12 场，覆盖教师 300 人次（S002 针对性举措）。',
  '2. 形成 3 个可复制的教学模块，向 12 所学校推广（S002 主要成果）。',
].join('\n')

async function latestDraftOf(store: TaskStoreInstance, taskId: string): Promise<{ task: TaskRecord; draft: DraftRecord }> {
  const task = await store.get(taskId)
  const drafts = Array.isArray(task.drafts) ? task.drafts : []
  const draft = drafts[drafts.length - 1]
  if (!draft) throw new Error('任务还没有草稿：请先 draft_save')
  return { task, draft }
}

async function runAudit(core: Core, simRoot: string, task: TaskRecord, draft: DraftRecord): Promise<AuditResult> {
  const corpus = await core.loadCorpus(simRoot)
  const index = core.buildIndex(corpus)
  return core.auditDraft({
    draftText: String(draft.text_md ?? ''),
    claims: Array.isArray(draft.claims) ? draft.claims : [],
    context: { corpus, index },
    allowedSourceIds: Array.isArray(task.source_ids) ? task.source_ids : [],
    noSources: task.no_sources === true,
  })
}

function reviewExportMarkdown(core: Core, task: TaskRecord, draft: DraftRecord, audit: AuditResult): string {
  const title = String(task.user_request ?? '').slice(0, 40) || task.task_id
  const claimLines = audit.claims.length === 0
    ? '- （无主张）'
    : audit.claims.map(claim => [
      `- ${claim.claim_id ?? ''}｜${claim.support}｜${claim.auto_located ? '来源为机器定位，需人工确认' : '来源由作者指定'}`,
      `  - 主张：${String(claim.text_span ?? '').slice(0, 160)}`,
      `  - 来源：${(claim.source_refs ?? []).map(ref => `${ref.source_id}:${(ref.paragraph_ids ?? []).join(',')}`).join(' ') || '（无）'}`,
      claim.evidence_quote ? `  - 证据：${claim.evidence_quote}` : null,
      Array.isArray(claim.facts_missing) && claim.facts_missing.length > 0 ? `  - 未见硬事实：${claim.facts_missing.join('、')}` : null,
    ].filter(Boolean).join('\n')).join('\n')
  const issueLines = audit.review_issues.length === 0
    ? '- （无机器可判定的问题）'
    : audit.review_issues.map(issue => `- [${issue.severity ?? ''}] ${issue.kind ?? ''}${issue.claim_id ? ` ${issue.claim_id}` : ''}：${issue.message ?? ''}`).join('\n')
  const summary = audit.summary
  return [
    `# ${title}（审查稿）`,
    '',
    `> 任务 ${task.task_id}｜状态 ${task.status}｜草稿 v${draft.version}｜生成于 ${new Date().toISOString()}`,
    '> 本文件包含待核实标记与问题清单，**不得直接对外发布**。审核通过亦不等于发布批准。',
    '',
    '## 一、正文（带待核实标记）',
    '',
    audit.draft_with_markers,
    '',
    '## 二、主张—证据映射',
    '',
    claimLines,
    '',
    '## 三、问题清单',
    '',
    issueLines,
    '',
    '## 四、统计',
    '',
    `- 主张 ${summary.claims ?? 0} 条：supported ${summary.supported ?? 0} / partial ${summary.partial ?? 0} / unsupported ${summary.unsupported ?? 0} / conflict ${summary.conflict ?? 0} / 待人工 ${summary.needs_external_verification ?? 0}`,
    `- 阻断问题 ${summary.blocking_issues ?? 0} 项，提醒 ${summary.warning_issues ?? 0} 项`,
    `- 素材范围：${(task.source_ids ?? []).join('、') || '（未指定）'}`,
    `- 方法：${task.method_id ?? '（未选择）'}`,
    '',
  ].join('\n')
}

function cleanExportMarkdown(task: TaskRecord, draft: DraftRecord, audit: AuditResult): string {
  const title = String(task.user_request ?? '').slice(0, 40) || task.task_id
  return [
    `# ${title}`,
    '',
    audit.safe_clean_draft,
    '',
    '---',
    '',
    `> 已由 ${task.approved_by ?? '审稿人'} 批准｜任务 ${task.task_id}｜草稿 v${draft.version}`,
    '> 清洁稿已移除未经核实的主张；如需保留全部表述，请使用审查稿并在人工核实后修订。',
    '',
  ].join('\n')
}

const FLOW_STEPS: FlowStepDef[] = [
  {
    id: 'create_task',
    stage: 1,
    title: '新建写作任务',
    hint: '写一篇「课程改革」经验材料，投校内简报',
    tool: 'writing_task',
    async run(ctx) {
      const task = await ctx.store.create({ userRequest: DEMO_REQUEST, sessionId: ctx.sessionId })
      return {
        taskId: task.task_id,
        message: `writing_task create → ${task.task_id}（${ctx.core.STATUS_LABELS[task.status] ?? task.status}）`,
      }
    },
  },
  {
    id: 'select_sources',
    stage: 2,
    title: '选择素材（S001、S002）',
    hint: '把工作模式总结与问题导向改革经验纳入本次素材范围',
    tool: 'writing_task',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const task = await ctx.store.apply(ctx.taskId, 'select_sources', { sourceIds: ['S001', 'S002'] }, { sessionId: ctx.sessionId })
      return { message: `writing_task select_sources → 已选素材 ${(task.source_ids ?? []).join('、')}（${ctx.core.STATUS_LABELS[task.status] ?? task.status}）` }
    },
  },
  {
    id: 'select_method',
    stage: 3,
    title: '选定写法（问题导向型）',
    hint: '有真实问题与具体举措，适合 problem-driven',
    tool: 'writing_task',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const task = await ctx.store.apply(ctx.taskId, 'select_method', {
        methodId: 'problem-driven',
        reason: ['有真实问题与具体举措，适合问题导向写法', '素材 S002 属于问题导向改革经验'],
      }, { sessionId: ctx.sessionId })
      return { message: `writing_task select_method → 写法 ${task.method_id}（${ctx.core.STATUS_LABELS[task.status] ?? task.status}）` }
    },
  },
  {
    id: 'save_outline',
    stage: 3,
    title: '生成提纲 v1',
    hint: '按选定写法产出提纲，等待人工确认',
    tool: 'writing_task',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const task = await ctx.store.apply(ctx.taskId, 'save_outline', { outlineMd: DEMO_OUTLINE }, { sessionId: ctx.sessionId })
      return { message: `writing_task save_outline → 提纲 v${task.outline_version ?? 1}（${ctx.core.STATUS_LABELS[task.status] ?? task.status}）` }
    },
  },
  {
    id: 'approve_outline',
    stage: 4,
    title: '人工确认提纲',
    hint: '确认前不会进入正文起草',
    tool: 'writing_task',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const task = await ctx.store.apply(ctx.taskId, 'approve_outline', {}, { sessionId: ctx.sessionId })
      return { message: `writing_task approve_outline → ${ctx.core.STATUS_LABELS[task.status] ?? task.status}，可以起草` }
    },
  },
  {
    id: 'save_draft_v1',
    stage: 4,
    title: '保存初稿 v1',
    hint: '按提纲起草并带素材锚点（故意保留年份冲突与无出处数字）',
    tool: 'draft_save',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const corpus = await ctx.core.loadCorpus(ctx.sim.simRoot)
      const draft = buildDemoDraftV1(corpus)
      const task = await ctx.store.saveDraft(ctx.taskId, {
        textMd: draft.text,
        claims: draft.claims,
        note: '初稿 v1（含待核实项）',
      }, { sessionId: ctx.sessionId })
      const latest = (task.drafts ?? [])[(task.drafts ?? []).length - 1]
      return { message: `draft_save → 草稿 v${latest?.version ?? '?'}（${String(latest?.text_md ?? '').length} 字）；下一步 draft_validate 做证据审计` }
    },
  },
  {
    id: 'validate_v1',
    stage: 5,
    title: '证据审计（初稿）',
    hint: 'draft_validate 找出年份冲突、无出处数字与需人工确认项',
    tool: 'draft_validate',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const { task, draft } = await latestDraftOf(ctx.store, ctx.taskId)
      const audit = await runAudit(ctx.core, ctx.sim.simRoot, task, draft)
      const updated = await ctx.store.apply(ctx.taskId, 'review', {
        issues: audit.review_issues,
        claims: audit.claims,
        summary: audit.summary,
      }, { sessionId: ctx.sessionId })
      const pending = (audit.summary.unsupported ?? 0) + (audit.summary.conflict ?? 0) + (audit.summary.partial ?? 0) + (audit.summary.needs_external_verification ?? 0)
      return { message: `draft_validate → 待核实 ${pending} 条；阻断 ${audit.summary.blocking_issues ?? 0} 项（${ctx.core.STATUS_LABELS[updated.status] ?? updated.status}）` }
    },
  },
  {
    id: 'confirm_v1_item',
    stage: 5,
    title: '确证一条核实项',
    hint: '把「需人工确认」的评价性表达确证为成立',
    tool: 'writing_verification',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const state = await ctx.sim.buildState(ctx.sessionId, ctx.taskId)
      const items = state.task?.verification?.items ?? []
      const target = items.find(item => item.support === 'needs_external_verification' && (!item.review || item.review.status === 'pending' || item.review.status === 'flagged'))
      if (!target || !target.id) throw new Error('当前没有待处理的「需人工确认」条目')
      await ctx.store.markVerification(ctx.taskId, {
        claimId: target.id,
        status: 'confirmed',
        note: '已与教务处口径核对，表述成立',
        by: '王老师',
      }, { sessionId: ctx.sessionId })
      return { message: `writing_verification mark → ${target.id} 已确证（不计入待核实）` }
    },
  },
  {
    id: 'ignore_v1_item',
    stage: 5,
    title: '忽略一条核实项',
    hint: '无出处的数字不采用，修订时删除',
    tool: 'writing_verification',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const state = await ctx.sim.buildState(ctx.sessionId, ctx.taskId)
      const items = state.task?.verification?.items ?? []
      const target = items.find(item => item.support === 'unsupported' && (!item.review || item.review.status === 'pending' || item.review.status === 'flagged'))
      if (!target || !target.id) throw new Error('当前没有待处理的「无出处」条目')
      await ctx.store.markVerification(ctx.taskId, {
        claimId: target.id,
        status: 'ignored',
        note: '初稿数字有误，修订时删除该句',
        by: '王老师',
      }, { sessionId: ctx.sessionId })
      return { message: `writing_verification mark → ${target.id} 已忽略（修订时删除该句）` }
    },
  },
  {
    id: 'revise_draft_v2',
    stage: 4,
    title: '按审计意见修订并保存 v2',
    hint: '年份改为 2023，删除无出处的 15 场表述',
    tool: 'draft_save',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const corpus = await ctx.core.loadCorpus(ctx.sim.simRoot)
      const draft = buildDemoDraftV2(corpus)
      const task = await ctx.store.saveDraft(ctx.taskId, {
        textMd: draft.text,
        claims: draft.claims,
        note: '按审计意见修订：年份改为 2023，删除未获支持的 15 场表述',
      }, { sessionId: ctx.sessionId })
      const latest = (task.drafts ?? [])[(task.drafts ?? []).length - 1]
      return { message: `draft_save → 草稿 v${latest?.version ?? '?'}（${String(latest?.text_md ?? '').length} 字）；待重新审计` }
    },
  },
  {
    id: 'validate_v2',
    stage: 5,
    title: '复审初稿 v2',
    hint: '重新 draft_validate，确认阻断问题清零',
    tool: 'draft_validate',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const { task, draft } = await latestDraftOf(ctx.store, ctx.taskId)
      const audit = await runAudit(ctx.core, ctx.sim.simRoot, task, draft)
      const updated = await ctx.store.apply(ctx.taskId, 'review', {
        issues: audit.review_issues,
        claims: audit.claims,
        summary: audit.summary,
      }, { sessionId: ctx.sessionId })
      const pending = (audit.summary.unsupported ?? 0) + (audit.summary.conflict ?? 0) + (audit.summary.partial ?? 0) + (audit.summary.needs_external_verification ?? 0)
      return { message: `draft_validate → 阻断 ${audit.summary.blocking_issues ?? 0} 项；剩余待核实 ${pending} 条（${ctx.core.STATUS_LABELS[updated.status] ?? updated.status}）` }
    },
  },
  {
    id: 'confirm_v2_item',
    stage: 5,
    title: '确认剩余核实项',
    hint: '把「需人工确认」的评价性表达确证后待核实清零',
    tool: 'writing_verification',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const state = await ctx.sim.buildState(ctx.sessionId, ctx.taskId)
      const items = state.task?.verification?.items ?? []
      const target = items.find(item => (!item.review || item.review.status === 'pending' || item.review.status === 'flagged'))
      if (!target || !target.id) throw new Error('当前没有待核实条目')
      await ctx.store.markVerification(ctx.taskId, {
        claimId: target.id,
        status: 'confirmed',
        note: '已确认表述不过度，保留',
        by: '王老师',
      }, { sessionId: ctx.sessionId })
      return { message: `writing_verification mark → ${target.id} 已确证；待核实归零` }
    },
  },
  {
    id: 'approve',
    stage: 6,
    title: '人工批准',
    hint: '审稿人署名批准（无阻断问题）',
    tool: 'writing_task',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const task = await ctx.store.apply(ctx.taskId, 'approve', {
        approvedBy: '王老师',
        note: '初稿修订并核实后批准',
      }, { sessionId: ctx.sessionId })
      return { message: `writing_task approve → 已批准（${task.approved_by ?? '王老师'}）` }
    },
  },
  {
    id: 'export_review',
    stage: 6,
    title: '导出审查稿',
    hint: '保留待核实标记与证据映射，状态不变',
    tool: 'draft_export',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const { task, draft } = await latestDraftOf(ctx.store, ctx.taskId)
      const audit = await runAudit(ctx.core, ctx.sim.simRoot, task, draft)
      const filename = `${task.task_id}-review-v${draft.version}.md`
      const content = reviewExportMarkdown(ctx.core, task, draft, audit)
      await ctx.store.writeExport(ctx.taskId, { content, filename }, { sessionId: ctx.sessionId })
      return { message: `draft_export stage=review → ${filename}（任务状态不变）` }
    },
  },
  {
    id: 'export_clean',
    stage: 6,
    title: '导出清洁稿并归档',
    hint: '仅已批准任务可导出清洁稿，随后状态变为已导出',
    tool: 'draft_export',
    async run(ctx) {
      if (!ctx.taskId) throw new Error('还没有任务：请先新建写作任务')
      const { task, draft } = await latestDraftOf(ctx.store, ctx.taskId)
      if (task.status !== 'APPROVED') throw new Error(`清洁稿只能在任务已批准后导出（当前 ${task.status}）`)
      const audit = await runAudit(ctx.core, ctx.sim.simRoot, task, draft)
      const filename = `${task.task_id}-clean-v${draft.version}.md`
      const content = cleanExportMarkdown(task, draft, audit)
      await ctx.store.writeExport(ctx.taskId, { content, filename }, { sessionId: ctx.sessionId })
      const finalTask = await ctx.store.apply(ctx.taskId, 'export', { note: filename }, { sessionId: ctx.sessionId })
      return { message: `draft_export stage=clean → ${filename}；任务归档为 ${ctx.core.STATUS_LABELS[finalTask.status] ?? finalTask.status}` }
    },
  },
]

const FLOW_PLAN: FlowPlanStep[] = FLOW_STEPS.map(step => ({
  id: step.id,
  stage: step.stage,
  title: step.title,
  hint: step.hint,
  tool: step.tool,
}))

export class Simulation {
  readonly previewDir: string
  readonly simRoot: string
  readonly simDir: string
  readonly metaFile: string
  private readyPromise: Promise<void> | null = null

  constructor(previewDir: string = PREVIEW_DIR, simDir?: string) {
    this.previewDir = previewDir
    this.simDir = simDir ?? join(previewDir, '.sim')
    this.simRoot = join(this.simDir, 'library')
    this.metaFile = join(this.simDir, 'flow-state.json')
  }

  async getCore(): Promise<Core> {
    return loadCore()
  }

  ensureReady(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = this.init()
    return this.readyPromise
  }

  private async init(): Promise<void> {
    const core = await this.getCore()
    await core.ensureLibrary(this.simRoot)
    const existing = await core.loadMaterials(this.simRoot)
    if (existing.length === 0) {
      for (const seed of SEED_MATERIALS) {
        await core.importText({
          root: this.simRoot,
          text: seedText(seed.blocks),
          metadata: { title: seed.title, category: seed.category, preferredMethod: seed.method },
          approvalStatus: 'example_only',
        })
      }
    }
    const prefs = await core.inspectPreferences(this.simRoot)
    if (!prefs.exists) await core.writePreferences(this.simRoot, SEED_PREFS)
    const meta = await this.readMeta()
    if (meta.taskId) {
      const store = new core.TaskStore(this.simRoot)
      try {
        await store.get(meta.taskId)
      } catch {
        meta.taskId = null
        meta.stepIndex = 0
        meta.logs = []
      }
    }
    await this.writeMeta(meta)
  }

  private async readMeta(): Promise<FlowMeta> {
    if (!existsSync(this.metaFile)) {
      return { sessionId: FLOW_SESSION, taskId: null, stepIndex: 0, logs: [] }
    }
    try {
      const parsed = JSON.parse(await readFile(this.metaFile, 'utf8')) as Partial<FlowMeta>
      return {
        sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : FLOW_SESSION,
        taskId: typeof parsed.taskId === 'string' && parsed.taskId ? parsed.taskId : null,
        stepIndex: Number.isInteger(parsed.stepIndex) ? Number(parsed.stepIndex) : 0,
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      }
    } catch {
      return { sessionId: FLOW_SESSION, taskId: null, stepIndex: 0, logs: [] }
    }
  }

  private async writeMeta(meta: FlowMeta): Promise<void> {
    await mkdir(this.simDir, { recursive: true })
    await writeFile(this.metaFile, JSON.stringify(meta, null, 2) + '\n', 'utf8')
  }

  async reset(): Promise<FlowStatePayload> {
    await rm(this.simDir, { recursive: true, force: true })
    this.readyPromise = null
    await this.ensureReady()
    return this.getFlowPayload(FLOW_SESSION)
  }

  async buildState(sessionId: string | null, explicitTaskId: string | null = null): Promise<WorkbenchState> {
    await this.ensureReady()
    const core = await this.getCore()
    const store = new core.TaskStore(this.simRoot)
    const corpus = await core.loadCorpus(this.simRoot)
    const methods = await core.loadMethods(this.simRoot)
    const tasks = await store.list()
    let task: TaskRecord | null = null
    if (explicitTaskId) {
      try {
        task = await store.get(explicitTaskId)
      } catch {
        task = null
      }
    } else if (typeof sessionId === 'string' && sessionId !== '') {
      const own = tasks.find(entry => entry.session_id === sessionId) as { task_id?: string } | undefined
      if (own && typeof own.task_id === 'string') {
        try {
          task = await store.get(own.task_id)
        } catch {
          task = null
        }
      }
    } else if (tasks.length > 0 && typeof tasks[0]?.task_id === 'string') {
      task = await store.get(tasks[0].task_id)
    }
    return core.buildWorkbenchState({
      corpus,
      task,
      methods,
      library: core.libraryPaths(this.simRoot),
      sessionId,
      tasks: tasks as unknown as TaskBrief[],
    })
  }

  async getFlowPayload(sessionId: string = FLOW_SESSION): Promise<FlowStatePayload> {
    await this.ensureReady()
    const meta = await this.readMeta()
    const state = await this.buildState(sessionId, meta.taskId)
    return {
      ok: true,
      sessionId,
      state,
      plan: FLOW_PLAN,
      stepIndex: Math.min(meta.stepIndex, FLOW_STEPS.length),
      done: meta.stepIndex >= FLOW_STEPS.length,
      logs: meta.logs.slice(-50),
    }
  }

  async runStep(sessionId: string = FLOW_SESSION): Promise<FlowStatePayload> {
    await this.ensureReady()
    const meta = await this.readMeta()
    meta.sessionId = sessionId
    if (meta.stepIndex >= FLOW_STEPS.length) return this.getFlowPayload(sessionId)
    const step = FLOW_STEPS[meta.stepIndex]
    const core = await this.getCore()
    const store = new core.TaskStore(this.simRoot)
    const ctx: StepContext = {
      core,
      store,
      sim: this,
      sessionId,
      taskId: meta.taskId,
    }
    try {
      const result = await step.run(ctx)
      if (result.taskId) meta.taskId = result.taskId
      meta.stepIndex += 1
      meta.logs.push({
        at: new Date().toISOString(),
        stepId: step.id,
        title: step.title,
        message: result.message,
        tool: step.tool,
        ok: true,
      })
      await this.writeMeta(meta)
      return this.getFlowPayload(sessionId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      meta.logs.push({
        at: new Date().toISOString(),
        stepId: step.id,
        title: step.title,
        message,
        tool: step.tool,
        ok: false,
      })
      await this.writeMeta(meta)
      const payload = await this.getFlowPayload(sessionId)
      return { ...payload, ok: false, error: message }
    }
  }

  /** 一键跑完剩余步骤（服务端一次完成，避免浏览器后台定时器/刷新打断循环）。 */
  async runRemaining(sessionId: string = FLOW_SESSION): Promise<FlowStatePayload> {
    await this.ensureReady()
    let payload = await this.getFlowPayload(sessionId)
    let guard = 0
    while (!payload.done && guard < FLOW_STEPS.length + 2) {
      payload = await this.runStep(sessionId)
      guard += 1
      if (payload.ok === false) break
    }
    return payload
  }

  async markClaim(
    sessionId: string,
    input: { claimId: string; status: string; note?: string; by?: string },
  ): Promise<FlowStatePayload> {
    await this.ensureReady()
    const meta = await this.readMeta()
    if (!meta.taskId) {
      const payload = await this.getFlowPayload(sessionId)
      return { ...payload, ok: false, error: '当前流程还没有任务' }
    }
    const core = await this.getCore()
    const store = new core.TaskStore(this.simRoot)
    try {
      const labels: Record<string, string> = { pending: '待处理', confirmed: '已确证', flagged: '仍存疑', ignored: '已忽略' }
      await store.markVerification(meta.taskId, {
        claimId: input.claimId,
        status: input.status,
        note: input.note,
        by: input.by ?? '王老师',
      }, { sessionId })
      meta.logs.push({
        at: new Date().toISOString(),
        stepId: 'manual_mark',
        title: '人工处理核实项',
        message: `writing_verification mark → ${input.claimId} ${labels[input.status] ?? input.status}`,
        tool: 'writing_verification',
        ok: true,
      })
      await this.writeMeta(meta)
      return this.getFlowPayload(sessionId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const payload = await this.getFlowPayload(sessionId)
      return { ...payload, ok: false, error: message }
    }
  }
}
