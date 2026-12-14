/**
 * 工作台状态快照：一次性给前端渲染所需的全部信息。
 *
 * 为什么把状态塞进工具结果，而不是让前端直接读 Host（技术方案 §7.3 / §8.3）：
 * 发行版客户端的 Host 通道需要 Typert 代码生成，第三方离线包无法复现；
 * 而工具结果天然经过会话记录、可审计、可回放，浏览器拿不到任何文件路径或数据库句柄。
 */

import { summarizeMaterial } from './corpus.js'
import { METHOD_RULES, ruleOf } from './methods.js'

/** 状态 → 用户下一步该做什么（中文，直接展示）。 */
export function nextActions(task, options = {}) {
  const materials = options.materials ?? 0
  if (!task) {
    if (materials === 0) {
      return [
        '素材库还是空的：先把材料交给我，再谈写法。三条路任选：① 把 Word/文本直接拖进对话框，说「导入这篇」；② 把正文粘贴进来，说「存成素材」；③ 把文件放进导入箱文件夹，说「导入导入箱」。',
        '手上有材料但不方便上传时，也可以口述事实要点，我逐条记成素材（没有素材也能先写，但所有事实都会标「待核实」）。',
        '然后告诉我：要写什么文体、用途、目标读者、篇幅。',
      ]
    }
    return [
      '先告诉我：要写什么文体、用途、目标读者、篇幅，以及手上有哪些事实材料。',
      '用 material_list 查看素材库，或 material_import 导入新的 Word/文本材料。',
    ]
  }
  switch (task.status) {
    case 'CREATED':
      return ['选择本次写作可用的素材（writing_task action=select_sources）。', '没有合适素材时先导入；确实没有材料时，可以不选素材并写明原因。']
    case 'SOURCES_SELECTED':
      return ['运行 writing_method_recommend，按原因选择 1 个写法。', '注意：方法的适合度不等于事实可靠性。']
    case 'METHOD_SELECTED':
      return ['生成提纲并保存（writing_task action=save_outline）。', '提纲必须引用素材段落锚点，不得编造章节依据。']
    case 'OUTLINE_PENDING':
      return ['请人工确认提纲（writing_task action=approve_outline）。', '确认前不会生成正文；可先修改提纲。']
    case 'OUTLINE_APPROVED':
      return ['按已确认提纲分节起草，并用 draft_save 保存。', '每个数字/日期/机构/荣誉/引文都要带 source_id:paragraph_id；无素材时标「待核实」。']
    case 'DRAFT_PENDING':
      return ['运行 draft_validate 做证据审计，然后送审（writing_task action=review）。']
    case 'REVIEW_REQUIRED':
      return ['处理阻断问题后重新保存草稿，或由编辑确认后 approve。', '冲突证据必须由人裁定，不能自动取舍。']
    case 'APPROVED':
      return ['导出清洁稿与审查稿（draft_export）。', '清洁稿只含可核实内容；审查稿含出处与问题标记。']
    case 'EXPORTED':
      return ['任务已归档。如需修改，请新建任务，避免覆盖已导出的版本。']
    case 'CANCELLED':
      return ['任务已取消。需要继续请新建任务。']
    default:
      return []
  }
}

/** 算作「待核实」的判定：只有 supported 才是可以放行的。 */
const PENDING_SUPPORTS = new Set(['conflict', 'unsupported', 'partial', 'needs_external_verification'])

/**
 * 任务状态 → 给人看的中文名。
 * 客户端不再自己维护一份映射：Host 把 status_label 放进快照与流程块，
 * 界面上就不会出现 OUTLINE_PENDING 这种内部枚举。
 */
export const STATUS_LABELS = {
  CREATED: '明确任务',
  SOURCES_SELECTED: '收集素材',
  METHOD_SELECTED: '选定写法',
  OUTLINE_PENDING: '提纲待确认',
  OUTLINE_APPROVED: '提纲已确认',
  DRAFT_PENDING: '撰写初稿',
  REVIEW_REQUIRED: '征求意见',
  APPROVED: '已批准',
  EXPORTED: '已导出',
  CANCELLED: '已取消',
}

