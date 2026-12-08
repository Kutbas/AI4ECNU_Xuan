/**
 * 写作任务状态机与版本存档（技术方案 §6）。
 *
 * 关键不变量：
 * 1. 状态只能由本模块转移；工具调用不能直接把 status 写成 APPROVED。
 * 2. 提纲未经 `approve_outline` 时**不得**产生正文（save_draft 会拒绝）。
 * 3. 每次保存草稿递增版本并保留历史，不会因为一次模型失败丢掉旧稿。
 * 4. 导出只写 `<root>/runtime/exports/`，不动素材库与原件。
 */

import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const STATES = [
  'CREATED',
  'SOURCES_SELECTED',
  'METHOD_SELECTED',
  'OUTLINE_PENDING',
  'OUTLINE_APPROVED',
  'DRAFT_PENDING',
  'REVIEW_REQUIRED',
  'APPROVED',
  'EXPORTED',
  'CANCELLED',
]

/** 允许的目标状态（含自环，用于重复保存/重复编辑）。 */
const TRANSITIONS = {
  CREATED: ['SOURCES_SELECTED'],
  SOURCES_SELECTED: ['SOURCES_SELECTED', 'METHOD_SELECTED'],
  METHOD_SELECTED: ['METHOD_SELECTED', 'OUTLINE_PENDING'],
  OUTLINE_PENDING: ['OUTLINE_PENDING', 'OUTLINE_APPROVED'],
  OUTLINE_APPROVED: ['OUTLINE_PENDING', 'DRAFT_PENDING'],
  DRAFT_PENDING: ['DRAFT_PENDING', 'REVIEW_REQUIRED'],
  REVIEW_REQUIRED: ['REVIEW_REQUIRED', 'DRAFT_PENDING', 'APPROVED'],
  APPROVED: ['APPROVED', 'REVIEW_REQUIRED', 'EXPORTED'],
  EXPORTED: [],
  CANCELLED: [],
}

const ACTION_TARGETS = {
  select_sources: 'SOURCES_SELECTED',
  select_method: 'METHOD_SELECTED',
  save_outline: 'OUTLINE_PENDING',
  approve_outline: 'OUTLINE_APPROVED',
  review: 'REVIEW_REQUIRED',
  approve: 'APPROVED',
  export: 'EXPORTED',
}

export class TaskError extends Error {
  constructor(message, code = 'invalid_transition') {
    super(message)
    this.name = 'TaskError'
    this.code = code
  }
}

function nowIso() {
  return new Date().toISOString()
}

function newTaskId() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
  const random = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `T${stamp}-${random}`
}

function assertTransition(task, target) {
  if (task.status === 'CANCELLED') throw new TaskError('任务已取消，不能再变更')
  if (task.status === 'EXPORTED' && target !== 'EXPORTED') throw new TaskError('任务已导出归档，状态不可回退')
  const allowed = TRANSITIONS[task.status] ?? []
  if (!allowed.includes(target)) {
    throw new TaskError(
      `非法状态转移：${task.status} → ${target}。允许的目标：${allowed.length > 0 ? allowed.join(', ') : '（终态）'}`,
    )
  }
}

/**
 * 记住「这篇文章在哪个会话里」。
 * 一篇 = 一个会话：最近一次操作任务的会话就是它的家，客户端据此把
 * 工作台面板、快照和入口按钮绑定到同一个会话上。
 */
function touchSession(task, sessionId) {
  const id = typeof sessionId === 'string' && sessionId.trim() !== '' ? sessionId : null
  if (id === null) return
  if (task.session_id === id) return
  task.session_id = id
}

export class TaskStore {
  /** @param {string} root corpusRoot */
  constructor(root) {
    this.root = root
    this.dir = join(root, 'runtime', 'tasks')
    this.exportDir = join(root, 'runtime', 'exports')
  }

  async ready() {
    await mkdir(this.dir, { recursive: true })
    await mkdir(this.exportDir, { recursive: true })
  }

  fileOf(taskId) {
    return join(this.dir, `${taskId}.json`)
  }

