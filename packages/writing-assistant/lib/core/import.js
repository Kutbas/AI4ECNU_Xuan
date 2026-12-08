/**
 * 素材导入（技术方案 §3.3）。
 *
 * - 原始文件只追加、只读，按 SHA-256 去重；同名异哈希保留为新版本，绝不覆盖原件。
 * - 只处理本机能解析的格式：`.docx`（ZIP + OOXML，纯 JS 解压，无依赖）、`.md`/`.txt`。
 *   其它格式明确拒绝，不假装转换成功。对话框附件落盘时没有扩展名，因此支持
 *   `filename` 参数与内容嗅探（PK 头 → DOCX，可解码 UTF-8 → 纯文本）。
 * - 生成物：`corpus/originals/`、`corpus/normalized/`、`corpus/assets/`、
 *   `catalog/<SID>.paragraphs.json`，并把元数据追加进 `catalog/materials.json`。
 * - 解析不确定时在导入报告中记录 warning，并要求人工查看原件，不静默猜测。
 */

import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, copyFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { loadMaterials } from './corpus.js'
import { resolveImportSource } from './paths.js'
import { ensureLibrary } from './bootstrap.js'

/** 单文件上限：超过就明确拒绝，不截断、不假装成功。 */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024

/**
 * 大小上限检查（单独导出，便于脱离文件系统测试）。
 * @param {number} bytes
 * @param {string} [label]
 */
export function assertImportableSize(bytes, label = '文件') {
  if (bytes > MAX_IMPORT_BYTES) {
    throw new Error(`${label}过大（${(bytes / 1024 / 1024).toFixed(1)} MB），单文件上限 ${MAX_IMPORT_BYTES / 1024 / 1024} MB`)
  }
}
/** 允许导入的扩展名。 */
export const IMPORTABLE_EXTENSIONS = ['.docx', '.md', '.markdown', '.txt']
/** 用户自带材料的默认审核状态：可作为事实来源，但仍需本人复核。 */
export const DEFAULT_APPROVAL_STATUS = 'user_provided'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

/** 读取 ZIP 中央目录（DOCX 是 ZIP 容器）。 */
export function readZipEntries(buffer) {
  let eocd = -1
  const lowest = Math.max(0, buffer.length - 66000)
  for (let i = buffer.length - 22; i >= lowest; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是有效的 DOCX/ZIP：找不到中央目录结束记录')

  const count = buffer.readUInt16LE(eocd + 10)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (centralOffset <= 0 || centralOffset >= buffer.length) throw new Error('DOCX/ZIP 中央目录偏移非法')

  const entries = []
  let cursor = centralOffset
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) break
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** 解出单个 ZIP 条目。 */
export function readZipEntry(buffer, entry) {
  const cursor = entry.localOffset
  if (buffer.readUInt32LE(cursor) !== LOCAL_SIGNATURE) throw new Error(`ZIP 局部头损坏：${entry.name}`)
  const nameLength = buffer.readUInt16LE(cursor + 26)
  const extraLength = buffer.readUInt16LE(cursor + 28)
  const start = cursor + 30 + nameLength + extraLength
  const data = buffer.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return Buffer.from(data)
  if (entry.method === 8) return inflateRawSync(data)
  throw new Error(`不支持的 ZIP 压缩方法 ${entry.method}：${entry.name}`)
}

function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function headingLevelOf(paragraphXml, styleMap) {
  const styleMatch = /<w:pStyle w:val="([^"]+)"/.exec(paragraphXml)
  if (styleMatch) {
    const styleId = styleMatch[1]
    const styleName = styleMap.get(styleId) ?? styleId
    const numbered = /(?:heading|标题)\s*([1-6])/i.exec(styleName) ?? /(?:heading|标题)\s*([1-6])/i.exec(styleId)
    if (numbered) return Number(numbered[1])
    if (/title|标题/i.test(styleName) && !/subtitle|副标题/i.test(styleName)) return 1
  }
  const outline = /<w:outlineLvl w:val="(\d)"/.exec(paragraphXml)
  if (outline) return Number(outline[1]) + 1
  return 0
}

/** 读取 styles.xml 的 styleId → name 映射（用于识别标题样式）。 */
function parseStyleMap(xml) {
  const map = new Map()
  for (const match of xml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const nameMatch = /<w:name w:val="([^"]+)"/.exec(match[2])
    if (nameMatch) map.set(match[1], nameMatch[1])
  }
  return map
}