/** 五步（会议口径）：明确任务 → 收集素材 → 拟定提纲 → 撰写初稿 → 征求意见。 */
export const STEPS = ['明确任务', '收集素材', '拟定提纲', '撰写初稿', '征求意见']

/**
 * 状态 → 当前第几步（1–5；6 表示五步走完）。
 *
 * 这是**唯一**的步骤口径：Host 在快照与每次状态变更的结果里都带上 step，
 * 客户端只负责显示，不再从 status 反推（0.7.0 之前两边各推一份，容易对不上）。
 */
export function stepOfStatus(status) {
  switch (status) {
    case 'CREATED': return 1
    case 'SOURCES_SELECTED': return 2
    case 'METHOD_SELECTED': return 3
    case 'OUTLINE_PENDING': return 3
    case 'OUTLINE_APPROVED': return 4
    case 'DRAFT_PENDING': return 4
    case 'REVIEW_REQUIRED': return 5
    case 'APPROVED': return 6
    case 'EXPORTED': return 6
    case 'CANCELLED': return 6
    default: return 1
  }
}

/** 步骤名（第 1–5 步）；五步走完返回「五步走完」。 */
export function stepNameOf(step) {
  return step >= 1 && step <= STEPS.length ? STEPS[step - 1] : '五步走完'
}

