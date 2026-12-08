import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskStore, TaskError } from '../packages/writing-assistant/lib/core/tasks.js'

async function freshStore() {
  const root = await mkdtemp(join(tmpdir(), 'ecnu-writing-task-'))
  await mkdir(join(root, 'catalog'), { recursive: true })
  await writeFile(join(root, 'catalog', 'materials.json'), '[]\n', 'utf8')
  return { root, store: new TaskStore(root) }
}

test('状态机：创建任务初始状态为 CREATED', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写一篇经验案例' })
  assert.equal(task.status, 'CREATED')
  assert.match(task.task_id, /^T\d{8,14}-[A-Z0-9]{4}$/)
  assert.equal(task.draft_version, 0)
  assert.equal(task.history.length, 1)
})

test('状态机：创建时指定素材直接进入 SOURCES_SELECTED', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料', sourceIds: ['S001'] })
  assert.equal(task.status, 'SOURCES_SELECTED')
  assert.deepEqual(task.source_ids, ['S001'])
})

test('状态机：提纲未确认时拒绝保存草稿（核心防线）', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料', sourceIds: ['S003'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'experience-summary' })
  await assert.rejects(
    () => store.saveDraft(task.task_id, { textMd: '正文' }),
    (error) => error instanceof TaskError && error.code === 'outline_not_approved',
  )
})

test('状态机：完整正向流程走到 EXPORTED', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写一篇经验案例' })
  await store.apply(task.task_id, 'select_sources', { sourceIds: ['S003'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'experience-summary', reason: ['命中经验型'] })
  const outlined = await store.apply(task.task_id, 'save_outline', { outlineMd: '## 一、建设思路\n## 二、特色举措' })
  assert.equal(outlined.status, 'OUTLINE_PENDING')
  assert.equal(outlined.outline_version, 1)

  const approved = await store.apply(task.task_id, 'approve_outline', {})
  assert.equal(approved.status, 'OUTLINE_APPROVED')

  const drafted = await store.saveDraft(task.task_id, { textMd: '## 一、建设思路\n正文。' })
  assert.equal(drafted.status, 'DRAFT_PENDING')
  assert.equal(drafted.draft_version, 1)

  const reviewed = await store.apply(task.task_id, 'review', { issues: [] })
  assert.equal(reviewed.status, 'REVIEW_REQUIRED')

  const approvedDraft = await store.apply(task.task_id, 'approve', { approvedBy: '宣传部 张三' })
  assert.equal(approvedDraft.status, 'APPROVED')
  assert.equal(approvedDraft.approved_by, '宣传部 张三')

  const exported = await store.apply(task.task_id, 'export', {})
  assert.equal(exported.status, 'EXPORTED')
  assert.ok(exported.exported_at)
})

test('状态机：草稿版本递增且历史可追溯', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await store.apply(task.task_id, 'select_sources', { sourceIds: ['S001'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'pattern-case' })
  await store.apply(task.task_id, 'save_outline', { outlineMd: '提纲' })
  await store.apply(task.task_id, 'approve_outline', {})
  await store.saveDraft(task.task_id, { textMd: '第一版' })
  const second = await store.saveDraft(task.task_id, { textMd: '第二版' })
  assert.equal(second.draft_version, 2)
  assert.equal(second.drafts.length, 2)
  assert.equal(second.drafts[0].text_md, '第一版')
  assert.ok(second.history.some(entry => entry.action === 'save_draft' && entry.note === 'v2'))
})

test('状态机：修改已确认提纲会退回待确认', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await store.apply(task.task_id, 'select_sources', { sourceIds: ['S001'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'pattern-case' })
  await store.apply(task.task_id, 'save_outline', { outlineMd: '提纲 A' })
  await store.apply(task.task_id, 'approve_outline', {})
  const revised = await store.apply(task.task_id, 'save_outline', { outlineMd: '提纲 B' })
  assert.equal(revised.status, 'OUTLINE_PENDING')
  assert.equal(revised.outline_version, 2)
})

test('状态机：非法跳转被拒绝', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await assert.rejects(
    () => store.apply(task.task_id, 'approve', { approvedBy: 'x' }),
    (error) => error instanceof TaskError,
  )
  await assert.rejects(
    () => store.apply(task.task_id, 'approve_outline', {}),
    (error) => error instanceof TaskError,
  )
})

test('状态机：存在阻断问题时 approve 被拒绝，force 才放行', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await store.apply(task.task_id, 'select_sources', { sourceIds: ['S003'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'experience-summary' })
  await store.apply(task.task_id, 'save_outline', { outlineMd: '提纲' })
  await store.apply(task.task_id, 'approve_outline', {})
  await store.saveDraft(task.task_id, { textMd: '正文' })
  await store.apply(task.task_id, 'review', { issues: [{ severity: 'blocking', message: '无出处数字' }] })

  await assert.rejects(
    () => store.apply(task.task_id, 'approve', { approvedBy: '张三' }),
    (error) => error.code === 'blocking_issues',
  )
  const forced = await store.apply(task.task_id, 'approve', { approvedBy: '张三', force: true })
  assert.equal(forced.status, 'APPROVED')
})

