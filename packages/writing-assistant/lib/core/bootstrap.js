/**
 * 素材库骨架初始化（全校版首启）。
 *
 * 随包分发的插件**不带任何素材**：每台机器第一次调用工具时，在这里把库目录建起来，
 * 只写目录结构、空的 `catalog/materials.json` 与内置方法库，不写任何示例材料。
 *
 * 幂等：已有 `catalog/materials.json` 就直接返回（不覆盖用户数据）。
 * 并发：同一进程内按 root 串行，避免两次导入同时建库时把 materials.json 写回空数组。
 */

import { existsSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
/** 内置方法库：只有写法论，不含任何材料。 */
export const DEFAULT_METHODS_PATH = join(here, '..', 'assets', 'methods.default.json')

/** @type {Map<string, Promise<{root: string, created: boolean}>>} */
const pending = new Map()

/**
 * 素材库标准目录结构。缺哪个建哪个，不改动已有文件。
 * @param {string} root
 */
export async function ensureLayout(root) {
  const dirs = [
    join(root, 'catalog'),
    join(root, 'corpus', 'originals'),
    join(root, 'corpus', 'normalized'),
    join(root, 'corpus', 'assets'),
    join(root, 'runtime', 'tasks'),
    join(root, 'runtime', 'exports'),
    join(root, 'inbox'),
  ]
  for (const dir of dirs) await mkdir(dir, { recursive: true })
}

/**
 * 建库（幂等）。
 * @param {string} root 素材库根目录
 * @returns {Promise<{root: string, created: boolean}>}
 */
export async function ensureLibrary(root) {
  const existing = pending.get(root)
  if (existing) return existing

  const task = (async () => {
    const materialsPath = join(root, 'catalog', 'materials.json')
    if (existsSync(materialsPath)) {
      await ensureLayout(root)
      return { root, created: false }
    }

    try {
      await ensureLayout(root)
      await writeFile(materialsPath, '[]\n', 'utf8')

      const methodsPath = join(root, 'catalog', 'methods.json')
      if (!existsSync(methodsPath)) await copyFile(DEFAULT_METHODS_PATH, methodsPath)
    } catch (error) {
      // 首启建库失败必须说清是"目录写不进去"，而不是抛一个裸 ENOENT/EPERM
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `无法初始化素材库（${root}）：${reason}。`
        + '请把插件配置里的 libraryHome 指到一个可写目录，或设置环境变量 ECNU_WRITING_CORPUS 指向已有素材库。',
      )
    }

    return { root, created: true }
  })()

  pending.set(root, task)
  try {
    return await task
  } finally {
    // 只用于合并「同时在建库」的并发调用；建完就摘掉，下次仍按磁盘状态重新判断。
    pending.delete(root)
  }
}

/**
 * 库内固定位置（给工具输出与工作台快照用，避免各处拼路径）。
 * @param {string} root
 */
export function libraryPaths(root) {
  return {
    root,
    catalog: join(root, 'catalog'),
    materials: join(root, 'catalog', 'materials.json'),
    methods: join(root, 'catalog', 'methods.json'),
    corpus: join(root, 'corpus'),
    runtime: join(root, 'runtime'),
    inbox: join(root, 'inbox'),
    exports: join(root, 'runtime', 'exports'),
  }
}