/** issue.kind → 面板上的类别（没有对应 claim 时用它归类）。 */
const ISSUE_SUPPORT = {
  conflict: 'conflict',
  partial_evidence: 'partial',
  no_hard_fact: 'needs_external_verification',
  uncovered_fact: 'unsupported',
  missing_source: 'unsupported',
  invalid_source: 'unsupported',
  invalid_paragraph: 'unsupported',
  source_out_of_scope: 'unsupported',
  fact_not_found: 'unsupported',
  no_sources: 'unsupported',
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function refsOf(claim) {
  const refs = Array.isArray(claim?.source_refs) ? claim.source_refs : []
  const out = []
  for (const ref of refs) {
    const sourceId = String(ref?.source_id ?? '')
    if (sourceId === '') continue
    const paragraphs = Array.isArray(ref.paragraph_ids) ? ref.paragraph_ids.map(String) : []
    out.push(paragraphs.length === 0 ? sourceId : `${sourceId}:${paragraphs.join(',')}`)
  }
  return out
}

/**
 * 「待核实条目」：右侧栏面板与对话内审稿页共用的一份清单。
 *
 * 数据来源优先级：
 * 1. 最新一版草稿上的 `audit_claims`（`draft_validate` 落库的逐条判定，最准）；
 * 2. 退回任务上的 `review_issues`（旧任务、或模型自己送审时只有问题清单）。
 *
 * 输出刻意做小：条目 ≤ 25 条、文本都截断、来源扁平化为 `S001:P0008`，
 * 因为它要塞进工具结果文本（客户端从文本里解析）。
 *
 * @param {any} task 任务档案（可空）
 * @param {any} latestDraft 最新一版草稿（可空）
 */
export function buildVerification(task, latestDraft) {
  if (!task) return null

  const counts = {
    supported: 0,
    conflict: 0,
    unsupported: 0,
    partial: 0,
    needs_external_verification: 0,
    issue: 0,
    blocking_issues: 0,
    warning_issues: 0,
    auto_located: 0,
    uncovered_facts: 0,
    // 人工处理结果（`writing_verification` 写入 task.verification_reviews）：
    // confirmed = 已确证，ignored = 已忽略，flagged = 仍存疑（计入待核实）。
    confirmed: 0,
    ignored: 0,
    flagged: 0,
  }
  const items = []

  const REVIEW_STATUSES = new Set(['pending', 'confirmed', 'flagged', 'ignored'])
  const reviews = task && task.verification_reviews && typeof task.verification_reviews === 'object'
    ? task.verification_reviews
    : {}
  /** 一条待核实项的人工处理情况；没有记录就是「待处理」。 */
  const reviewOf = (id) => {
    const hit = id ? reviews[id] : null
    if (!hit || !REVIEW_STATUSES.has(String(hit.status))) {
      return { status: 'pending', note: '', by: '', at: null }
    }
    return {
      status: String(hit.status),
      note: String(hit.note ?? ''),
      by: String(hit.by ?? ''),
      at: hit.at ?? null,
    }
  }

  const auditClaims = Array.isArray(latestDraft?.audit_claims) ? latestDraft.audit_claims : []
  if (auditClaims.length > 0) {
    for (const claim of auditClaims) {
      const support = String(claim?.support ?? 'unsupported')
      if (support === 'supported') {
        counts.supported += 1
        continue
      }
      if (!PENDING_SUPPORTS.has(support)) counts.issue += 1
      else counts[support] += 1
      if (claim?.auto_located === true) counts.auto_located += 1
      items.push({
        id: String(claim?.claim_id ?? ''),
        support: PENDING_SUPPORTS.has(support) ? support : 'issue',
        text: clip(claim?.text_span, 200),
        reason: clip(claim?.note, 160),
        evidence: clip(claim?.evidence_quote, 160),
        facts_missing: (Array.isArray(claim?.facts_missing) ? claim.facts_missing : []).map(item => clip(item, 40)).slice(0, 6),
        sources: refsOf(claim).slice(0, 4),
        auto_located: claim?.auto_located === true,
        review: reviewOf(String(claim?.claim_id ?? '')),
      })
    }
  }

  const issues = Array.isArray(task.review_issues) ? task.review_issues : []
  for (const issue of issues) {
    if (issue?.severity === 'blocking') counts.blocking_issues += 1
    if (issue?.severity === 'warning') counts.warning_issues += 1
    if (issue?.kind === 'uncovered_fact') counts.uncovered_facts += 1
    // 已经由 claim 那条记录表达过的问题不再重复列。
    if (auditClaims.length > 0 && issue?.claim_id) continue
    const support = ISSUE_SUPPORT[issue?.kind] ?? (issue?.severity === 'blocking' ? 'unsupported' : 'needs_external_verification')
    counts[support] += 1
    items.push({
      id: String(issue?.claim_id ?? ''),
      support,
      text: clip(issue?.text_span, 200),
      reason: clip(issue?.message, 160),
      evidence: '',
      facts_missing: [],
      sources: [],
      auto_located: false,
      review: reviewOf(String(issue?.claim_id ?? '')),
    })
  }

  const summary = latestDraft?.audit_summary ?? null
  if (summary && typeof summary === 'object') {
    // 统计以落库的那份为准（它算过分母与覆盖率），条目来自上面的逐条判定。
    for (const key of ['supported', 'conflict', 'unsupported', 'partial', 'needs_external_verification']) {
      if (typeof summary[key] === 'number') counts[key] = summary[key]
    }
    for (const key of ['blocking_issues', 'warning_issues', 'uncovered_facts', 'auto_located_claims']) {
      const target = key === 'auto_located_claims' ? 'auto_located' : key
      if (typeof summary[key] === 'number') counts[target] = summary[key]
    }
  }

  // 人工处理结果的计数：只统计列得出的条目（与面板上看到的行一致）。
  for (const item of items) {
    if (item.review.status === 'confirmed') counts.confirmed += 1
    else if (item.review.status === 'ignored') counts.ignored += 1
    else if (item.review.status === 'flagged') counts.flagged += 1
  }

  return {
    // total 是「还没处理完的」条数（待核实 N 就是它）；all 是本版审计列出的全部条目。
    total: items.filter(item => item.review.status === 'pending' || item.review.status === 'flagged').length,
    all: items.length,
    counts,
    audited_at: latestDraft?.audited_at ?? null,
    claims: auditClaims.length,
    summary,
    items: items.slice(0, 25),
    truncated: items.length > 25,
  }
}

/**
 * 构建工作台快照。
 * @param {object} input
 * @param {any} input.corpus
 * @param {any} [input.task]
 * @param {Array<Record<string, any>>} [input.methods]
 * @param {Record<string, any>} [input.audit]
 * @param {null | {root: string, inbox: string}} [input.library] 库位置（用于首启引导，只给界面看）
 * @param {string | null} [input.sessionId] 本次调用所在的会话：一篇 = 一个会话
 * @param {Array<Record<string, any>>} [input.tasks] 其他在写的文章（带 session_id 才能跳转）
 */
export function buildWorkbenchState(input) {
  const { corpus, task = null, methods = [], audit = null, library = null, sessionId = null, tasks = [] } = input
  const ownSession = typeof sessionId === 'string' && sessionId !== '' ? sessionId : null
  const otherTasks = tasks
    .filter(entry => entry && entry.task_id && (task === null || entry.task_id !== task.task_id))
    .slice(0, 8)
    .map(entry => ({
      id: entry.task_id,
      title: String(entry.user_request ?? '').slice(0, 40),
      status: entry.status,
      // 左列与「在写的文章」要显示的是「提纲待确认」这种人话，不是一个 OUTLINE_PENDING。
      // 口径只有这一处：客户端不再自己维护状态名映射。
      status_label: STATUS_LABELS[entry.status] ?? entry.status,
      step: stepOfStatus(entry.status),
      step_name: stepNameOf(stepOfStatus(entry.status)),
      updated_at: entry.updated_at ?? null,
      session_id: typeof entry.session_id === 'string' && entry.session_id ? entry.session_id : null,
    }))

  const materials = corpus.materials.map(material => {
    const entry = corpus.sources.get(material.source_id)
    return {
      id: material.source_id,
      title: material.title,
      category: material.category ?? '',
      topics: material.topics,
      method: material.preferred_method ?? null,
      status: material.approval_status,
      access: material.access_level,
      origin: material.origin ?? null,
      paragraphs: entry?.paragraphs.length ?? 0,
      images: entry?.paragraphs.reduce((sum, p) => sum + p.images.length, 0) ?? 0,
      conversion: material.conversion_status ?? null,
    }
  })

  const methodBriefs = methods.map(method => {
    const rule = ruleOf(method)
    return {
      id: method.method_id,
      name: method.name ?? method.method_id,
      skill: method.skill ?? null,
      slots: method.slots ?? [],
      when: method.when_to_use ?? [],
      avoid: method.do_not_use ?? rule.avoidWhen ?? [],
      evidence: method.required_evidence ?? rule.needsFacts ?? [],
      samples: method.source_examples ?? [],
      custom: Array.isArray(METHOD_RULES[method.method_id]?.strong) ? !METHOD_RULES[method.method_id] : true,
    }
  })

  const latestDraft = task && task.drafts?.length > 0 ? task.drafts[task.drafts.length - 1] : null

  const taskState = task === null ? null : {
    id: task.task_id,
    status: task.status,
    status_label: STATUS_LABELS[task.status] ?? task.status,
    step: stepOfStatus(task.status),
    step_name: stepNameOf(stepOfStatus(task.status)),
    request: task.user_request,
    constraints: task.constraints ?? {},
    sources: task.source_ids,
    no_sources: task.no_sources === true,
    sources_note: task.sources_declared_note ?? null,
    method: task.method_id,
    method_reason: task.method_reason ?? [],
    outline: {
      version: task.outline_version,
      preview: String(task.outline_md ?? '').slice(0, 1200),
      approved: ['OUTLINE_APPROVED', 'DRAFT_PENDING', 'REVIEW_REQUIRED', 'APPROVED', 'EXPORTED'].includes(task.status),
    },
    draft: latestDraft === null ? null : {
      version: latestDraft.version,
      chars: String(latestDraft.text_md ?? '').length,
      preview: String(latestDraft.text_md ?? '').slice(0, 1600),
      claims: (latestDraft.claims ?? []).length,
      created_at: latestDraft.created_at,
    },
    audit: audit !== null
      ? {
        summary: audit.summary,
        issues: (audit.review_issues ?? []).slice(0, 10).map(issue => ({
          kind: issue.kind,
          severity: issue.severity,
          message: issue.message,
          span: String(issue.text_span ?? '').slice(0, 80),
        })),
      }
      : (latestDraft?.audit_summary
        ? {
          summary: latestDraft.audit_summary,
          issues: (task.review_issues ?? []).slice(0, 10).map(issue => ({
            kind: issue.kind,
            severity: issue.severity,
            message: issue.message,
            span: String(issue.text_span ?? '').slice(0, 80),
          })),
        }
        : null),
    // 右侧栏「待核实条目」面板的数据源：逐条判定 + 计数 + 审计时间。
    verification: buildVerification(task, latestDraft),
    history: (task.history ?? []).slice(-6),
    approved_by: task.approved_by ?? null,
    exports: (task.exports ?? []).slice(-4).map(item => item.filename),
  }

  return {
    kind: 'writing-workbench',
    // v3：新增 session_id（一篇 = 一个会话）与 tasks（其他在写的文章）；
    // v2 加了 task.verification；客户端对 v1/v2 快照仍能降级显示。
    version: 3,
    generated_at: new Date().toISOString(),
    session_id: ownSession,
    corpus: {
      label: '宣传素材库',
      materials: corpus.stats.materials,
      paragraphs: corpus.stats.paragraphs,
      images: corpus.stats.images,
      warnings: corpus.warnings.slice(0, 6),
    },
    onboarding: library === null ? null : {
      isEmpty: corpus.stats.materials === 0,
      library_root: library.root,
      inbox_dir: library.inbox,
      channels: [
        { id: 'chat', title: '把文件拖进对话框', hint: '说一句「导入这篇」，我按 SHA-256 去重后入库' },
        { id: 'paste', title: '直接粘贴正文', hint: '说一句「存成素材」，我按段落生成可回链锚点' },
        { id: 'inbox', title: '放进导入箱文件夹', hint: `把 Word/文本放进 ${library.inbox}，说「导入导入箱」` },
      ],
    },
    materials,
    methods: methodBriefs,
    task: taskState,
    tasks: otherTasks,
    guidance: nextActions(task, { materials: corpus.stats.materials }),
    disclaimer: [
      '素材状态 user_provided 表示「用户自传，可作为事实来源但需本人复核」；example_only 表示「仅作写法参考」。',
      '方法适合度不等于事实可靠性；没有素材时也能写，但所有数字、日期、机构、荣誉、引文都会标为待核实。',
    ],
  }
}

/**
 * 「流程块」：每次状态变化后在工具结果里追加的一小段 JSON（<writing_flow>）。
 *
 * 为什么单独做一个小块，而不是每次都塞整份工作台快照：
 * 1. 快照里含素材清单、提纲与草稿预览，几次工具调用之后就占满上下文；
 * 2. 客户端只需要「现在第几步、状态叫什么、待核实几条、草稿第几版」就能把
 *    输入框上方的步骤条与徽标刷新到位，其余内容下次打开工作台再取。
 *
 * @param {any} task 任务档案（可空：空则不生成流程块）
 * @param {any} [latestDraft] 最新一版草稿
 */
export function buildFlow(task, latestDraft = null) {
  if (!task) return null
  const step = stepOfStatus(task.status)
  const verification = buildVerification(task, latestDraft)
  return {
    kind: 'writing-flow',
    version: 1,
    task_id: task.task_id,
    status: task.status,
    status_label: STATUS_LABELS[task.status] ?? task.status,
    step,
    step_name: stepNameOf(step),
    draft_version: latestDraft ? Number(latestDraft.version) || 0 : Number(task.draft_version) || 0,
    outline_version: Number(task.outline_version) || 0,
    verification: verification === null ? null : {
      pending: verification.total,
      all: verification.all,
      confirmed: verification.counts.confirmed,
      ignored: verification.counts.ignored,
      flagged: verification.counts.flagged,
    },
    exports: Array.isArray(task.exports) ? task.exports.length : 0,
    updated_at: task.updated_at ?? null,
  }
}

/** 生成给模型看的中文摘要（不含前端标记）。 */
export function summarizeWorkbench(state) {  const lines = []
  lines.push(`宣传素材库：${state.corpus.materials} 篇材料 / ${state.corpus.paragraphs} 个段落 / ${state.corpus.images} 张图片`)
  if (state.onboarding?.isEmpty) {
    lines.push('素材库为空：本插件不预置任何材料，材料由使用者自己提供。导入方式：')
    for (const channel of state.onboarding.channels) lines.push(`- ${channel.title}：${channel.hint}`)
    lines.push(`- 素材库位置：${state.onboarding.library_root}`)
  }
  for (const material of state.materials) {
    lines.push(`- ${material.id}｜${material.title}｜${material.category}｜${material.status}｜${material.paragraphs} 段`)
  }
  if (state.corpus.warnings.length > 0) {
    lines.push('素材库告警：')
    for (const warning of state.corpus.warnings) lines.push(`- ${warning}`)
  }
  if (state.task === null) {
    // 一篇 = 一个会话：本会话没有任务就是没有，不拿别的会话的稿子顶替。
    lines.push(state.session_id
      ? '当前会话还没有写作任务（别的文章在各自会话里，不会显示在这里）。'
      : '当前没有进行中的写作任务。')
    const unbound = state.tasks.filter(entry => entry.session_id === null)
    if (state.session_id && unbound.length > 0) {
      lines.push(`另有 ${unbound.length} 篇 0.4.0 之前建的旧任务没有绑定会话：${unbound.map(entry => entry.id).join('、')}。`)
      lines.push('如果用户要继续其中某篇，就用 writing_workbench 传那个 task_id：会把它接到本会话（之后再打开工作台就默认是它）。')    }
  } else {
    lines.push(`任务 ${state.task.id}｜状态 ${state.task.status}｜素材 ${state.task.sources.join('、') || (state.task.no_sources ? '未引用（用户已说明）' : '未选')}｜方法 ${state.task.method ?? '未选'}`)
    if (state.task.outline.preview) lines.push(`提纲（v${state.task.outline.version}${state.task.outline.approved ? '，已确认' : '，待确认'}）：${state.task.outline.preview.slice(0, 200)}…`)
    if (state.task.draft) lines.push(`最新草稿 v${state.task.draft.version}｜${state.task.draft.chars} 字｜${state.task.draft.claims} 条主张`)
    const verification = state.task.verification
    if (verification) {
      const c = verification.counts
      const handled = []
      if (c.confirmed > 0) handled.push(`已确证 ${c.confirmed}`)
      if (c.ignored > 0) handled.push(`已忽略 ${c.ignored}`)
      lines.push(verification.total > 0
        ? `待核实 ${verification.total} 条（冲突 ${c.conflict}／无出处 ${c.unsupported}／部分缺证 ${c.partial}／需人工确认 ${c.needs_external_verification}），右侧栏可逐条查看${handled.length > 0 ? `；另有${handled.join('、')}` : ''}`
        : `待核实 0 条：这一版没有未处理的机器判定项${handled.length > 0 ? `（${handled.join('、')}）` : ''}（仍需人工终审）`)
    }
  }
  if (state.tasks.length > 0) {
    // 一篇 = 一个会话：要让模型知道还有哪些文章，切换就换 task_id 或换会话。
    lines.push(`另外还有 ${state.tasks.length} 篇在写（各有自己的会话；继续哪篇就用 writing_workbench 传对应 task_id）：`)
    for (const entry of state.tasks.slice(0, 4)) {
      lines.push(`- ${entry.id}｜${entry.status}｜${entry.title}${entry.session_id ? '' : '（未绑定会话）'}`)
    }
  }
  lines.push('下一步：')
  for (const action of state.guidance) lines.push(`- ${action}`)
  return lines.join('\n')
}

export { summarizeMaterial }