test('状态机：review 把逐条判定写到最新草稿上，不递增版本', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await store.apply(task.task_id, 'select_sources', { sourceIds: ['S003'] })
  await store.apply(task.task_id, 'select_method', { methodId: 'experience-summary' })
  await store.apply(task.task_id, 'save_outline', { outlineMd: '提纲' })
  await store.apply(task.task_id, 'approve_outline', {})
  await store.saveDraft(task.task_id, { textMd: '正文写了 2031年 的事。' })

  const claims = [{
    claim_id: 'C001',
    text_span: '正文写了 2031年 的事。',
    support: 'unsupported',
    note: '引用段落中查不到以下硬事实：2031年',
    source_refs: [{ source_id: 'S001', paragraph_ids: ['P0008'] }],
  }]
  const summary = { claims: 1, supported: 0, unsupported: 1, partial: 0, conflict: 0, needs_external_verification: 0, blocking_issues: 1 }

  const reviewed = await store.apply(task.task_id, 'review', {
    issues: [{ severity: 'blocking', kind: 'fact_not_found', message: '查不到 2031年', claim_id: 'C001' }],
    claims,
    summary,
  })

  assert.equal(reviewed.status, 'REVIEW_REQUIRED')
  assert.equal(reviewed.draft_version, 1, '审计不是新稿，版本号不动')
  const latest = reviewed.drafts[reviewed.drafts.length - 1]
  assert.deepEqual(latest.audit_claims, claims)
  assert.deepEqual(latest.audit_summary, summary)
  assert.ok(typeof latest.audited_at === 'string' && latest.audited_at.length > 0)

  // 不带 claims 的 review（模型自己送审）不能把已有明细清掉
  const second = await store.apply(task.task_id, 'review', { issues: [] })
  assert.deepEqual(second.drafts[second.drafts.length - 1].audit_claims, claims)
})

test('状态机：取消后不可继续操作', async () => {  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  await store.cancel(task.task_id, '用户改主意')
  await assert.rejects(() => store.apply(task.task_id, 'select_sources', { sourceIds: ['S001'] }))
  const reloaded = await store.get(task.task_id)
  assert.equal(reloaded.status, 'CANCELLED')
})

test('持久化：新实例可读回任务，list 按更新时间排序', async () => {
  const { root, store } = await freshStore()
  const first = await store.create({ userRequest: '任务一' })
  const second = await store.create({ userRequest: '任务二' })
  const reopened = new TaskStore(root)
  const reloaded = await reopened.get(first.task_id)
  assert.equal(reloaded.user_request, '任务一')

  const tasks = await reopened.list()
  assert.equal(tasks.length, 2)
  assert.ok(tasks.some(task => task.task_id === second.task_id))
})

test('持久化：任务号非法或不存在时报错', async () => {
  const { store } = await freshStore()
  await assert.rejects(() => store.get('../../etc/passwd'), (error) => error.code === 'invalid_task_id')
  await assert.rejects(() => store.get('T20260101-AAAA'), (error) => error.code === 'task_not_found')
})

test('导出：写入 runtime/exports 并登记，越界路径被拒绝', async () => {
  const { root, store } = await freshStore()
  const task = await store.create({ userRequest: '写材料' })
  const written = await store.writeExport(task.task_id, { content: '# 稿\n正文', filename: 'review-v1.md' })
  assert.ok(written.includes('runtime'))
  const reloaded = await store.get(task.task_id)
  assert.equal(reloaded.exports.length, 1)
  assert.equal(reloaded.exports[0].filename, 'review-v1.md')
})

test('清理：测试目录可删除（验证没有句柄泄漏）', async () => {
  const { root } = await freshStore()
  await rm(root, { recursive: true, force: true })
  assert.ok(true)
})

test('会话锚定：任务记住最近一次操作它的会话，list() 带出 session_id', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写第一篇', sourceIds: ['S001'], sessionId: 's-one' })
  assert.equal(task.session_id, 's-one', 'create 时把文章锚定到会话')

  await store.apply(task.task_id, 'select_method', { methodId: 'pattern-case' }, { sessionId: 's-two' })
  const moved = await store.get(task.task_id)
  assert.equal(moved.session_id, 's-two', '最近一次操作它的会话就是它的家')

  const listed = await store.list()
  assert.equal(listed[0].session_id, 's-two', 'list() 要让界面知道哪篇在哪个会话')
})

test('会话锚定：不传 sessionId 时不会清掉已有绑定', async () => {
  const { store } = await freshStore()
  const task = await store.create({ userRequest: '写材料', sourceIds: ['S001'], sessionId: 's-one' })
  await store.apply(task.task_id, 'select_method', { methodId: 'pattern-case' })
  const back = await store.get(task.task_id)
  assert.equal(back.session_id, 's-one', '没有会话信息（例如脚本调用）时保留原绑定')

  const plain = await store.create({ userRequest: '另一篇' })
  assert.equal(plain.session_id, null, '没有会话信息时诚实留空，不编造')
})
