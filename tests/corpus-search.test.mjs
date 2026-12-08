import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCorpus, parseNormalizedMarkdown, filterMaterials } from '../packages/writing-assistant/lib/core/corpus.js'
import { buildIndex, searchIndex, probeEvidence } from '../packages/writing-assistant/lib/core/search.js'
import { libraryTest, corpusRoot } from './helpers.mjs'

test('parseNormalizedMarkdown：保留锚点、段落顺序与标题层级', () => {
  const markdown = [
    '---',
    'source_id: S999',
    '---',
    '',
    '> 说明行不属于正文',
    '',
    '<!-- S999:P0000 -->',
    '# 标题',
    '',
    '<!-- S999:P0001 -->',
    '正文第一段。',
    '',
  ].join('\n')
  const paragraphs = parseNormalizedMarkdown(markdown, 'S999')
  assert.equal(paragraphs.length, 2)
  assert.equal(paragraphs[0].paragraph_id, 'P0000')
  assert.equal(paragraphs[0].text, '标题')
  assert.equal(paragraphs[0].heading, true)
  assert.equal(paragraphs[0].level, 1)
  assert.equal(paragraphs[1].text, '正文第一段。')
  assert.equal(paragraphs[1].heading, false)
})

test('parseNormalizedMarkdown：无锚点时整体降级为单段', () => {
  const paragraphs = parseNormalizedMarkdown('# 无锚点\n\n正文', 'S999')
  assert.equal(paragraphs.length, 1)
  assert.equal(paragraphs[0].paragraph_id, 'P0000')
})

libraryTest('loadCorpus：三篇素材、段落数与目录一致', async () => {
  const corpus = await loadCorpus(corpusRoot)
  assert.equal(corpus.stats.materials, 3)

  const counts = Object.fromEntries(
    [...corpus.sources.entries()].map(([id, entry]) => [id, entry.paragraphs.length]),
  )
  assert.equal(counts.S001, 35)
  assert.equal(counts.S002, 23)
  assert.equal(counts.S003, 18)

  // 标题层级来自 Markdown，至少每篇有一个标题段
  for (const [, entry] of corpus.sources) {
    assert.ok(entry.paragraphs.some(paragraph => paragraph.heading), '每篇应至少识别到一个标题段')
  }
})

libraryTest('loadCorpus：素材元数据关键字段齐全', async () => {
  const corpus = await loadCorpus(corpusRoot)
  for (const material of corpus.materials) {
    assert.match(material.source_id, /^S\d{3}$/)
    assert.ok(material.raw_path.endsWith('.docx'))
    assert.equal(material.approval_status, 'example_only')
    assert.equal(material.access_level, 'internal')
  }
})

libraryTest('filterMaterials：分类/主题/状态过滤', async () => {
  const corpus = await loadCorpus(corpusRoot)
  assert.equal(filterMaterials(corpus.materials, { category: '工作模式总结' }).length, 1)
  assert.equal(filterMaterials(corpus.materials, { topic: '红色文化' }).length >= 1, true)
  assert.equal(filterMaterials(corpus.materials, { approval_status: 'approved' }).length, 0)
  assert.equal(filterMaterials(corpus.materials, { query: '馆校' }).length, 1)
})

libraryTest('buildIndex：索引段落数与语料一致', async () => {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  const totalParagraphs = [...corpus.sources.values()].reduce((sum, entry) => sum + entry.paragraphs.length, 0)
  assert.equal(index.documentCount, totalParagraphs)
  assert.ok(index.postings.size > 100)
})

libraryTest('检索验收：从库里取样，检索首位命中对应素材', async () => {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  const entries = [...corpus.sources.entries()].slice(0, 3)
  assert.ok(entries.length > 0, '库里至少应有一篇素材')
  for (const [sourceId, entry] of entries) {
    // 取该素材最长的一段，截开头 10 个字当查询词：最接近「用户会怎么搜」
    const paragraph = [...entry.paragraphs].sort((a, b) => b.text.length - a.text.length)[0]
    const phrase = paragraph.text.replace(/\s+/g, '').slice(0, 10)
    const { results } = searchIndex(index, phrase, { limit: 5 })
    assert.ok(results.length > 0, `${phrase} 应有命中`)
    assert.equal(results[0].source_id, sourceId, `${phrase} 首位应命中 ${sourceId}`)
    assert.match(results[0].paragraph_id, /^P\d{4}$/)
  }
})

libraryTest('检索：source_ids 限定范围生效', async () => {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  const [sourceId, entry] = [...corpus.sources.entries()][0]
  const phrase = entry.paragraphs[0].text.replace(/\s+/g, '').slice(0, 8)
  const { results } = searchIndex(index, phrase, { sourceIds: [sourceId], limit: 10 })
  assert.ok(results.length > 0)
  assert.ok(results.every(hit => hit.source_id === sourceId))
})

libraryTest('检索：空查询与无命中都返回空结果而不抛错', async () => {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  assert.equal(searchIndex(index, '   ').results.length, 0)
  const miss = searchIndex(index, '量子纠缠拓扑绝缘体')
  assert.equal(miss.results.length, 0)
})

libraryTest('probeEvidence：证据探针能在素材中找到锚点', async () => {
  const corpus = await loadCorpus(corpusRoot)
  const index = buildIndex(corpus)
  const hits = probeEvidence(index, ['机制', '成效'], { sourceIds: ['S001'] })
  assert.ok(hits.length >= 1)
  assert.match(hits[0].top.paragraph_id, /^P\d{4}$/)
})
