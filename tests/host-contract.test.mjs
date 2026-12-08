import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { apply, dshToolsAvailable } from '../packages/writing-assistant/lib/index.js'
import { libraryTest, corpusRoot, fakeContext } from './helpers.mjs'

const TMP_ROOT = join(corpusRoot, 'tests', '.tmp')

async function tempCorpus() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'contract-'))
  await cp(join(corpusRoot, 'catalog'), join(root, 'catalog'), { recursive: true })
  await cp(join(corpusRoot, 'corpus'), join(root, 'corpus'), { recursive: true })
  return root
}

/**
 * 契约测试：用**真实的** @deepseek-ai/dsh-tools（0.2.1-rc.3）装载工具定义，
 * 确认 friendly parameters 被转换成官方 JSON Schema、必填项与 enum 生效、
 * output.schema 与 render 被正确接受。
 *
 * 发行版 DSH 只有 dist，没有 src/.d.ts，所以这里以「运行时真实模块」为准。
 * 若本地没有 ./node_modules（见 packages/writing-assistant/README.md 的 dev 说明），
 * 本文件会跳过，不会让测试假绿或假红。
 */

const available = dshToolsAvailable

function registerTools() {
  const { ctx, tools } = fakeContext()
  apply(ctx, { corpusRoot })
  return new Map(tools.map(tool => [tool.name, tool]))
}

test('契约：真实 dsh-tools 可用（否则本文件其余用例跳过）', { skip: !available ? '本地未链接 @deepseek-ai/dsh-tools，跳过契约测试' : false }, () => {
  assert.equal(available, true)
})

test('契约：parameters 被编译为合法 JSON Schema', { skip: !available }, () => {
  const tools = registerTools()
  const search = tools.get('material_search')
  const schema = search.parameters
  assert.equal(schema.type, 'object')
  assert.deepEqual(schema.required, ['query'])
  assert.equal(schema.properties.query.type, 'string')
  assert.equal(schema.properties.source_ids.type, 'array')
  assert.equal(schema.properties.source_ids.items.type, 'string')

  const task = tools.get('writing_task')
  assert.deepEqual(task.parameters.required, ['action'])
  assert.deepEqual(task.parameters.properties.action.enum, [
    'create', 'get', 'list', 'select_sources', 'select_method',
    'save_outline', 'approve_outline', 'review', 'approve', 'cancel',
  ])

  // 每个工具的 schema 都必须通过官方校验（defineTool 内部已校验，这里再确认结构完整）
  for (const tool of tools.values()) {
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.parameters.properties, 'object')
  }
})

test('契约：output.schema 与 render 保留', { skip: !available }, () => {
  const tools = registerTools()
  for (const tool of tools.values()) {
    assert.ok(tool.output.schema, `${tool.name} 应有 output.schema`)
    assert.equal(tool.output.schema.type, 'object')
    // flowText 可选：只有会改任务状态的工具才有这一段。
    const keys = Object.keys(tool.output.schema.properties).sort()
    assert.deepEqual(keys, ['dataJSON', 'flowText', 'text'])
    assert.equal(typeof tool.output.render, 'function')
  }
  const workbench = tools.get('writing_workbench')
  const rendered = workbench.output.render({}, { text: '摘要', dataJSON: '{"kind":"writing-workbench"}' })
  assert.equal(rendered.length, 1)
  assert.equal(rendered[0].type, 'text')
  assert.ok(rendered[0].text.includes('<writing_workbench>'))
})

test('契约：缺少必填参数被官方校验拦下', { skip: !available }, async () => {
  const tools = registerTools()
  await assert.rejects(
    () => tools.get('material_search').execute({ limit: 3 }),
    (error) => error.name === 'ToolArgsError' && /query/.test(error.message),
  )
})

