/**
 * 素材库加载：原始 DOCX 只读保存，Markdown 是检索视图（技术方案 §3）。
 *
 * 段落身份以 `<!-- S001:P0007 -->` 锚点为准；锚点由导入器写入并保持稳定。
 * Markdown 缺失时回退到 catalog/S00x.paragraphs.json，此时无法可靠区分标题层级，
 * 会在 warnings 中记录，不会伪造标题。
 */

import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { compactText, normalizeText } from './text.js'
import { isInside, looksLikeCorpus } from './paths.js'

const ANCHOR_RE = /<!--\s*([A-Za-z0-9_-]+):(P\d{3,6})\s*-->/g
const FRONTMATTER_RE = /^---\r?\n[\s\S]*?\r?\n---\r?\n/

/**
 * 把规范化 Markdown 切成带锚点的段落。
 * @param {string} markdown
 * @param {string} fallbackSourceId 锚点缺失时使用的 source_id
 * @returns {{paragraph_id: string, text: string, heading: boolean, level: number, images: string[]}[]}
 */
export function parseNormalizedMarkdown(markdown, fallbackSourceId) {
  const body = String(markdown ?? '').replace(FRONTMATTER_RE, '')
  const anchors = [...body.matchAll(ANCHOR_RE)]
  if (anchors.length === 0) {
    // 无锚点：整篇当作一个段落，明确记录为不可定位
    const text = body.trim()
    return text === ''
      ? []
      : [{ paragraph_id: 'P0000', text, heading: false, level: 0, images: [], source_id: fallbackSourceId }]
  }

  const paragraphs = []
  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i]
    const start = anchor.index + anchor[0].length
    const end = i + 1 < anchors.length ? anchors[i + 1].index : body.length
    const block = body.slice(start, end)
    const lines = block.split(/\r?\n/)
    const kept = []
    let heading = false
    let level = 0
    for (const rawLine of lines) {
      const line = rawLine.trimEnd()
      if (line.trim() === '') { kept.push(''); continue }
      if (line.startsWith('>')) continue // 顶部说明块，不属于正文
      const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line.trim())
      if (headingMatch) {
        if (!heading && kept.join('').trim() === '') {
          heading = true
          level = headingMatch[1].length
        }
        kept.push(headingMatch[2])
        continue
      }
      kept.push(line)
    }
    const text = kept.join('\n').replace(/^\n+|\n+$/g, '')
    const images = [...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1])
    paragraphs.push({
      paragraph_id: anchor[2],
      source_id: anchor[1],
      text,
      heading,
      level,
      images,
    })
  }
  return paragraphs
}

/**
 * 读取单个素材的段落（Markdown 优先，paragraphs.json 回退）。
 * @param {string} root
 * @param {Record<string, any>} material
 * @param {string[]} warnings
 */
async function loadMaterialParagraphs(root, material, warnings) {
  if (material.normalized_path) {
    const mdPath = resolve(root, material.normalized_path)
    if (existsSync(mdPath)) {
      const md = await readFile(mdPath, 'utf8')
      const paragraphs = parseNormalizedMarkdown(md, material.source_id)
      if (paragraphs.length > 0) {
        return { paragraphs, source: 'markdown' }
      }
      warnings.push(`${material.source_id}: Markdown 未解析出段落，回退段落映射文件`)
    } else {
      warnings.push(`${material.source_id}: 缺少 ${material.normalized_path}，回退段落映射文件`)
    }
  }

  if (material.paragraph_map_path) {
    const mapPath = resolve(root, material.paragraph_map_path)
    if (existsSync(mapPath)) {
      const raw = JSON.parse(await readFile(mapPath, 'utf8'))
      const paragraphs = raw.map(item => ({
        paragraph_id: item.paragraph_id,
        source_id: material.source_id,
        text: String(item.text ?? ''),
        heading: false,
        level: 0,
        images: [],
      }))
      warnings.push(`${material.source_id}: 使用 paragraph_map_path 回退，标题层级与图片映射不可用`)
      return { paragraphs, source: 'paragraph-map' }
    }
  }

  warnings.push(`${material.source_id}: 没有任何可读段落（Markdown 与段落映射均缺失）`)
  return { paragraphs: [], source: 'none' }
}