  async save(task) {
    task.updated_at = nowIso()
    const target = this.fileOf(task.task_id)
    const tmp = `${target}.${process.pid}.tmp`
    await writeFile(tmp, `${JSON.stringify(task, null, 2)}\n`, 'utf8')
    await rename(tmp, target)
    return task
  }

  /**
   * 把某个任务接到当前会话上（不改状态、不写历史）。
   * 用于「在对话里打开某篇」和 0.4.0 之前建的旧任务认领。
   */
  async bindSession(taskId, sessionId) {
    const task = await this.get(taskId)
    const id = typeof sessionId === 'string' && sessionId.trim() !== '' ? sessionId.trim() : null
    if (id === null || task.session_id === id) return task
    task.session_id = id
    return this.save(task)
  }

  async get(taskId) {    if (!/^T[A-Za-z0-9-]{4,40}$/.test(String(taskId ?? ''))) {
      throw new TaskError(`任务号格式不正确：${taskId}`, 'invalid_task_id')
    }
    const file = this.fileOf(taskId)
    if (!existsSync(file)) throw new TaskError(`任务不存在：${taskId}`, 'task_not_found')
    return JSON.parse(await readFile(file, 'utf8'))
  }

  async list() {
    await this.ready()
    const files = (await readdir(this.dir)).filter(name => name.endsWith('.json'))
    const tasks = []
    for (const name of files) {
      try {
        const task = JSON.parse(await readFile(join(this.dir, name), 'utf8'))
        tasks.push({
          task_id: task.task_id,
          status: task.status,
          user_request: task.user_request,
          method_id: task.method_id,
          source_ids: task.source_ids,
          draft_version: task.draft_version,
          updated_at: task.updated_at,
          // 一篇文章对应一个会话：靠它把「哪篇在哪个会话里」带出去。
          session_id: typeof task.session_id === 'string' ? task.session_id : null,
        })
      } catch {
        // 单个损坏文件不影响列表
      }
    }
    return tasks.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
  }

  async create({ userRequest, constraints = {}, sourceIds = [], sessionId = null }) {
    await this.ready()
    const request = String(userRequest ?? '').trim()
    if (request === '') throw new TaskError('必须提供写作需求（user_request）', 'missing_request')
    const task = {
      task_id: newTaskId(),
      user_request: request,
      constraints: constraints ?? {},
      source_ids: Array.isArray(sourceIds) ? [...new Set(sourceIds.map(String))] : [],
      no_sources: Array.isArray(sourceIds) ? sourceIds.length === 0 : true,
      method_id: null,
      method_reason: [],
      outline_md: '',
      outline_version: 0,
      draft_version: 0,
      drafts: [],
      review_issues: [],
      // 人工对「待核实条目」的处理结果：claim_id → {status, note, by, at}
      // status ∈ pending / confirmed / flagged / ignored；pending 等于没有记录。
      verification_reviews: {},
      status: 'CREATED',
      session_id: typeof sessionId === 'string' && sessionId ? sessionId : null,
      history: [{ at: nowIso(), action: 'create', from: null, to: 'CREATED', note: '' }],
      created_at: nowIso(),
      updated_at: nowIso(),
      approved_by: null,
      exported_at: null,
      exports: [],
    }
    if (task.source_ids.length > 0) {
      assertTransition(task, 'SOURCES_SELECTED')
      task.history.push({ at: nowIso(), action: 'select_sources', from: 'CREATED', to: 'SOURCES_SELECTED', note: '创建时指定素材' })
      task.status = 'SOURCES_SELECTED'
    }
    return this.save(task)
  }