test('契约：enum 之外的取值被官方校验拦下', { skip: !available }, async () => {
  const tools = registerTools()
  await assert.rejects(
    () => tools.get('writing_task').execute({ action: 'publish_directly' }),
    (error) => error.name === 'ToolArgsError' && /must be one of/.test(error.message),
  )
})

libraryTest('契约：返回值符合 output.schema（text + dataJSON 均为字符串）', { skip: !available }, async () => {
  const tools = registerTools()
  const value = await tools.get('material_list').execute({})
  assert.equal(typeof value.text, 'string')
  assert.equal(typeof value.dataJSON, 'string')
  const parsed = JSON.parse(value.dataJSON)
  assert.equal(parsed.matched, 3)
  assert.equal(value.text.includes('S001'), true)
})

libraryTest('契约：工作台工具返回值可被客户端解析（JSON 有效且含 kind）', { skip: !available }, async () => {
  const tools = registerTools()
  const value = await tools.get('writing_workbench').execute({})
  const parsed = JSON.parse(value.dataJSON)
  assert.equal(parsed.kind, 'writing-workbench')
  assert.equal(parsed.version, 3)
  assert.equal(parsed.session_id, null)
  assert.equal(parsed.materials.length, 3)
  const rendered = tools.get('writing_workbench').output.render({}, value)
  const payload = /<writing_workbench>\s*([\s\S]*?)\s*<\/writing_workbench>/.exec(rendered[0].text)
  assert.ok(payload, '渲染结果应包含可解析的负载块')
  assert.equal(JSON.parse(payload[1]).kind, 'writing-workbench')
})

test('契约：timeoutMs 透传给运行时可识别的数值', { skip: !available }, () => {
  const tools = registerTools()
  for (const tool of tools.values()) {
    if (tool.timeoutMs === undefined) continue
    assert.equal(typeof tool.timeoutMs, 'number')
    assert.ok(tool.timeoutMs > 0)
  }
})

