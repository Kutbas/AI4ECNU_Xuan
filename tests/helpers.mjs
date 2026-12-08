import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
/** 开发期的素材库就是仓库根目录：catalog/ 与 corpus/ 是使用者自己的材料，不入库。 */
export const corpusRoot = repoRoot
export const packageRoot = join(repoRoot, 'packages', 'writing-assistant')

/** 本机有没有可用素材库。克隆下来默认没有，由使用者自己导入材料后才有。 */
export const hasLibrary = existsSync(join(corpusRoot, 'catalog', 'materials.json'))

/** 写进测试报告的跳过理由：宁可显示「跳过」，也不让缺少语料的用例假装通过。 */
export const LIBRARY_SKIP = '需要本地素材库：catalog/ 与 corpus/ 是使用者自己的材料，不随仓库分发'

/**
 * 依赖素材的用例。
 * 有库时就是 node:test 的 `test` 本身；没有库时整条标记为 skip 并写明原因。
 * 支持 `test(name, fn)` 与 `test(name, options, fn)` 两种写法。
 */
export function libraryTest(name, optionsOrFn, maybeFn) {
  if (typeof optionsOrFn === 'function') {
    return hasLibrary ? test(name, optionsOrFn) : test(name, { skip: LIBRARY_SKIP }, optionsOrFn)
  }
  const options = { ...(optionsOrFn ?? {}) }
  if (!hasLibrary) options.skip = options.skip || LIBRARY_SKIP
  return test(name, options, maybeFn)
}

/** 记录已注册工具的最小 Cordis 上下文替身。 */
export function fakeContext() {
  const tools = []
  const ctx = {
    tools: {
      register(definition) {
        tools.push(definition)
        return () => {}
      },
    },
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
  }
  return { ctx, tools }
}
