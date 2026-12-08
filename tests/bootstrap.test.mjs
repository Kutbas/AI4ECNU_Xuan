import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ensureLibrary, libraryPaths } from '../packages/writing-assistant/lib/core/bootstrap.js'
import { loadCorpus } from '../packages/writing-assistant/lib/core/corpus.js'
import { loadMethods } from '../packages/writing-assistant/lib/core/methods.js'
import { repoRoot } from './helpers.mjs'

const TMP_ROOT = join(repoRoot, 'tests', '.tmp')

async function freshDir() {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(TMP_ROOT, { recursive: true })
  return mkdtemp(join(TMP_ROOT, 'bootstrap-'))
}

test('建库：空目录首启后得到一个 0 篇材料、可用的素材库', async () => {
  const root = await freshDir()
  try {
    const result = await ensureLibrary(root)
    assert.equal(result.created, true)

    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.deepEqual(materials, [])

    const paths = libraryPaths(root)
    for (const dir of [paths.catalog, paths.corpus, paths.runtime, paths.inbox, paths.exports]) {
      assert.ok((await stat(dir)).isDirectory(), `${dir} 应被创建`)
    }

    const corpus = await loadCorpus(root)
    assert.equal(corpus.stats.materials, 0)
    assert.equal(corpus.stats.paragraphs, 0)

    // 方法库是方法论，不是材料：随库复制过去，且不引用任何素材编号
    const methods = await loadMethods(root)
    assert.equal(methods.length, 3)
    for (const method of methods) {
      assert.deepEqual(method.source_examples, [], `${method.method_id} 不应引用包内素材`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('建库：幂等，已有库不会被覆盖', async () => {
  const root = await freshDir()
  try {
    await ensureLibrary(root)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(root, 'catalog', 'materials.json'), '[{"source_id":"S009"}]\n', 'utf8')

    const second = await ensureLibrary(root)
    assert.equal(second.created, false)
    const materials = JSON.parse(await readFile(join(root, 'catalog', 'materials.json'), 'utf8'))
    assert.equal(materials.length, 1)
    assert.equal(materials[0].source_id, 'S009')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('建库：内置方法库不含任何素材引用（全校版不得带内部材料）', async () => {
  const raw = await readFile(join(repoRoot, 'packages', 'writing-assistant', 'lib', 'assets', 'methods.default.json'), 'utf8')
  const methods = JSON.parse(raw)
  for (const method of methods) {
    assert.deepEqual(method.source_examples, [])
  }
  assert.ok(!/S0\d\d/.test(raw), '默认方法库不应出现素材编号')
})