/** 读取 document.xml.rels 的 rId → media 文件映射。 */
function parseImageRels(xml) {
  const map = new Map()
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0]
    const id = /Id="([^"]+)"/.exec(tag)?.[1]
    const target = /Target="([^"]+)"/.exec(tag)?.[1]
    if (!id || !target) continue
    if (!/image/i.test(tag)) continue
    map.set(id, target.replace(/^\.?\//, ''))
  }
  return map
}

/**
 * 无样式文档的标题推断：中文公文编号习惯（一、／（一）／第X章）。
 * 只在文档完全没有 Heading 样式时启用，且要求短行无句号，避免把整段正文误判成标题。
 * @param {string} text
 * @returns {number} 0 表示不是标题
 */
export function heuristicHeadingLevel(text) {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '' || trimmed.length > 30) return 0
  if (/[。！？；]$/.test(trimmed)) return 0
  if (/^[一二三四五六七八九十百]+、/.test(trimmed)) return 2
  if (/^（[一二三四五六七八九十]+）/.test(trimmed)) return 3
  if (/^第[一二三四五六七八九十百]+[章节部分篇]/.test(trimmed)) return 2
  return 0
}

/**
 * 解析 DOCX 正文为段落序列。
 * @param {string} rawDocumentXml
 * @param {{styleMap?: Map<string,string>, imageRels?: Map<string,string>}} options
 */
export function extractDocxParagraphs(rawDocumentXml, options = {}) {
  const styleMap = options.styleMap ?? new Map()
  const imageRels = options.imageRels ?? new Map()
  const warnings = []

  // 文本框里的文字是版式重复（引文框、图注），并入正文会产生重复段落
  const textBoxCount = (rawDocumentXml.match(/<w:txbxContent>/g) ?? []).length
  const documentXml = rawDocumentXml.replace(/<w:txbxContent>[\s\S]*?<\/w:txbxContent>/g, '')
  if (textBoxCount > 0) {
    warnings.push(`原文含 ${textBoxCount} 个文本框：框内文字未并入正文（多为版式重复或图注），需要时请查看原件`)
  }

  const paragraphs = []

  for (const match of documentXml.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
    const paragraphXml = match[0]
    const level = headingLevelOf(paragraphXml, styleMap)

    const pieces = []
    for (const token of paragraphXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g)) {
      if (token[1] !== undefined) pieces.push(decodeXmlEntities(token[1]))
      else if (token[0].startsWith('<w:tab')) pieces.push('\t')
      else pieces.push('\n')
    }
    const text = pieces.join('').replace(/[ \t]+\n/g, '\n').trim()

    const images = []
    for (const embed of paragraphXml.matchAll(/r:(?:embed|link)="([^"]+)"/g)) {
      const mediaPath = imageRels.get(embed[1])
      if (mediaPath) images.push(base64Name(mediaPath))
    }

    if (text === '' && images.length === 0) continue
    paragraphs.push({ text, level, images })
  }

  // 完全没有样式信息时退化为编号规则推断，并明确告知用户
  const hasStyledHeading = paragraphs.some(paragraph => paragraph.level > 0)
  if (!hasStyledHeading && paragraphs.length > 0) {
    let inferred = 0
    for (const paragraph of paragraphs) {
      if (paragraph.level === 0) {
        paragraph.level = heuristicHeadingLevel(paragraph.text)
        if (paragraph.level > 0) inferred += 1
      }
    }
    const first = paragraphs[0]
    if (first.level === 0 && first.text.length <= 40 && !/[。！？；]$/.test(first.text)) {
      first.level = 1
      inferred += 1
    }
    if (inferred > 0) {
      warnings.push('原文没有标题样式，已按中文公文编号规则（一、／（一）／第X章）推断标题层级，请核对后再引用')
    }
  }

  const tableMatches = documentXml.match(/<w:tbl\b[^>]*>/g)
  const tableCount = tableMatches ? tableMatches.length : 0
  if (tableCount > 0) {
    warnings.push(`原文含 ${tableCount} 个表格：已按段落顺序抽取文字，但合并单元格与表头关系未保留，需回看原件`)
  }

  return { paragraphs, warnings, tableCount }
}

function base64Name(path) {
  return path.split('/').pop() ?? path
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.emf', '.wmf', '.svg', '.tif', '.tiff'])

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** 解析 .md/.txt 为段落：空行分段，标题行识别 `#`。 */
function extractPlainParagraphs(text) {
  const blocks = String(text).replace(/\r\n/g, '\n').split(/\n{2,}/)
  const paragraphs = []
  for (const block of blocks) {
    const trimmed = block.trim()
    if (trimmed === '') continue
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) paragraphs.push({ text: heading[2], level: heading[1].length, images: [] })
    else paragraphs.push({ text: trimmed, level: heuristicHeadingLevel(trimmed), images: [] })
  }
  return { paragraphs, warnings: [], tableCount: 0 }
}