  /**
   * 状态迁移类操作。
   * @param {string} taskId
   * @param {keyof typeof ACTION_TARGETS} action
   * @param {Record<string, any>} payload
   * @param {{sessionId?: string}} [options] 当前会话，用于把文章锚定到会话
   */
  async apply(taskId, action, payload = {}, options = {}) {
    const target = ACTION_TARGETS[action]
    if (!target) throw new TaskError(`未知操作：${action}`, 'unknown_action')
    const task = await this.get(taskId)
    assertTransition(task, target)
    touchSession(task, options.sessionId)

    switch (action) {
      case 'select_sources': {
        const ids = Array.isArray(payload.sourceIds) ? [...new Set(payload.sourceIds.map(String))] : []
        const note = String(payload.note ?? '').trim()
        if (ids.length === 0) {
          // 全校版允许「没有任何素材先写」：必须写明原因，审稿时能看到这个决定是谁做的。
          if (note === '') {
            throw new TaskError('不选素材时必须提供 note 说明原因（例如「手上暂无材料，先出提纲」）', 'missing_sources')
          }
          task.source_ids = []
          task.no_sources = true
          task.sources_declared_note = note
          break
        }
        task.source_ids = ids
        task.no_sources = false
        break
      }
      case 'select_method': {
        const methodId = String(payload.methodId ?? '').trim()
        if (methodId === '') throw new TaskError('必须指定 method_id', 'missing_method')
        task.method_id = methodId
        task.method_reason = Array.isArray(payload.reason) ? payload.reason.map(String) : []
        break
      }
      case 'save_outline': {
        const outline = String(payload.outlineMd ?? '').trim()
        if (outline === '') throw new TaskError('提纲内容为空', 'missing_outline')
        if (task.status === 'OUTLINE_APPROVED') {
          // 已确认后又改提纲：必须重新确认
          task.outline_version += 1
          task.outline_md = outline
          task.status = 'OUTLINE_PENDING'
          task.history.push({ at: nowIso(), action, from: 'OUTLINE_APPROVED', to: 'OUTLINE_PENDING', note: '提纲被修改，需重新确认' })
          return this.save(task)
        }
        task.outline_md = outline
        task.outline_version += 1
        break
      }
      case 'approve_outline': {
        if (!String(task.outline_md ?? '').trim()) throw new TaskError('没有提纲可确认', 'missing_outline')
        break
      }
      case 'review': {
        if (task.drafts.length === 0) throw new TaskError('还没有草稿可送审', 'missing_draft')
        task.review_issues = Array.isArray(payload.issues) ? payload.issues : task.review_issues
        // 审计明细（逐条判定）跟着「最新一版草稿」存档，供右侧栏「待核实」面板逐条展示。
        // 不递增版本：这次没有产生新稿，只是把这一版草稿的核对结果记下来。
        const latest = task.drafts[task.drafts.length - 1]
        if (Array.isArray(payload.claims)) {
          latest.audit_claims = payload.claims
          latest.audited_at = nowIso()
        }
        if (payload.summary && typeof payload.summary === 'object') {
          latest.audit_summary = payload.summary
        }
        break
      }
      case 'approve': {
        if (task.drafts.length === 0) throw new TaskError('没有草稿可批准', 'missing_draft')
        const blocking = (task.review_issues ?? []).filter(issue => issue?.severity === 'blocking')
        if (blocking.length > 0 && payload.force !== true) {
          throw new TaskError(
            `仍有 ${blocking.length} 项阻断问题未处理；处理后再批准，或由人工显式确认 force=true`,
            'blocking_issues',
          )
        }
        task.approved_by = String(payload.approvedBy ?? '').trim() || '未署名审稿人'
        break
      }
      case 'export': {
        if (task.drafts.length === 0) throw new TaskError('没有草稿可导出', 'missing_draft')
        task.exported_at = nowIso()
        break
      }
      default:
        break
    }

    const from = task.status
    task.status = target
    task.history.push({
      at: nowIso(),
      action,
      from,
      to: target,
      note: typeof payload.note === 'string' ? payload.note : '',
    })
    return this.save(task)
  }

