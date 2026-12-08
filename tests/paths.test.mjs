import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveCorpusRoot, defaultLibraryHome } from '../packages/writing-assistant/lib/core/paths.js'

/**
 * 分发相关的优先级回归。
 *
 * 背景：随包分发的 cordis.patch.yml 里带着作者的默认 corpusRoot，
 * 所以装上插件的人必须能用一个环境变量把它覆盖掉；否则永远指向作者的目录。
 * 这两条凡是改动都可能导致"同事装完打不开素材库"，因此单独锁住。
 */

/** 造一个最小的合法素材库：只需要 catalog/materials.json 存在。 */
async function makeCorpus(root) {
  await mkdir(join(root, 'catalog'), { recursive: true })
  await writeFile(join(root, 'catalog', 'materials.json'), '[]\n', 'utf8')
  return root
}

test('素材库解析：环境变量优先于配置里的默认路径', async () => {
  const base = await mkdtemp(join(tmpdir(), 'corpus-priority-'))
  try {
    const fromEnv = await makeCorpus(join(base, 'env-corpus'))
    const fromConfig = await makeCorpus(join(base, 'config-corpus'))

    const previous = process.env.ECNU_WRITING_CORPUS
    process.env.ECNU_WRITING_CORPUS = fromEnv
    try {
      assert.equal(resolveCorpusRoot({ corpusRoot: fromConfig }), fromEnv)
    } finally {
      if (previous === undefined) delete process.env.ECNU_WRITING_CORPUS
      else process.env.ECNU_WRITING_CORPUS = previous
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('素材库解析：环境变量没设时回落到配置', async () => {
  const base = await mkdtemp(join(tmpdir(), 'corpus-config-'))
  try {
    const fromConfig = await makeCorpus(join(base, 'config-corpus'))

    const previous = process.env.ECNU_WRITING_CORPUS
    delete process.env.ECNU_WRITING_CORPUS
    try {
      assert.equal(resolveCorpusRoot({ corpusRoot: fromConfig }), fromConfig)
    } finally {
      if (previous !== undefined) process.env.ECNU_WRITING_CORPUS = previous
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('素材库解析：环境变量指向无效目录时报错而不是静默降级', async () => {
  const base = await mkdtemp(join(tmpdir(), 'corpus-bad-'))
  try {
    const empty = join(base, 'not-a-corpus')
    await mkdir(empty, { recursive: true })

    const previous = process.env.ECNU_WRITING_CORPUS
    process.env.ECNU_WRITING_CORPUS = empty
    try {
      assert.throws(
        () => resolveCorpusRoot({ corpusRoot: join(base, 'whatever') }),
        /ECNU_WRITING_CORPUS/,
      )
    } finally {
      if (previous === undefined) delete process.env.ECNU_WRITING_CORPUS
      else process.env.ECNU_WRITING_CORPUS = previous
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('素材库解析：什么都没配时落到默认用户目录（全校版首启建库）', async () => {
  const base = await mkdtemp(join(tmpdir(), 'corpus-none-'))
  try {
    const previous = process.env.ECNU_WRITING_CORPUS
    delete process.env.ECNU_WRITING_CORPUS
    try {
      assert.equal(resolveCorpusRoot({}, base), defaultLibraryHome())
      assert.ok(defaultLibraryHome().includes('宣传写作素材库'))
    } finally {
      if (previous !== undefined) process.env.ECNU_WRITING_CORPUS = previous
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('素材库解析：libraryHome 显式指定时优先于默认目录，且允许尚未建库', async () => {
  const base = await mkdtemp(join(tmpdir(), 'corpus-home-'))
  try {
    const previous = process.env.ECNU_WRITING_CORPUS
    delete process.env.ECNU_WRITING_CORPUS
    try {
      const target = join(base, '我的素材库')
      assert.equal(resolveCorpusRoot({ libraryHome: target }), target)
    } finally {
      if (previous !== undefined) process.env.ECNU_WRITING_CORPUS = previous
    }
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