function nextSourceId(materials) {
  const used = materials
    .map(material => /^S(\d+)$/.exec(material.source_id)?.[1])
    .filter(Boolean)
    .map(Number)
  const next = used.length === 0 ? 1 : Math.max(...used) + 1
  return `S${String(next).padStart(3, '0')}`
}

/** DOCX 的 ZIP 头。对话框附件落盘后没有扩展名，只能靠内容判断。 */
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])

function isLikelyText(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096))
  if (sample.includes(0x00)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample)
    return true
  } catch {
    return false
  }
}

/**
 * 判定导入格式：优先扩展名（含附件原名）；**有扩展名但不支持时直接拒绝**，
 * 只有完全没有扩展名（对话框附件的落盘名是 sha256）时才嗅探内容。
 * 判不出来就返回空串，由调用方明确拒绝。
 * @param {string} realSource
 * @param {string} [filename] 附件原名（对话框附件的落盘名是 sha256，没有扩展名）
 * @param {Buffer} buffer
 * @returns {string}
 */
export function detectExtension(realSource, filename, buffer) {
  for (const candidate of [filename, realSource]) {
    if (!candidate) continue
    const extension = extname(candidate).toLowerCase()
    if (extension === '') continue
    if (IMPORTABLE_EXTENSIONS.includes(extension)) return extension
    // 明确给了不支持的扩展名：不猜内容，直接拒绝（避免把 PDF 当纯文本入库）
    return ''
  }
  if (buffer.subarray(0, 4).equals(ZIP_MAGIC)) return '.docx'
  if (isLikelyText(buffer)) return '.txt'
  return ''
}

/**
 * 导入一个文件。
 * @param {object} input
 * @param {string} input.root 素材库根目录
 * @param {string} input.sourcePath 待导入文件
 * @param {{title?: string, category?: string, topics?: string[], preferredMethod?: string}} [input.metadata]
 * @param {string} [input.filename] 附件原名（无扩展名时用来判格式与标题）
 * @param {'upload' | 'paste' | 'inbox'} [input.origin] 素材来源通道（写进目录，便于追溯）
 * @param {string} [input.approvalStatus] 入库状态，默认 user_provided
 * @param {string[]} [input.extraRoots] 额外允许读取的根（默认按 paths.js 的策略放行）
 */