  /**
   * 记录一条「待核实条目」的人工处理结果。
   *
   * 它**不改任务状态**：确证/忽略只是把一条核查结论定下来，不代表稿件已批准、
   * 更不代表可以对外发布。状态仍是 approve / export 那两个动作的事。
   *
   * @param {string} taskId
   * @param {{claimId: string, status: string, note?: string, by?: string}} input
   * @param {{sessionId?: string}} [options]
   */
  async markVerification(taskId, input = {}, options = {}) {
    const ALLOWED = ['pending', 'confirmed', 'flagged', 'ignored']
    const claimId = String(input.claimId ?? '').trim()
    if (claimId === '') throw new TaskError('必须提供 claim_id（条目编号，如 C003）', 'missing_claim')
    const status = String(input.status ?? '').trim()
    if (!ALLOWED.includes(status)) {
      throw new TaskError(`未知的处理结果：${status || '（空）'}；可用 ${ALLOWED.join(' / ')}`, 'invalid_status')
    }
    const task = await this.get(taskId)
    if (!task.verification_reviews || typeof task.verification_reviews !== 'object') {
      task.verification_reviews = {}
    }
    touchSession(task, options.sessionId)
    const note = String(input.note ?? '').trim()
    if (status === 'pending') delete task.verification_reviews[claimId]
    else {
      task.verification_reviews[claimId] = {
        status,
        note,
        by: String(input.by ?? '').trim() || '未署名审稿人',
        at: nowIso(),
      }
    }
    task.history.push({
      at: nowIso(),
      action: 'verification',
      from: task.status,
      to: task.status,
      note: `${claimId} → ${status}${note === '' ? '' : `：${note}`}`,
    })
    return this.save(task)
  }

  /** 最新一版草稿上的逐条判定（没有审计过就是空数组）。 */
  static auditClaimsOf(task) {
    const draft = TaskStore.latestDraft(task)
    return draft && Array.isArray(draft.audit_claims) ? draft.audit_claims : []
  }

  /** 取消任务（任意非终态）。 */
  async cancel(taskId, note = '', options = {}) {    const task = await this.get(taskId)
    if (task.status === 'CANCELLED') return task
    if (task.status === 'EXPORTED') throw new TaskError('已导出的任务不能取消', 'invalid_transition')
    const from = task.status
    touchSession(task, options.sessionId)
    task.status = 'CANCELLED'
    task.history.push({ at: nowIso(), action: 'cancel', from, to: 'CANCELLED', note })
    return this.save(task)
  }

  /**
   * 保存草稿（要求提纲已确认）。
   * @param {string} taskId
   * @param {{textMd: string, claims?: any[], audit?: any, note?: string}} input
   * @param {{sessionId?: string}} [options]
   */
  async saveDraft(taskId, input, options = {}) {
    const task = await this.get(taskId)
    if (!['OUTLINE_APPROVED', 'DRAFT_PENDING', 'REVIEW_REQUIRED'].includes(task.status)) {
      throw new TaskError(
        `当前状态 ${task.status} 不允许起草：必须先 approve_outline（提纲未确认不进入长文生成）`,
        'outline_not_approved',
      )
    }
    const text = String(input.textMd ?? '')
    if (text.trim() === '') throw new TaskError('草稿内容为空', 'empty_draft')
    touchSession(task, options.sessionId)
    const target = 'DRAFT_PENDING'
    assertTransition(task, target)

    const version = task.draft_version + 1
    task.draft_version = version
    task.drafts.push({
      version,
      text_md: text,
      claims: Array.isArray(input.claims) ? input.claims : [],
      audit_summary: input.audit?.summary ?? null,
      note: String(input.note ?? ''),
      created_at: nowIso(),
    })
    const from = task.status
    task.status = target
    task.history.push({ at: nowIso(), action: 'save_draft', from, to: target, note: `v${version}` })
    return this.save(task)
  }

  /** 最近一版草稿。 */
  static latestDraft(task) {
    return task.drafts.length === 0 ? null : task.drafts[task.drafts.length - 1]
  }

  /**
   * 写导出文件。
   * @param {string} taskId
   * @param {{content: string, filename: string}} input
   * @param {{sessionId?: string}} [options]
   */
  async writeExport(taskId, input, options = {}) {
    const task = await this.get(taskId)
    const dir = join(this.exportDir, taskId)
    await mkdir(dir, { recursive: true })
    const safeName = input.filename.replace(/[\\/:*?"<>|]/g, '_')
    const target = join(dir, safeName)
    await writeFile(target, input.content, 'utf8')
    task.exports.push({ path: target, at: nowIso(), filename: safeName })
    touchSession(task, options.sessionId)
    await this.save(task)
    return target
  }
}
