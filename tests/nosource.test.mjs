import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../packages/writing-assistant/lib/index.js'
import { repoRoot, fakeContext } from './helpers.mjs'

const TMP_ROOT = join(repoRoot, 'tests', '.tmp')

async function freshLibrary() {
  await mkdir(TMP_ROOT, { recursive: true })
  return mkdtemp(join(TMP_ROOT, 'nosource-'))
}

function harness(root) {
  const { ctx, tools } = fakeContext()
  apply(ctx, { corpusRoot: root })
  const byName = new Map(tools.map(tool => [tool.name, tool]))
  return async (name, args = {}) => {
    const tool = byName.get(name)
    assert.ok(tool, `工具 ${name} 应已注册`)
    const value = await tool.execute(args)
    return { text: value.text, data: JSON.parse(value.dataJSON) }
  }
}

test('空库：工作台给出三条导入引导与库路径', async () => {
  const root = await freshLibrary()
  try {
    const call = harness(root)
    const bench = await call('writing_workbench')
    assert.equal(bench.data.corpus.materials, 0)
    assert.equal(bench.data.onboarding.isEmpty, true)
    assert.equal(bench.data.onboarding.library_root, root)
    assert.equal(bench.data.onboarding.inbox_dir, join(root, 'inbox'))
    assert.deepEqual(bench.data.onboarding.channels.map(channel => channel.id), ['chat', 'paste', 'inbox'])
    assert.ok(bench.text.includes('素材库为空'))
    assert.ok(bench.text.includes(join(root, 'inbox')))
    // 建库是首启调用触发的：此时目录与空目录文件应已存在
    assert.deepEqual(JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8')), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('空库：不选素材时必须说明原因，写明后可以走完整条流程', async () => {
  const root = await freshLibrary()
  try {
    const call = harness(root)
    const created = await call('writing_task', {
      action: 'create',
      user_request: '写一篇学院主题党日活动的宣传稿，800 字',
    })
    const taskId = created.data.task.task_id
    assert.equal(created.data.task.no_sources, true)

    await assert.rejects(
      () => call('writing_task', { action: 'select_sources', task_id: taskId }),
      /必须提供 note/,
    )

    const selected = await call('writing_task', {
      action: 'select_sources',
      task_id: taskId,
      note: '用户手上暂无成文材料，先出提纲，事实由用户逐条确认',
    })
    assert.equal(selected.data.task.status, 'SOURCES_SELECTED')
    assert.equal(selected.data.task.no_sources, true)

    await call('writing_task', { action: 'select_method', task_id: taskId, method_id: 'experience-summary' })
    await call('writing_task', {
      action: 'save_outline',
      task_id: taskId,
      outline_md: '# 提纲\n\n## 一、活动背景\n\n## 二、做法\n\n## 三、成效',
    })
    const approved = await call('writing_task', { action: 'approve_outline', task_id: taskId, approved_by: '测试编辑' })
    assert.equal(approved.data.task.status, 'OUTLINE_APPROVED')

    await call('draft_save', {
      task_id: taskId,
      text_md: '# 主题党日\n\n2026年3月5日，学院组织全体党员开展主题党日活动，参加党员共96人。',
    })

    const audit = await call('draft_validate', {
      task_id: taskId,
      text_md: '# 主题党日\n\n2026年3月5日，学院组织全体党员开展主题党日活动，参加党员共96人。',
    })
    assert.equal(audit.data.summary.supported, 0)
    assert.ok(audit.data.summary.unsupported > 0)
    assert.ok(audit.data.review_issues.some(issue => issue.kind === 'no_sources'))
    assert.ok(audit.data.statement.includes('未引用任何素材'))
    assert.ok(audit.text.includes('unsupported'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('附件路径策略：用户主目录内允许导入，系统目录仍拒绝', async () => {
  const root = await freshLibrary()
  try {
    const { resolveImportSource } = await import('../packages/writing-assistant/lib/core/paths.js')
    const home = homedir()
    // 主目录内（含 DSH 附件缓存）是导入源的合法范围
    const inside = await resolveImportSource(root, join(home, 'not-exists-yet.docx')).catch(error => error.message)
    assert.ok(!String(inside).includes('拒绝读取'), '主目录内的路径不应被边界拒绝')

    // 系统目录不在放行范围内
    await assert.rejects(() => resolveImportSource(root, 'C:\\Windows\\win.ini'), /拒绝读取/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