export async function importDocument(input) {
  const {
    root,
    sourcePath,
    metadata = {},
    extraRoots,
    filename,
    origin = 'upload',
    approvalStatus = DEFAULT_APPROVAL_STATUS,
  } = input
  await ensureLibrary(root)
  const realSource = await resolveImportSource(root, sourcePath, { cwd: process.cwd(), extraRoots })
  const info = await stat(realSource)
  if (!info.isFile()) throw new Error(`不是文件，无法导入：${realSource}`)
  assertImportableSize(info.size)

  const buffer = await readFile(realSource)
  const extension = detectExtension(realSource, filename, buffer)
  if (extension === '') {
    const declared = extname(filename ?? realSource).toLowerCase()
    throw new Error(declared === ''
      ? `无法判断该文件的格式（${realSource}）：当前只实现 .docx / .md / .txt 的保真转换。`
        + '若是对话框附件，请把原始文件名（含扩展名）作为 filename 传入。'
      : `暂不支持导入 ${declared}：当前只实现 .docx / .md / .txt 的保真转换（源文件：${realSource}）`)
  }

  const digest = sha256(buffer)
  const materials = await loadMaterials(root)
  const duplicate = materials.find(material => material.sha256 === digest)
  if (duplicate) {
    return {
      status: 'duplicate',
      source_id: duplicate.source_id,
      sha256: digest,
      message: `该文件内容已存在（${duplicate.source_id}），未重复入库`,
    }
  }

  const sourceId = nextSourceId(materials)
  const warnings = []
  let paragraphs = []
  let tableCount = 0
  let images = []

  if (extension === '.docx') {
    const entries = readZipEntries(buffer)
    const byName = new Map(entries.map(entry => [entry.name, entry]))
    const documentEntry = byName.get('word/document.xml')
    if (!documentEntry) throw new Error('DOCX 缺少 word/document.xml，无法解析正文')
    const documentXml = readZipEntry(buffer, documentEntry).toString('utf8')

    let styleMap = new Map()
    const stylesEntry = byName.get('word/styles.xml')
    if (stylesEntry) styleMap = parseStyleMap(readZipEntry(buffer, stylesEntry).toString('utf8'))

    let imageRels = new Map()
    const relsEntry = byName.get('word/_rels/document.xml.rels')
    if (relsEntry) imageRels = parseImageRels(readZipEntry(buffer, relsEntry).toString('utf8'))

    const extracted = extractDocxParagraphs(documentXml, { styleMap, imageRels })
    paragraphs = extracted.paragraphs
    warnings.push(...extracted.warnings)
    tableCount = extracted.tableCount

    images = entries
      .filter(entry => entry.name.startsWith('word/media/'))
      .map(entry => ({
        mediaName: base64Name(entry.name),
        extension: extname(entry.name).toLowerCase(),
        buffer: readZipEntry(buffer, entry),
      }))
  } else {
    const extracted = extractPlainParagraphs(buffer.toString('utf8'))
    paragraphs = extracted.paragraphs
    warnings.push(...extracted.warnings)
  }

  if (paragraphs.length === 0) throw new Error('未能从文件中解析出任何正文段落，已放弃导入（原件未被修改）')

  await mkdir(join(root, 'corpus', 'originals'), { recursive: true })
  await mkdir(join(root, 'corpus', 'normalized'), { recursive: true })
  await mkdir(join(root, 'corpus', 'assets'), { recursive: true })
  await mkdir(join(root, 'catalog'), { recursive: true })

  const storedExtension = extension === '.markdown' ? '.md' : extension
  const originalName = `${sourceId}${storedExtension}`
  const originalPath = join(root, 'corpus', 'originals', originalName)
  if (existsSync(originalPath)) throw new Error(`原件目标已存在，拒绝覆盖：${originalName}`)
  await copyFile(realSource, originalPath)

  // 图片：按内容哈希命名，保留与源 media 的映射关系
  const assetByMediaName = new Map()
  for (const image of images) {
    if (!IMAGE_EXTENSIONS.has(image.extension)) {
      warnings.push(`跳过非图片资源 word/media/${image.mediaName}`)
      continue
    }
    const assetName = `${sourceId}-${sha256(image.buffer).slice(0, 12)}${image.extension}`
    const assetPath = join(root, 'corpus', 'assets', assetName)
    if (!existsSync(assetPath)) await writeFile(assetPath, image.buffer)
    assetByMediaName.set(image.mediaName, `corpus/assets/${assetName}`)
  }

  const normalizedName = `${sourceId}.md`
  const paragraphMapName = `${sourceId}.paragraphs.json`

  const paragraphRecords = paragraphs.map((paragraph, index) => ({
    paragraph_id: `P${String(index).padStart(4, '0')}`,
    text: paragraph.text,
    image_count: paragraph.images.length,
    level: paragraph.level,
  }))

  const markdownParts = []
  markdownParts.push('---')
  markdownParts.push(`source_id: ${sourceId}`)
  markdownParts.push(`original_filename: ${JSON.stringify(basename(realSource))}`)
  markdownParts.push('source_kind: imported')
  markdownParts.push(`origin: ${origin}`)
  markdownParts.push(`approval_status: ${approvalStatus}`)
  markdownParts.push(`sha256: ${digest}`)
  markdownParts.push('---')
  markdownParts.push('')
  markdownParts.push(`> 此文件由原始文件自动转换，仅用于检索与写作参考。机器生成的锚点并非原文；有歧义时请以 \`../originals/${originalName}\` 为准。`)
  markdownParts.push('')

  paragraphRecords.forEach((record, index) => {
    markdownParts.push(`<!-- ${sourceId}:${record.paragraph_id} -->`)
    const source = paragraphs[index]
    const headingPrefix = source.level > 0 ? `${'#'.repeat(Math.min(6, source.level + 1))} ` : ''
    markdownParts.push(`${headingPrefix}${record.text}`)
    for (const mediaName of source.images) {
      const asset = assetByMediaName.get(mediaName)
      if (asset) markdownParts.push(`![${mediaName}](../${asset.replace('corpus/', '')})`)
      else warnings.push(`段落 ${record.paragraph_id} 引用的图片 ${mediaName} 未在包内找到`)
    }
    markdownParts.push('')
  })

  await writeFile(join(root, 'corpus', 'normalized', normalizedName), `${markdownParts.join('\n')}\n`, 'utf8')
  await writeFile(
    join(root, 'catalog', paragraphMapName),
    `${JSON.stringify(paragraphRecords.map(record => ({
      paragraph_id: record.paragraph_id,
      text: record.text,
      image_count: record.image_count,
    })), null, 2)}\n`,
    'utf8',
  )

  const material = {
    source_id: sourceId,
    title: metadata.title?.trim() || basename(filename ?? realSource, extname(filename ?? realSource)),
    original_filename: basename(realSource),
    raw_path: `corpus/originals/${originalName}`,
    normalized_path: `corpus/normalized/${normalizedName}`,
    paragraph_map_path: `catalog/${paragraphMapName}`,
    sha256: digest,
    raw_bytes: buffer.length,
    category: metadata.category?.trim() || '未分类（导入）',
    topics: Array.isArray(metadata.topics) ? metadata.topics.map(String) : [],
    preferred_method: metadata.preferredMethod ?? null,
    source_kind: 'imported',
    origin,
    imported_at: new Date().toISOString(),
    imported_from: realSource,
    approval_status: approvalStatus,
    published_at: null,
    doc_date: null,
    doc_date_kind: null,
    access_level: 'personal',
    source_version: 1,
    paragraph_count: paragraphRecords.length,
    image_asset_count: assetByMediaName.size,
    table_count: tableCount,
    conversion_status: warnings.length > 0 ? 'requires_visual_review' : 'converted',
    notes: '用户自传材料：原件保真存档，写作时以原始文件为准；对外引用前仍需本人复核。',
  }

  await writeFile(
    join(root, 'catalog', 'materials.json'),
    `${JSON.stringify([...materials, material], null, 2)}\n`,
    'utf8',
  )

  return {
    status: 'imported',
    source_id: sourceId,
    sha256: digest,
    material,
    report: {
      paragraphs: paragraphRecords.length,
      images: assetByMediaName.size,
      tables: tableCount,
      warnings,
      original_path: `corpus/originals/${originalName}`,
      normalized_path: `corpus/normalized/${normalizedName}`,
    },
  }
}

