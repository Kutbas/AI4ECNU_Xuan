import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, rm, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { apply } from '../packages/writing-assistant/lib/index.js'
import { libraryTest, corpusRoot, fakeContext } from './helpers.mjs'

const TMP_ROOT = join(corpusRoot, 'tests', '.tmp')

/** 复制一份素材库到临时目录，避免测试写脏 runtime/。 */
async function tempCorpus() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'e2e-'))
  await cp(join(corpusRoot, 'catalog'), join(root, 'catalog'), { recursive: true })
  await cp(join(corpusRoot, 'corpus'), join(root, 'corpus'), { recursive: true })
  return root
}

async function harness(root) {
  const { ctx, tools } = fakeContext()
  apply(ctx, { corpusRoot: root })
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  const call = async (name, args = {}) => {
    const tool = byName.get(name)
    assert.ok(tool, `工具 ${name} 应已注册`)
    const value = await tool.execute(args)
    return { text: value.text, data: JSON.parse(value.dataJSON) }
  }
  return { tools, byName, call }
}

test('Host：注册 13 个工具且声明完整', async () => {
  const { tools } = await harness(corpusRoot)
  const names = tools.map(tool => tool.name).sort()
  assert.deepEqual(names, [
    'draft_export',
    'draft_save',
    'draft_validate',
    'material_add_text',
    'material_import',
    'material_import_inbox',
    'material_list',
    'material_read',
    'material_search',
    'writing_method_recommend',
    'writing_task',
    'writing_verification',
    'writing_workbench',
  ])
  for (const tool of tools) {
    assert.ok(tool.description.length > 20, `${tool.name} 应有面向模型的说明`)
    assert.equal(typeof tool.parameters, 'object')
    assert.ok(tool.output.schema)
    const rendered = tool.output.render({}, { text: 'hi', dataJSON: '{}' })
    assert.equal(rendered[0].type, 'text')
    assert.ok(rendered[0].text.includes('hi'))
    assert.equal(typeof tool.execute, 'function')
  }
})

libraryTest('Host：material_list 与 material_search 可用', async () => {
  const { call } = await harness(corpusRoot)
  const list = await call('material_list')
  assert.ok(list.data.matched > 0, '库里应有可列出的素材')
  const first = list.data.materials[0]
  assert.ok(list.text.includes(first.source_id))

  // 查询词从第一篇的标题里取，不依赖具体是哪一篇材料
  const phrase = String(first.title).replace(/[\s·、，。：:…（）()「」]/g, '').slice(0, 8)
  const searched = await call('material_search', { query: phrase, limit: 3 })
  assert.ok(searched.data.results.length > 0)
  assert.equal(searched.data.results[0].source_id, first.source_id)

  const missing = await call('material_search', { query: '量子纠缠拓扑绝缘体' })
  assert.equal(missing.data.results.length, 0)
  assert.ok(missing.text.includes('不得凭空生成来源'))
})

libraryTest('Host：material_read 支持按锚点读取并拒绝不存在的段落', async () => {
  const { call } = await harness(corpusRoot)
  const read = await call('material_read', { source_id: 'S003', paragraph_ids: ['P0002'] })
  assert.equal(read.data.paragraphs.length, 1)
  assert.equal(read.data.paragraphs[0].paragraph_id, 'P0002')
  await assert.rejects(() => call('material_read', { source_id: 'S003', paragraph_ids: ['P9999'] }), /不存在段落/)
  await assert.rejects(() => call('material_read', { source_id: 'S404' }), /素材不存在/)
})

libraryTest('端到端：三类方法各自的推荐稳定可复现', async () => {
  const { call } = await harness(corpusRoot)
  const cases = [
    { request: '总结工作模式，写清机制组成与实施载体', document_type: '工作模式总结', source_ids: ['S001'], expected: 'pattern-case' },
    { request: '围绕瓶颈问题写改革举措与成效，问题与举措要对应', document_type: '问题导向改革经验', source_ids: ['S002'], expected: 'problem-driven' },
    { request: '写一个典型案例的经验材料，提炼可复制启示', document_type: '经验案例总结', source_ids: ['S003'], expected: 'experience-summary' },
  ]
  for (const item of cases) {
    const { data } = await call('writing_method_recommend', {
      request: item.request,
      document_type: item.document_type,
      source_ids: item.source_ids,
    })
    assert.equal(data.candidates[0].method_id, item.expected)
  }
})

