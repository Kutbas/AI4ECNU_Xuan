/**
 * 路径解析与边界校验。
 *
 * 安全边界（对应技术方案 §7.2 / §8.3）：
 * - 只读：必须落在 corpusRoot 内，且解析符号链接后的真实路径也不得逃逸。
 * - 写入：只允许落在 <corpusRoot>/runtime/ 内。
 * - 导入源文件额外允许落在会话工作目录、用户主目录（含对话框附件目录）内。
 */

import { realpath } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const CORPUS_MARKER = join('catalog', 'materials.json')

/** 全校版默认库位置：用户文档下的可见目录，卸载插件也不会误删。 */
export const DEFAULT_LIBRARY_SEGMENTS = ['Documents', 'EduWork', '宣传写作素材库']

/**
 * 默认素材库根目录（不校验是否存在：由 ensureLibrary 负责创建）。
 * Windows 上「文档」可能被 OneDrive 重定向，这里只按 USERPROFILE\Documents 取，
 * 取不到就让运维用 libraryHome 覆盖，不猜多个候选目录。
 * @returns {string}
 */
export function defaultLibraryHome() {
  return join(homedir(), ...DEFAULT_LIBRARY_SEGMENTS)
}

/** 用户主目录与 DSH 数据目录：对话框附件落在 <DSH_HOME>/attachments 下。 */
function userRoots() {
  const home = homedir()
  const dshHome = process.env.DSH_HOME?.trim() || join(home, '.dsh')
  return [home, dshHome]
}

/** 判断 child 是否在 parent 之内（含相等）。 */
export function isInside(parent, child) {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 相对化显示，便于工具输出可读。 */
export function displayPath(root, target) {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' ? '.' : rel.split(sep).join('/')
}

/**
 * 解析符号链接后的真实路径；不存在时返回 null。
 * @param {string} target
 * @returns {Promise<string|null>}
 */
export async function safeRealpath(target) {
  try {
    return await realpath(target)
  } catch {
    return null
  }
}

/** corpusRoot 是否有效。 */
export function looksLikeCorpus(root) {
  return Boolean(root) && existsSync(join(root, 'catalog', 'materials.json'))
}

/**
 * 解析素材库根目录。顺序：环境变量 ECNU_WRITING_CORPUS → 显式配置 corpusRoot
 * → 显式配置 libraryHome → 工作目录及上溯 → 一级子目录 → 默认用户目录。
 *
 * 环境变量排在最前：随包分发的 `cordis.patch.yml` 不再带作者路径，
 * 但只要有人设了环境变量（或显式配置），就必须覆盖默认位置。
 * 两条显式路径都会校验，找不到就抛错，绝不猜测一个「看起来像」的目录；
 * 只有「什么都没配」时才落到默认用户目录（首次使用时由 ensureLibrary 建库）。
 * @param {{corpusRoot?: string, libraryHome?: string}} config
 * @param {string} cwd
 * @returns {string}
 */
export function resolveCorpusRoot(config = {}, cwd = process.cwd()) {
  const override = process.env.ECNU_WRITING_CORPUS?.trim()
  if (override) {
    const abs = isAbsolute(override) ? override : resolve(cwd, override)
    if (!looksLikeCorpus(abs)) {
      throw new Error(
        `环境变量 ECNU_WRITING_CORPUS 指向的不是有效素材库（缺少 catalog/materials.json）：${abs}`,
      )
    }
    return abs
  }

  const candidates = []
  const explicit = config.corpusRoot?.trim()
  if (explicit) {
    const abs = isAbsolute(explicit) ? explicit : resolve(cwd, explicit)
    candidates.push(abs)
    if (looksLikeCorpus(abs)) return abs
    // 目录存在但还没建库：允许（首次调用会初始化），但路径本身不存在就报错，
    // 避免把写错的路径当成新库、把素材写进一个莫名其妙的目录。
    if (existsSync(abs)) return abs
    throw new Error(
      `配置的 corpusRoot 不是有效素材库（缺少 catalog/materials.json，且目录不存在）：${abs}`,
    )
  }

  const libraryHome = config.libraryHome?.trim()
  if (libraryHome) {
    const abs = isAbsolute(libraryHome) ? libraryHome : resolve(cwd, libraryHome)
    if (looksLikeCorpus(abs)) return abs
    // 显式指定了库位置但还没建库：允许，交给 ensureLibrary 初始化，不再回退别处。
    return abs
  }

  candidates.push(resolve(cwd))
  let dir = resolve(cwd)
  for (let i = 0; i < 6; i += 1) {
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
    candidates.push(dir)
  }
  for (const base of [...candidates]) {
    // 本项目目录结构：素材库位于工作目录的一级子目录（如 Code/ecnu-writing-harness-starter）
    candidates.push(join(base, 'Code', 'ecnu-writing-harness-starter'))
    candidates.push(join(base, 'ecnu-writing-harness-starter'))
  }
  for (const candidate of candidates) {
    if (looksLikeCorpus(candidate)) return candidate
  }

  // 什么都没配、也没有现成素材库：落到默认用户目录，首次调用时自动建库。
  return defaultLibraryHome()
}

/**
 * 允许作为「导入源」读取的根目录。
 * 比只读素材严格一档：只放行素材库、会话工作区、用户主目录（含对话框附件缓存）。
 * @param {{root: string, cwd?: string}} input
 * @returns {string[]}
 */
export function importAllowedRoots(input) {
  const roots = [input.root]
  if (input.cwd) roots.push(input.cwd)
  roots.push(...userRoots())
  return roots.filter(Boolean)
}

/**
 * 解析导入源文件：必须是允许的根目录之内的真实路径。
 * @param {string} root 素材库根
 * @param {string} target 用户/模型给出的路径
 * @param {{cwd?: string, extraRoots?: string[]}} [options]
 * @returns {Promise<string>} 真实路径
 */
export async function resolveImportSource(root, target, options = {}) {
  const extraRoots = [
    ...importAllowedRoots({ root, cwd: options.cwd }),
    ...(Array.isArray(options.extraRoots) ? options.extraRoots : []),
  ]
  return resolveReadablePath(root, target, { extraRoots })
}

/**
 * 校验只读路径。允许的根：corpusRoot（及其上级工作目录内的 corpus/ 之外文件不放开）。
 * @param {string} root corpusRoot
 * @param {string} target 待读路径（绝对或相对 root）
 * @param {{extraRoots?: string[]}} options
 * @returns {Promise<string>} 真实路径
 */
export async function resolveReadablePath(root, target, options = {}) {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target)
  const real = await safeRealpath(resolved)
  if (real === null) throw new Error(`文件不存在：${resolved}`)
  const allowedRoots = [root, ...(options.extraRoots ?? [])].filter(Boolean)
  for (const allowed of allowedRoots) {
    const realAllowed = (await safeRealpath(allowed)) ?? resolve(allowed)
    if (isInside(realAllowed, real)) return real
  }
  throw new Error(`拒绝读取素材库与工作区之外的路径：${resolved}`)
}

/**
 * 校验写入路径：必须位于 <root>/runtime/ 内。
 * @param {string} root corpusRoot
 * @param {string} target
 * @returns {string} 规范化后的绝对路径（目标可以不预先存在）
 */
export function resolveWritablePath(root, target) {
  const runtime = resolve(root, 'runtime')
  const resolved = isAbsolute(target) ? resolve(target) : resolve(runtime, target)
  if (!isInside(runtime, resolved)) {
    throw new Error(`只允许写入 ${runtime} 下的文件，拒绝：${resolved}`)
  }
  return resolved
}