/**
 * 把用户口述/粘贴的正文存成一篇素材（没有原始文件）。
 *
 * 与文件导入的区别：不落 `corpus/originals/`，检索稿直接来自正文；
 * 其余（SHA-256 去重、段落锚点、目录元数据）保持一致，保证两种素材在检索、审计里没有差别。
 * @param {object} input
 * @param {string} input.root 素材库根
 * @param {string} input.text 正文
 * @param {{title?: string, category?: string, topics?: string[], preferredMethod?: string}} [input.metadata]
 * @param {string} [input.approvalStatus]
 */
export async function importText(input) {
  const { root, text, metadata = {}, approvalStatus = DEFAULT_APPROVAL_STATUS } = input
  await ensureLibrary(root)

  const body = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (body === '') throw new Error('正文为空，无法存成素材')

  const buffer = Buffer.from(body, 'utf8')
  const digest = sha256(buffer)
  const materials = await loadMaterials(root)
  const duplicate = materials.find(material => material.sha256 === digest)
  if (duplicate) {
    return {
      status: 'duplicate',
      source_id: duplicate.source_id,
      sha256: digest,
      message: `这段内容已存在（${duplicate.source_id}），未重复入库`,
    }
  }

  const { paragraphs } = extractPlainParagraphs(body)
  if (paragraphs.length === 0) throw new Error('未能从正文中解析出任何段落，已放弃保存')

  const sourceId = nextSourceId(materials)
  const paragraphRecords = paragraphs.map((paragraph, index) => ({
    paragraph_id: `P${String(index).padStart(4, '0')}`,
    text: paragraph.text,
    image_count: 0,
    level: paragraph.level,
  }))

  const normalizedName = `${sourceId}.md`
  const paragraphMapName = `${sourceId}.paragraphs.json`
  await mkdir(join(root, 'corpus', 'normalized'), { recursive: true })
  await mkdir(join(root, 'catalog'), { recursive: true })

  const markdownParts = [
    '---',
    `source_id: ${sourceId}`,
    'original_filename: null',
    'source_kind: pasted',
    'origin: paste',
    `approval_status: ${approvalStatus}`,
    `sha256: ${digest}`,
    '---',
    '',
    '> 此文件由用户口述/粘贴的正文生成，不是原件副本。如需长期保存，请另行归档原始文档。',
    '',
  ]
  paragraphRecords.forEach((record, index) => {
    markdownParts.push(`<!-- ${sourceId}:${record.paragraph_id} -->`)
    const headingPrefix = paragraphs[index].level > 0 ? `${'#'.repeat(Math.min(6, paragraphs[index].level + 1))} ` : ''
    markdownParts.push(`${headingPrefix}${record.text}`)
    markdownParts.push('')
  })

  await writeFile(join(root, 'corpus', 'normalized', normalizedName), `${markdownParts.join('\n')}\n`, 'utf8')
  await writeFile(
    join(root, 'catalog', paragraphMapName),
    `${JSON.stringify(paragraphRecords.map(record => ({
      paragraph_id: record.paragraph_id,
      text: record.text,
      image_count: record.image_count,
    })), null, 2)}\n`,
    'utf8',
  )

  const material = {
    source_id: sourceId,
    title: metadata.title?.trim() || `粘贴素材 ${sourceId}`,
    original_filename: null,
    raw_path: null,
    normalized_path: `corpus/normalized/${normalizedName}`,
    paragraph_map_path: `catalog/${paragraphMapName}`,
    sha256: digest,
    raw_bytes: buffer.length,
    category: metadata.category?.trim() || '未分类（口述）',
    topics: Array.isArray(metadata.topics) ? metadata.topics.map(String) : [],
    preferred_method: metadata.preferredMethod ?? null,
    source_kind: 'pasted',
    origin: 'paste',
    imported_at: new Date().toISOString(),
    imported_from: 'inline',
    approval_status: approvalStatus,
    published_at: null,
    doc_date: null,
    doc_date_kind: null,
    access_level: 'personal',
    source_version: 1,
    paragraph_count: paragraphRecords.length,
    image_asset_count: 0,
    table_count: 0,
    conversion_status: 'converted',
    notes: '用户口述/粘贴的素材：没有原件可对照，对外引用前必须本人复核。',
  }

  await writeFile(
    join(root, 'catalog', 'materials.json'),
    `${JSON.stringify([...materials, material], null, 2)}\n`,
    'utf8',
  )

  return {
    status: 'imported',
    source_id: sourceId,
    sha256: digest,
    material,
    report: { paragraphs: paragraphRecords.length, images: 0, tables: 0, warnings: [] },
  }
}

