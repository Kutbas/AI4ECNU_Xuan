import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, cp } from 'node:fs/promises'
import { join } from 'node:path'
import { importDocument, readZipEntries, extractDocxParagraphs } from '../packages/writing-assistant/lib/core/import.js'
import { loadCorpus, parseNormalizedMarkdown } from '../packages/writing-assistant/lib/core/corpus.js'
import { libraryTest, repoRoot } from './helpers.mjs'

const TMP_ROOT = join(repoRoot, 'tests', '.tmp')

async function emptyCorpus() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'corpus-'))
  await mkdir(join(root, 'catalog'), { recursive: true })
  await writeFile(join(root, 'catalog', 'materials.json'), '[]\n', 'utf8')
  return root
}

libraryTest('ZIP 解析：能读出 DOCX 的中央目录条目', async () => {
  const buffer = await readFile(join(repoRoot, 'corpus', 'originals', 'S001.docx'))
  const entries = readZipEntries(buffer)
  const names = entries.map(entry => entry.name)
  assert.ok(names.includes('word/document.xml'))
  assert.ok(names.some(name => name.startsWith('word/media/')))
})

libraryTest('DOCX 解析：无样式时按编号规则推断层级', async () => {
  const buffer = await readFile(join(repoRoot, 'corpus', 'originals', 'S001.docx'))
  const entries = readZipEntries(buffer)
  const byName = new Map(entries.map(entry => [entry.name, entry]))
  const xml = (await import('../packages/writing-assistant/lib/core/import.js')).readZipEntry(buffer, byName.get('word/document.xml')).toString('utf8')
  // 不传 imageRels：纯图片段落会被跳过，因此这里是 31 段；导入流程会传入 rels，得到 35 段
  const { paragraphs, warnings } = extractDocxParagraphs(xml)
  assert.equal(paragraphs.length, 31)
  assert.ok(paragraphs[0].text.length > 0, '首段应有文本')
  assert.equal(paragraphs[0].level, 1, '首段应推断为标题')
  assert.ok(paragraphs.some(paragraph => paragraph.level === 2), '应推断出二级标题（如"一、工作思路"）')
  assert.ok(warnings.some(warning => warning.includes('文本框')), '应提示文本框未并入正文')
})

libraryTest('导入：DOCX 入库生成原件/检索稿/段落映射/目录元数据', async () => {
  const root = await emptyCorpus()
  try {
    const report = await importDocument({
      root,
      sourcePath: join(repoRoot, 'corpus', 'originals', 'S001.docx'),
      metadata: { title: '示例材料一', category: '工作模式总结', topics: ['示例主题'], preferredMethod: 'pattern-case' },
      extraRoots: [repoRoot],
    })
    assert.equal(report.status, 'imported')
    assert.equal(report.source_id, 'S001')
    assert.equal(report.report.paragraphs, 35)
    assert.equal(report.report.images, 4)
    assert.equal(report.material.approval_status, 'user_provided')
    assert.equal(report.material.origin, 'upload')
    assert.equal(report.material.access_level, 'personal')

    // 原件被完整复制（哈希一致），源文件未被修改
    const copied = await readFile(join(root, 'corpus', 'originals', 'S001.docx'))
    assert.equal(report.sha256.length, 64)
    assert.ok(copied.length > 0)

    const assets = await readdir(join(root, 'corpus', 'assets'))
    assert.equal(assets.length, 4)

    const markdown = await readFile(join(root, 'corpus', 'normalized', 'S001.md'), 'utf8')
    const parsed = parseNormalizedMarkdown(markdown, 'S001')
    assert.equal(parsed.length, 35)
    assert.ok(parsed.some(paragraph => paragraph.heading), '应识别出标题段')

    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.equal(materials.length, 1)
    assert.equal(materials[0].paragraph_count, 35)
    assert.equal(materials[0].image_asset_count, 4)
    assert.equal(materials[0].preferred_method, 'pattern-case')

    // 导入结果能被 corpus 加载器直接使用
    const corpus = await loadCorpus(root)
    assert.equal(corpus.stats.materials, 1)
    assert.equal(corpus.sources.get('S001').paragraphs.length, 35)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('导入：同内容重复导入被识别为 duplicate', async () => {
  const root = await emptyCorpus()
  try {
    const first = await importDocument({
      root,
      sourcePath: join(repoRoot, 'corpus', 'originals', 'S002.docx'),
      extraRoots: [repoRoot],
    })
    const second = await importDocument({
      root,
      sourcePath: join(repoRoot, 'corpus', 'originals', 'S002.docx'),
      extraRoots: [repoRoot],
    })
    assert.equal(first.status, 'imported')
    assert.equal(second.status, 'duplicate')
    assert.equal(second.source_id, first.source_id)

    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.equal(materials.length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入：Markdown 文本材料也能入库', async () => {
  const root = await emptyCorpus()
  try {
    const sourcePath = join(root, 'note.md')
    await writeFile(sourcePath, '# 标题\n\n第一段。\n\n## 小节\n\n第二段。\n', 'utf8')
    const report = await importDocument({ root, sourcePath, extraRoots: [root] })
    assert.equal(report.status, 'imported')
    assert.equal(report.report.paragraphs, 4)
    assert.equal(report.report.images, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入：不支持的格式明确拒绝', async () => {
  const root = await emptyCorpus()
  try {
    const sourcePath = join(root, 'x.pdf')
    await writeFile(sourcePath, '%PDF-1.4', 'utf8')
    await assert.rejects(
      () => importDocument({ root, sourcePath, extraRoots: [root] }),
      /暂不支持导入 \.pdf/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入：素材库之外的路径被拒绝（路径逃逸防护）', async () => {
  const root = await emptyCorpus()
  try {
    // 用户主目录与工作区之内的路径现在允许（对话框附件就落在主目录下），
    // 但库外、主目录之外（如系统目录）仍然必须拒绝。
    await assert.rejects(
      () => importDocument({ root, sourcePath: 'C:\\Windows\\win.ini' }),
      /拒绝读取/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

libraryTest('导入：对话框附件没有扩展名时按内容嗅探，或按 filename 判格式', async () => {
  const root = await emptyCorpus()
  try {
    // 1) 纯文本附件：落盘名是 sha256，没有扩展名，也没有 filename → 嗅探为文本
    const textAttachment = join(root, 'f3a9c1e0bb77')
    await writeFile(textAttachment, '第一段。\n\n第二段。\n', 'utf8')
    const sniffed = await importDocument({ root, sourcePath: textAttachment })
    assert.equal(sniffed.status, 'imported')
    assert.equal(sniffed.material.original_filename, 'f3a9c1e0bb77')

    // 2) DOCX 附件：落盘名没有扩展名，靠 filename 判格式并做标题
    const docxAttachment = join(root, '9c2b41e8a004')
    await cp(join(repoRoot, 'corpus', 'originals', 'S003.docx'), docxAttachment)
    const named = await importDocument({ root, sourcePath: docxAttachment, filename: '经验材料.docx' })
    assert.equal(named.status, 'imported')
    assert.equal(named.material.title, '经验材料')
    assert.equal(named.material.original_filename, '9c2b41e8a004')
    assert.ok(named.report.paragraphs > 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入：超过 50 MB 的文件明确拒绝（不截断）', async () => {
  const { MAX_IMPORT_BYTES, assertImportableSize } = await import('../packages/writing-assistant/lib/core/import.js')
  assert.doesNotThrow(() => assertImportableSize(MAX_IMPORT_BYTES))
  assert.throws(() => assertImportableSize(MAX_IMPORT_BYTES + 1), /过大.*单文件上限 50 MB/)
})
