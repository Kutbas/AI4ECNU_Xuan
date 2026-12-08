import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { importText } from '../packages/writing-assistant/lib/core/import.js'
import { loadCorpus } from '../packages/writing-assistant/lib/core/corpus.js'
import { buildIndex, searchIndex } from '../packages/writing-assistant/lib/core/search.js'
import { apply } from '../packages/writing-assistant/lib/index.js'
import { repoRoot, fakeContext } from './helpers.mjs'

const TMP_ROOT = join(repoRoot, 'tests', '.tmp')

async function freshLibrary() {
  await mkdir(TMP_ROOT, { recursive: true })
  return mkdtemp(join(TMP_ROOT, 'paste-'))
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

test('粘贴：正文存成素材后能检索、能按锚点读回', async () => {
  const root = await freshLibrary()
  try {
    const report = await importText({
      root,
      text: '# 校园开放日\n\n2026年5月18日举办校园开放日，接待来访家长1200余人。\n\n现场设置18个专业咨询台。',
      metadata: { title: '校园开放日纪实', category: '活动纪实', topics: ['招生'] },
    })
    assert.equal(report.status, 'imported')
    assert.equal(report.source_id, 'S001')
    assert.equal(report.material.origin, 'paste')
    assert.equal(report.material.approval_status, 'user_provided')
    assert.equal(report.material.raw_path, null)
    assert.equal(report.report.paragraphs, 3)

    const corpus = await loadCorpus(root)
    assert.equal(corpus.stats.materials, 1)
    const entry = corpus.sources.get('S001')
    assert.equal(entry.paragraphs.length, 3)
    assert.ok(entry.paragraphs.every(paragraph => /^P\d{4}$/.test(paragraph.paragraph_id)))

    const hit = searchIndex(buildIndex(corpus), '开放日', { limit: 3 })
    assert.ok(hit.results.length > 0)
    assert.equal(hit.results[0].source_id, 'S001')
    assert.ok(hit.results[0].origin.startsWith('S001:P'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('粘贴：同内容重复保存被识别为 duplicate', async () => {
  const root = await freshLibrary()
  try {
    const first = await importText({ root, text: '第一段。\n\n第二段。', metadata: { title: 'A' } })
    const second = await importText({ root, text: '  第一段。\n\n第二段。  ', metadata: { title: 'B' } })
    assert.equal(first.status, 'imported')
    assert.equal(second.status, 'duplicate')
    assert.equal(second.source_id, first.source_id)
    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.equal(materials.length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('粘贴：空正文明确拒绝', async () => {
  const root = await freshLibrary()
  try {
    await assert.rejects(() => importText({ root, text: '   \n  ' }), /正文为空/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('工具 material_add_text：空库也能写进去，随后 material_search 命中', async () => {
  const root = await freshLibrary()
  try {
    const call = harness(root)
    const empty = await call('material_list')
    assert.equal(empty.data.empty, true)
    assert.ok(empty.text.includes('素材库还是空的'))

    const added = await call('material_add_text', {
      title: '主题教育推进会',
      text: '2026年3月12日召开主题教育推进会，覆盖党员320人。',
      category: '工作推进',
    })
    assert.equal(added.data.source_id, 'S001')
    assert.ok(added.text.includes('user_provided'))

    const searched = await call('material_search', { query: '主题教育推进会' })
    assert.ok(searched.data.results.length > 0)

    const listed = await call('material_list')
    assert.equal(listed.data.matched, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