/**
 * 批量导入「导入箱」目录里的材料。
 *
 * 只读不写源文件：导入后文件留在原处，用户自己决定是否归档；
 * 单个文件失败不影响其它文件，失败原因原样返回。
 * @param {object} input
 * @param {string} input.root 素材库根
 * @param {string} [input.dir] 待扫描目录，默认 <root>/inbox
 * @param {{category?: string, topics?: string[], preferredMethod?: string}} [input.metadata]
 */
export async function importInbox(input) {
  const { root, dir, metadata = {} } = input
  await ensureLibrary(root)
  let inbox
  try {
    inbox = dir && String(dir).trim() !== ''
      ? await resolveImportSource(root, dir, { cwd: process.cwd() })
      : join(root, 'inbox')
  } catch (error) {
    throw new Error(`导入箱目录不可用：${dir}（${error instanceof Error ? error.message : String(error)}）`)
  }
  const info = await stat(inbox).catch(() => null)
  if (info === null || !info.isDirectory()) {
    throw new Error(`导入箱目录不存在：${inbox}（首次使用时由插件自动创建）`)
  }

  const entries = (await readdir(inbox, { withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))

  const imported = []
  const duplicate = []
  const failed = []
  const skipped = []

  for (const name of entries) {
    if (name.startsWith('.') || name.startsWith('~$')) {
      skipped.push({ file: name, reason: '隐藏文件或 Office 临时文件' })
      continue
    }
    if (!IMPORTABLE_EXTENSIONS.includes(extname(name).toLowerCase())) {
      skipped.push({ file: name, reason: '扩展名不在 .docx / .md / .txt 范围内' })
      continue
    }
    try {
      const report = await importDocument({
        root,
        sourcePath: join(inbox, name),
        filename: name,
        origin: 'inbox',
        metadata,
      })
      if (report.status === 'duplicate') duplicate.push({ file: name, source_id: report.source_id })
      else imported.push({ file: name, source_id: report.source_id, paragraphs: report.report.paragraphs, images: report.report.images })
    } catch (error) {
      failed.push({ file: name, reason: error instanceof Error ? error.message : String(error) })
    }
  }

  return { inbox, scanned: entries.length, imported, duplicate, failed, skipped }
}

export { resolve as resolvePath }