/** 读取 catalog/materials.json。 */
export async function loadMaterials(root) {
  const path = join(root, 'catalog', 'materials.json')
  const raw = await readFile(path, 'utf8')
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('catalog/materials.json 必须是数组')
  return parsed.map(item => ({
    ...item,
    source_id: String(item.source_id),
    title: String(item.title ?? ''),
    topics: Array.isArray(item.topics) ? item.topics.map(String) : [],
    approval_status: String(item.approval_status ?? 'example_only'),
    access_level: String(item.access_level ?? 'internal'),
    source_version: Number(item.source_version ?? 1),
  }))
}

/**
 * 加载整个素材库。
 * @param {string} root corpusRoot
 */
export async function loadCorpus(root) {
  const absoluteRoot = resolve(root)
  if (!looksLikeCorpus(absoluteRoot)) {
    throw new Error(`不是有效素材库（缺少 catalog/materials.json）：${absoluteRoot}`)
  }

  const warnings = []
  const materials = await loadMaterials(absoluteRoot)
  const sources = new Map()
  let paragraphCount = 0
  let imageCount = 0

  for (const material of materials) {
    const { paragraphs, source } = await loadMaterialParagraphs(absoluteRoot, material, warnings)
    paragraphCount += paragraphs.length
    imageCount += paragraphs.reduce((sum, p) => sum + p.images.length, 0)
    sources.set(material.source_id, { material, paragraphs, paragraphSource: source })
  }

  // 素材库完整性：原始 DOCX 必须存在且未被改动（只提示，不自动修复）
  for (const material of materials) {
    if (!material.raw_path) continue
    const rawPath = resolve(absoluteRoot, material.raw_path)
    if (!existsSync(rawPath)) {
      warnings.push(`${material.source_id}: 原始文件缺失 ${material.raw_path}（Markdown 仍可检索，但无法回看原件）`)
      continue
    }
    const info = await stat(rawPath)
    if (material.raw_bytes !== undefined && material.raw_bytes !== info.size) {
      warnings.push(`${material.source_id}: 原始文件大小与目录记录不一致（可能被改动，需人工确认）`)
    }
    if (!isInside(absoluteRoot, rawPath)) {
      warnings.push(`${material.source_id}: raw_path 越出素材库目录，已忽略`)
    }
  }

  return {
    root: absoluteRoot,
    materials,
    sources,
    warnings,
    stats: {
      materials: materials.length,
      paragraphs: paragraphCount,
      images: imageCount,
    },
  }
}

/**
 * 按过滤条件筛选素材。
 * @param {Array<Record<string, any>>} materials
 * @param {Record<string, any>} filters
 */
export function filterMaterials(materials, filters = {}) {
  const { category, topic, approval_status: approvalStatus, source_ids: sourceIds, query } = filters
  const wantedIds = Array.isArray(sourceIds) && sourceIds.length > 0 ? new Set(sourceIds) : null
  const needle = query ? compactText(query) : null

  return materials.filter(material => {
    if (wantedIds && !wantedIds.has(material.source_id)) return false
    if (category && material.category !== category) return false
    if (approvalStatus && material.approval_status !== approvalStatus) return false
    if (topic && !material.topics.some(t => t.includes(topic))) return false
    if (needle) {
      const haystack = compactText([material.title, material.category, ...material.topics].join(' '))
      if (!haystack.includes(needle)) return false
    }
    return true
  })
}

/** 素材的可读摘要（工具输出用，不含正文）。 */
export function summarizeMaterial(material) {
  return {
    source_id: material.source_id,
    title: material.title,
    category: material.category ?? '',
    topics: material.topics,
    preferred_method: material.preferred_method ?? null,
    approval_status: material.approval_status,
    access_level: material.access_level,
    paragraph_count: material.paragraph_count ?? null,
    image_asset_count: material.image_asset_count ?? null,
    conversion_status: material.conversion_status ?? null,
    raw_path: material.raw_path ?? null,
    normalized_path: material.normalized_path ?? null,
    source_version: material.source_version,
    notes: material.notes ?? '',
  }
}

export { normalizeText }