libraryTest('契约：导出路径落在素材库 runtime 内', { skip: !available }, async () => {
  const root = await tempCorpus()
  try {
    const { ctx, tools: registered } = fakeContext()
    apply(ctx, { corpusRoot: root })
    const tools = new Map(registered.map(tool => [tool.name, tool]))

    const created = await tools.get('writing_task').execute({ action: 'create', user_request: '契约测试', source_ids: ['S003'] })
    const taskId = JSON.parse(created.dataJSON).task.task_id
    await tools.get('writing_task').execute({ action: 'select_method', task_id: taskId, method_id: 'experience-summary' })
    await tools.get('writing_task').execute({ action: 'save_outline', task_id: taskId, outline_md: '## 一、思路' })
    await tools.get('writing_task').execute({ action: 'approve_outline', task_id: taskId })
    await tools.get('draft_save').execute({ task_id: taskId, text_md: '## 一、思路\n\n正文。' })
    const exported = await tools.get('draft_export').execute({ task_id: taskId, stage: 'review' })
    const data = JSON.parse(exported.dataJSON)
    const normalized = data.path.replaceAll('\\', '/')
    assert.ok(normalized.includes('/runtime/exports/'), '导出必须写在 runtime/exports 下')
    assert.ok(normalized.startsWith(root.replaceAll('\\', '/')), '导出不得离开素材库根目录')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('契约：writing_workbench 按会话挑任务，并给出其他在写的文章', { skip: !available }, async () => {
  const root = await tempCorpus()
  try {
    const { ctx, tools: registered } = fakeContext()
    apply(ctx, { corpusRoot: root })
    const tools = new Map(registered.map(tool => [tool.name, tool]))
    // 真实运行时由 exec.agent.session.id 提供；这里模拟两个不同的会话。
    const execIn = sessionId => ({ agent: { session: { id: sessionId } } })

    const first = await tools.get('writing_task').execute(
      { action: 'create', user_request: '写一篇工作模式总结', source_ids: ['S001'] },
      execIn('session-a'),
    )
    const firstId = JSON.parse(first.dataJSON).task.task_id
    const second = await tools.get('writing_task').execute(
      { action: 'create', user_request: '写一篇经验案例', source_ids: ['S003'] },
      execIn('session-b'),
    )
    const secondId = JSON.parse(second.dataJSON).task.task_id
    assert.notEqual(firstId, secondId)

    // 在 session-a 里不带 task_id：应当拿到自己的那一篇，而不是最近创建的那篇。
    const inA = JSON.parse((await tools.get('writing_workbench').execute({}, execIn('session-a'))).dataJSON)
    assert.equal(inA.session_id, 'session-a')
    assert.equal(inA.task.id, firstId, '本会话的那篇优先')
    assert.equal(inA.tasks.length, 1, '当前这篇不重复出现在「其他在写」里')
    assert.equal(inA.tasks[0].id, secondId)
    assert.equal(inA.tasks[0].session_id, 'session-b', '带出会话号，界面才能跳过去')

    // 在 session-b 里：换成另一篇。
    const inB = JSON.parse((await tools.get('writing_workbench').execute({}, execIn('session-b'))).dataJSON)
    assert.equal(inB.task.id, secondId)
    assert.equal(inB.tasks[0].id, firstId)

    // 显式指定 task_id 时仍然以它为准（在对话里跨篇查看）。
    const forced = JSON.parse((await tools.get('writing_workbench').execute({ task_id: firstId }, execIn('session-b'))).dataJSON)
    assert.equal(forced.task.id, firstId)

    // 没有会话信息（脚本/子智能体调用）时退回最近一篇，不报错。
    const anonymous = JSON.parse((await tools.get('writing_workbench').execute({})).dataJSON)
    assert.equal(anonymous.session_id, null)
    assert.ok(anonymous.task !== null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('契约：新会话不继承别的会话的文章，旧任务点名后才认领', { skip: !available }, async () => {
  const root = await tempCorpus()
  try {
    const { ctx, tools: registered } = fakeContext()
    apply(ctx, { corpusRoot: root })
    const tools = new Map(registered.map(tool => [tool.name, tool]))
    const execIn = sessionId => ({ agent: { session: { id: sessionId } } })
    const workbench = async (args, exec) => JSON.parse((await tools.get('writing_workbench').execute(args, exec)).dataJSON)

    const created = await tools.get('writing_task').execute(
      { action: 'create', user_request: '写一篇工作模式总结', source_ids: ['S001'] },
      execIn('session-old'),
    )
    const oldId = JSON.parse(created.dataJSON).task.task_id

    // 新会话（刚点「新建一篇」）：不能显示别人的文章，只列出「在写的文章」。
    const fresh = await workbench({}, execIn('session-new'))
    assert.equal(fresh.task, null, '新会话不该继承别的会话的任务')
    assert.equal(fresh.tasks.length, 1)
    assert.equal(fresh.tasks[0].id, oldId)

    // 在旧会话里点名打开自己那篇：照旧，不抢不丢。
    const back = await workbench({ task_id: oldId }, execIn('session-old'))
    assert.equal(back.task.id, oldId)

    // 0.4.0 之前建的旧任务（没有会话）：只在别的会话里点名认领，不自动被抢。
    const anon = await tools.get('writing_task').execute({ action: 'create', user_request: '旧任务：写一篇经验案例' })
    const legacyId = JSON.parse(anon.dataJSON).task.task_id
    const notStolen = await workbench({}, execIn('session-new'))
    assert.equal(notStolen.task, null, '旧任务不会自己跑到新会话里')
    assert.ok(notStolen.tasks.some(entry => entry.id === legacyId && entry.session_id === null), '旧任务在列表里标成未绑定')

    const adopted = await workbench({ task_id: legacyId }, execIn('session-new'))
    assert.equal(adopted.task.id, legacyId)
    const afterAdopt = await workbench({}, execIn('session-new'))
    assert.equal(afterAdopt.task.id, legacyId, '认领之后这个会话就默认是它')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