libraryTest('端到端：从建任务到导出清洁稿的完整闭环', async () => {
  const root = await tempCorpus()
  try {
    const { call } = await harness(root)

    // 1) 建任务
    const created = await call('writing_task', { action: 'create', user_request: '写一篇大中小学思政课一体化改革经验材料' })
    const taskId = created.data.task.task_id
    assert.equal(created.data.task.status, 'CREATED')

    // 2) 选素材
    const sourced = await call('writing_task', { action: 'select_sources', task_id: taskId, source_ids: ['S002'] })
    assert.equal(sourced.data.task.status, 'SOURCES_SELECTED')

    // 3) 选方法
    const method = await call('writing_task', {
      action: 'select_method',
      task_id: taskId,
      method_id: 'problem-driven',
      reason: ['问题—举措—成效结构匹配'],
    })
    assert.equal(method.data.task.status, 'METHOD_SELECTED')

    // 4) 提纲未确认时禁止起草
    await assert.rejects(
      () => call('draft_save', { task_id: taskId, text_md: '正文' }),
      /approve_outline/,
    )

    // 5) 提纲 → 确认
    const outline = await call('writing_task', {
      action: 'save_outline',
      task_id: taskId,
      outline_md: '## 一、主要问题\n## 二、针对性举措\n## 三、主要成果',
    })
    assert.equal(outline.data.task.status, 'OUTLINE_PENDING')
    const approved = await call('writing_task', { action: 'approve_outline', task_id: taskId })
    assert.equal(approved.data.task.status, 'OUTLINE_APPROVED')

    // 6) 取一段真实素材作为可核实主张
    const read = await call('material_read', { source_id: 'S002', paragraph_ids: ['P0003'] })
    const evidenceParagraph = read.data.paragraphs[0].text
    const firstSentence = evidenceParagraph.split('。')[0]
    const fabricated = '2031年，学校建成大中小学思政课一体化国家级示范区。'
    const draftText = `## 一、主要问题\n\n${firstSentence}。\n\n${fabricated}`

    const saved = await call('draft_save', {
      task_id: taskId,
      text_md: draftText,
      claims_json: JSON.stringify([{
        claim_id: 'C001',
        text_span: `${firstSentence}。`,
        source_refs: [{ source_id: 'S002', paragraph_ids: ['P0003'] }],
      }]),
    })
    assert.equal(saved.data.status, 'DRAFT_PENDING')
    assert.equal(saved.data.version, 1)

    // 7) 审计：编造的 2031 必须被拦住
    const audit = await call('draft_validate', { task_id: taskId, text_md: draftText })
    assert.ok(audit.data.summary.blocking_issues >= 1)
    assert.ok(!audit.data.safe_clean_draft.includes('2031年'), '清洁稿不得保留未核实主张')
    assert.ok(audit.data.draft_with_markers.includes('【待核实'), '标记稿应插入待核实标记')

    // 8) 带问题送审 → approve 被拒绝 → force 才通过
    const reviewed = await call('writing_task', {
      action: 'review',
      task_id: taskId,
      issues_json: JSON.stringify(audit.data.review_issues),
    })
    assert.equal(reviewed.data.task.status, 'REVIEW_REQUIRED')
    await assert.rejects(
      () => call('writing_task', { action: 'approve', task_id: taskId, approved_by: '张三' }),
      /阻断问题/,
    )

    // 9) 修订后重新送审：只保留可核实内容
    const revisedDraft = `## 一、主要问题\n\n${firstSentence}。`
    const resaved = await call('draft_save', { task_id: taskId, text_md: revisedDraft })
    assert.equal(resaved.data.version, 2)
    await call('writing_task', { action: 'review', task_id: taskId, issues_json: '[]' })
    const finalApprove = await call('writing_task', { action: 'approve', task_id: taskId, approved_by: '宣传部 张三' })
    assert.equal(finalApprove.data.task.status, 'APPROVED')

    // 10) 导出清洁稿 → EXPORTED
    const exported = await call('draft_export', { task_id: taskId, stage: 'clean', title: '思政课一体化改革经验' })
    assert.ok(exported.data.filename.endsWith('.md'))
    const content = await readFile(exported.data.path, 'utf8')
    assert.ok(content.includes('思政课一体化改革经验'))
    assert.ok(!content.includes('2031年'))
    assert.ok(content.includes('宣传部 张三'))

    const final = await call('writing_task', { action: 'get', task_id: taskId })
    assert.equal(final.data.task.status, 'EXPORTED')

    const exports = await readdir(join(root, 'runtime', 'exports', taskId))
    assert.ok(exports.length >= 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('端到端：未批准任务不能导出清洁稿', async () => {
  const root = await tempCorpus()
  try {
    const { call } = await harness(root)
    const created = await call('writing_task', { action: 'create', user_request: '测试', source_ids: ['S003'] })
    const taskId = created.data.task.task_id
    await call('writing_task', { action: 'select_method', task_id: taskId, method_id: 'experience-summary' })
    await call('writing_task', { action: 'save_outline', task_id: taskId, outline_md: '提纲' })
    await call('writing_task', { action: 'approve_outline', task_id: taskId })
    await call('draft_save', { task_id: taskId, text_md: '正文' })
    await assert.rejects(
      () => call('draft_export', { task_id: taskId, stage: 'clean' }),
      /APPROVED/,
    )
    // 审查稿随时可导出
    const review = await call('draft_export', { task_id: taskId, stage: 'review' })
    assert.ok(review.data.filename.includes('review'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('端到端：审计报告始终可见，即使任务还不可送审', async () => {
  const root = await tempCorpus()
  try {
    const { call } = await harness(root)
    const created = await call('writing_task', { action: 'create', user_request: '测试', source_ids: ['S003'] })
    const taskId = created.data.task.task_id
    await call('writing_task', { action: 'select_method', task_id: taskId, method_id: 'experience-summary' })
    await call('writing_task', { action: 'save_outline', task_id: taskId, outline_md: '提纲' })
    await call('writing_task', { action: 'approve_outline', task_id: taskId })

    // 此时还没有草稿，'review' 状态转移不合法；审计结果仍必须返回
    const audit = await call('draft_validate', { task_id: taskId, text_md: '2029年，学校获评全国示范校。' })
    assert.ok(audit.text.includes('未记入任务'))
    assert.ok(audit.data.review_issues.some(issue => issue.kind === 'task_not_recorded'))
    assert.ok(audit.data.summary.blocking_issues >= 1)

    const task = await call('writing_task', { action: 'get', task_id: taskId })
    assert.equal(task.data.task.status, 'OUTLINE_APPROVED', '状态不应被非法转移改变')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('工作台：快照包含素材、方法与下一步建议', async () => {  const root = await tempCorpus()
  try {
    const { call } = await harness(root)
    const overview = await call('writing_workbench')
    assert.equal(overview.data.kind, 'writing-workbench')
    assert.equal(overview.data.materials.length, 3)
    assert.ok(overview.data.methods.length >= 3)
    assert.equal(overview.data.task, null)
    assert.ok(overview.data.guidance.length > 0)
    assert.ok(overview.text.includes('宣传素材库'))

    const created = await call('writing_task', { action: 'create', user_request: '写模式总结', source_ids: ['S001'] })
    const taskId = created.data.task.task_id
    const focused = await call('writing_workbench', { task_id: taskId })
    assert.equal(focused.data.task.id, taskId)
    assert.equal(focused.data.task.status, 'SOURCES_SELECTED')
    assert.ok(focused.data.guidance.some(item => item.includes('writing_method_recommend')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Host：导出渲染把工作台 JSON 嵌进文本供客户端解析', async () => {
  const { byName } = await harness(corpusRoot)
  const render = byName.get('writing_workbench').output.render
  const rendered = render({}, { text: '摘要', dataJSON: '{"kind":"writing-workbench"}' })
  assert.ok(rendered[0].text.includes('<writing_workbench>'))
  assert.ok(rendered[0].text.includes('{"kind":"writing-workbench"}'))
  assert.ok(rendered[0].text.includes('</writing_workbench>'))
})
