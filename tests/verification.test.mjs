import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { apply } from '../packages/writing-assistant/lib/index.js'
import { libraryTest, corpusRoot, fakeContext } from './helpers.mjs'

const TMP_ROOT = join(corpusRoot, 'tests', '.tmp')

async function tempCorpus() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'verify-'))
  await cp(join(corpusRoot, 'catalog'), join(root, 'catalog'), { recursive: true })
  await cp(join(corpusRoot, 'corpus'), join(root, 'corpus'), { recursive: true })
  return root
}

/** 调用工具并同时拿到「模型看到的文本」「结构化数据」「流程块」。 */
async function harness(root) {
  const { ctx, tools } = fakeContext()
  apply(ctx, { corpusRoot: root })
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  const call = async (name, args = {}) => {
    const tool = byName.get(name)
    assert.ok(tool, `工具 ${name} 应已注册`)
    const value = await tool.execute(args)
    const flowMatch = /<writing_flow>\s*([\s\S]*?)\s*<\/writing_flow>/.exec(
      tool.output.render({}, value).map(part => part.text).join('\n'),
    )
    return {
      text: value.text,
      data: JSON.parse(value.dataJSON),
      flow: flowMatch ? JSON.parse(flowMatch[1]) : null,
    }
  }
  return { tools, byName, call }
}

/** 建任务 → 提纲确认 → 存草稿 → 审计，返回 taskId 与审计结果。 */
async function auditedTask(call) {
  const created = await call('writing_task', { action: 'create', user_request: '写一篇大中小学思政课一体化改革经验材料' })
  const taskId = created.data.task.task_id
  await call('writing_task', { action: 'select_sources', task_id: taskId, source_ids: ['S002'] })
  await call('writing_task', { action: 'select_method', task_id: taskId, method_id: 'problem-driven' })
  await call('writing_task', {
    action: 'save_outline',
    task_id: taskId,
    outline_md: '## 一、主要问题\n## 二、针对性举措\n## 三、主要成果',
  })
  await call('writing_task', { action: 'approve_outline', task_id: taskId })

  const draftText = '## 一、主要问题\n\n2031年，学校建成大中小学思政课一体化国家级示范区。'
  await call('draft_save', { task_id: taskId, text_md: draftText })
  const audit = await call('draft_validate', { task_id: taskId, text_md: draftText })
  return { taskId, audit }
}

libraryTest('流程块：状态变化时带 step 与中文状态名，供客户端即时刷新步骤条', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)

  const created = await call('writing_task', { action: 'create', user_request: '写一篇经验材料' })
  assert.equal(created.flow.kind, 'writing-flow')
  assert.equal(created.flow.step, 1)
  assert.equal(created.flow.status_label, '明确任务')

  const taskId = created.data.task.task_id
  const sourced = await call('writing_task', { action: 'select_sources', task_id: taskId, source_ids: ['S002'] })
  assert.equal(sourced.flow.step, 2)
  await call('writing_task', { action: 'select_method', task_id: taskId, method_id: 'experience-summary' })

  await call('writing_task', {
    action: 'save_outline',
    task_id: taskId,
    outline_md: '## 一、背景\n## 二、举措',
  })
  const approved = await call('writing_task', { action: 'approve_outline', task_id: taskId })
  assert.equal(approved.flow.step, 4, '提纲确认后应该已经进入第 4 步「撰写初稿」')

  const saved = await call('draft_save', { task_id: taskId, text_md: '## 一、背景\n\n正文一句。' })
  assert.equal(saved.flow.step, 4, '写初稿期间步骤必须停在第 4 步，不能还显示第 1 步')
  assert.equal(saved.flow.draft_version, 1)
})

libraryTest('流程块：工作台快照与流程块给出同一个 step（口径只有 Host 一份）', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)
  const { taskId } = await auditedTask(call)

  const workbench = await call('writing_workbench', { task_id: taskId })
  const audit = await call('draft_validate', {
    task_id: taskId,
    text_md: '## 一、主要问题\n\n2031年，学校建成大中小学思政课一体化国家级示范区。',
  })
  assert.equal(workbench.data.task.step, audit.flow.step)
  assert.equal(workbench.data.task.status_label, audit.flow.status_label)
})

libraryTest('待核实条目：list 给出编号，mark=confirmed 后待核实数下降、条目保留处理记录', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)
  const { taskId, audit } = await auditedTask(call)
  assert.ok(audit.data.summary.claims >= 1)

  const listed = await call('writing_verification', { action: 'list', task_id: taskId })
  assert.equal(listed.data.verification.all >= 1, true)
  const first = listed.data.verification.items[0]
  assert.equal(first.review.status, 'pending')
  const pendingBefore = listed.data.verification.total

  const marked = await call('writing_verification', {
    action: 'mark',
    task_id: taskId,
    claim_id: first.id,
    status: 'confirmed',
    note: '已电话核实',
    by: '宣传部 张三',
  })
  assert.equal(marked.flow.verification.pending, pendingBefore - 1)
  const after = marked.data.verification.items.find(item => item.id === first.id)
  assert.equal(after.review.status, 'confirmed')
  assert.equal(after.review.note, '已电话核实')

  // 工作台快照与右侧栏读的是同一份数据
  const workbench = await call('writing_workbench', { task_id: taskId })
  const item = workbench.data.task.verification.items.find(entry => entry.id === first.id)
  assert.equal(item.review.status, 'confirmed')
  assert.equal(workbench.data.task.verification.total, pendingBefore - 1)
})

libraryTest('待核实条目：mark 不改任务状态；ignored 计入已忽略但不算确证', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)
  const { taskId } = await auditedTask(call)

  const before = await call('writing_task', { action: 'get', task_id: taskId })
  const listed = await call('writing_verification', { action: 'list', task_id: taskId })
  const first = listed.data.verification.items[0]

  const ignored = await call('writing_verification', {
    action: 'mark',
    task_id: taskId,
    claim_id: first.id,
    status: 'ignored',
    note: '这句不用写具体数字',
  })
  assert.equal(ignored.data.verification.counts.ignored, 1)
  assert.equal(ignored.data.verification.counts.confirmed, 0)

  const after = await call('writing_task', { action: 'get', task_id: taskId })
  assert.equal(after.data.task.status, before.data.task.status, '处理核查条目不能推动任务状态')
})

libraryTest('待核实条目：拒绝不存在的 claim_id，也拒绝非法结论', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)
  const { taskId } = await auditedTask(call)

  await assert.rejects(
    () => call('writing_verification', { action: 'mark', task_id: taskId, claim_id: 'C999', status: 'confirmed' }),
    /没有条目 C999/,
  )
  const listed = await call('writing_verification', { action: 'list', task_id: taskId })
  const first = listed.data.verification.items[0]
  await assert.rejects(
    () => call('writing_verification', { action: 'mark', task_id: taskId, claim_id: first.id, status: 'approved' }),
    // 官方参数校验（enum）会先拦下来；没有官方校验时的兜底是 TaskError。
    /must be one of|未知的处理结果/,
  )
})

libraryTest('待核实条目：没有任务时提示先审计，且不会崩', async () => {
  const root = await tempCorpus()
  const { call } = await harness(root)
  const created = await call('writing_task', { action: 'create', user_request: '写一篇总结' })
  const report = await call('writing_verification', {
    action: 'list',
    task_id: created.data.task.task_id,
  })
  assert.match(report.text, /还没有可处理的待核实条目/)
})
