import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile, cp } from 'node:fs/promises'
import { join } from 'node:path'
import { importInbox } from '../packages/writing-assistant/lib/core/import.js'
import { ensureLibrary } from '../packages/writing-assistant/lib/core/bootstrap.js'
import { libraryTest, repoRoot } from './helpers.mjs'

const TMP_ROOT = join(repoRoot, 'tests', '.tmp')

async function freshLibrary() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'inbox-'))
  await ensureLibrary(root)
  return root
}

libraryTest('导入箱：Word/文本批量入库，重复与不支持的文件分开报告', async () => {
  const root = await freshLibrary()
  try {
    await cp(join(repoRoot, 'corpus', 'originals', 'S001.docx'), join(root, 'inbox', '工作模式总结.docx'))
    await writeFile(join(root, 'inbox', '要点.md'), '# 要点\n\n第一段。\n\n第二段。\n', 'utf8')
    await writeFile(join(root, 'inbox', '说明.pdf'), '%PDF-1.4', 'utf8')
    await writeFile(join(root, 'inbox', '~$临时.docx'), 'lock', 'utf8')

    const report = await importInbox({ root })
    assert.equal(report.scanned, 4)
    assert.equal(report.imported.length, 2)
    assert.equal(report.skipped.length, 2)
    assert.equal(report.failed.length, 0)
    assert.ok(report.skipped.some(item => item.file === '说明.pdf'))
    assert.ok(report.skipped.some(item => item.file === '~$临时.docx'))

    const titles = report.imported.map(item => item.file).sort()
    assert.deepEqual(titles, ['工作模式总结.docx', '要点.md'])

    // 再跑一次：全部识别为已存在，不产生新素材
    const again = await importInbox({ root })
    assert.equal(again.imported.length, 0)
    assert.equal(again.duplicate.length, 2)

    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.equal(materials.length, 2)
    assert.ok(materials.every(material => material.origin === 'inbox'))

    // 源文件仍在原处：插件只读，不移动也不删除
    const { readdir } = await import('node:fs/promises')
    const still = await readdir(join(root, 'inbox'))
    assert.equal(still.length, 4)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入箱：单个文件解析失败不影响其它文件', async () => {
  const root = await freshLibrary()
  try {
    // 伪装成 docx 的普通文本：扩展名说 docx，内容不是 ZIP → 解析失败，但不该中断整批
    await writeFile(join(root, 'inbox', '坏文件.docx'), '这不是一个 zip', 'utf8')
    await writeFile(join(root, 'inbox', '正常.md'), '正常内容一段。\n', 'utf8')

    const report = await importInbox({ root })
    assert.equal(report.imported.length, 1)
    assert.equal(report.failed.length, 1)
    assert.equal(report.failed[0].file, '坏文件.docx')
    assert.ok(report.failed[0].reason.length > 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('导入箱：目录不可用时给出可操作的错误', async () => {
  const root = await freshLibrary()
  try {
    // 默认导入箱会被 ensureLibrary 自动重建；显式指定的目录不存在时必须报错，不能静默空转
    await assert.rejects(
      () => importInbox({ root, dir: join(root, 'not-there') }),
      /导入箱目录不可用|导入箱目录不存在/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
