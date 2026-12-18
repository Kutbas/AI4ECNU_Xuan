/**
 * 工作台的浏览器侧入口（Host HTTP 路由）。
 *
 * 界面要能「把材料传进素材库」「改个性化指令」，这两件事都要落在磁盘上，
 * 客户端不能自己写文件——所以由插件自己的 Host 半边在 `webServer` 上开四条路由，
 * 页面用同源 `fetch` 调它们。工具那条路（Agent 调 `material_import` 等）保持不变：
 * **同一个操作只有一份实现**，路由与工具都调 `import.js`。
 *
 * 路由（都在 `/writing-assistant/api` 下）：
 *   GET  /state?session=<id>      工作台快照（与 writing_workbench 同一份 buildWorkbenchState）
 *   GET  /materials/document?source_id=S001  只读查看本地素材正文（右栏知识库链接用）
 *   GET  /preferences             个性化指令原文
 *   POST /preferences             { text } 保存个性化指令
 *   POST /materials/text          { title, text, category?, topics? } 粘一段正文进库
 *   POST /materials/file?name=..  原始字节（x-filename 头带文件名）导入一篇材料
 *
 * 边界：
 * - 只在 `webServer` 服务在场时注册；没有它的 profile（纯 CLI）照旧只有工具。
 * - 请求先过 `connection.requestRejection`（同源 + 已认证 Peer），过不了直接 403/401。
 * - 写路径仍然限制在素材库内：上传先落到 `runtime/uploads/`，导入完立刻删掉临时文件。
 * - 不做删除、不做发布；导入的材料一律 `user_provided`（对外引用前仍需本人复核）。
 */

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { extname, join, resolve as resolvePath } from 'node:path'
import { randomUUID } from 'node:crypto'

import { ensureLibrary } from './bootstrap.js'
import { importDocument, importText, MAX_IMPORT_BYTES } from './import.js'
import { loadMaterials } from './corpus.js'
import { isInside, resolveCorpusRoot } from './paths.js'

/** 路由前缀。页面用相对地址调，同源，不需要拼 origin。 */
export const API_PREFIX = '/writing-assistant/api'

/** 个性化指令：素材库里的一个 Markdown 文件，用户也可以直接用记事本改。 */
export const PREFERENCES_RELATIVE = join('runtime', 'preferences.md')

/** 个性化指令写进系统提示词时用的标题行（写给模型看的）。 */
export const PREFERENCES_HEADING = [
  '## 用户写作偏好（宣传材料写作）',
  '以下由用户在工作台「个性化指令」里填写：写宣传类材料（活动纪实、工作推进、经验案例等）时按此执行；',
  '它只约束**怎么写**，不提供任何事实——涉及事实仍以素材库与用户原话为准。',
].join('\n')

/** 请求体上限：导入本来就限 50 MB，这里留一点余量给 multipart 之外的包装。 */
const MAX_BODY_BYTES = MAX_IMPORT_BYTES + 1024 * 1024

/** 导入只认这三种；其余格式明确拒绝，不假装转换。 */
const IMPORTABLE = new Set(['.docx', '.md', '.markdown', '.txt'])

/** 绝对路径（素材库内的那个文件）。 */
export function preferencesPath(root) {
  return join(root, PREFERENCES_RELATIVE)
}

/**
 * 读个性化指令（同步）。
 *
 * 同步是刻意的：系统提示词的分节文本只能是同步函数，而这里读的是一个几百字节的
 * 小文件——每个模型步骤读一次，代价可以忽略，换来的好处是用户改完立刻生效，不用重启。
 *
 * @param {string} root 素材库根目录
 * @returns {string} 原文；文件不存在或读不了时返回空串（不抛）
 */
export function readPreferencesSync(root) {
  try {
    return readFileSync(preferencesPath(root), 'utf8')
  } catch {
    return ''
  }
}

/**
 * 拼系统提示词里的那一节：没写过就返回空串（空节不占提示词）。
 * @param {string} root
 */
export function preferencesSection(root) {
  const text = readPreferencesSync(root).trim()
  if (text === '') return ''
  return `${PREFERENCES_HEADING}\n\n${text}`
}

/** 写个性化指令，返回写入后的原文与时间。 */
export async function writePreferences(root, text) {
  const body = String(text ?? '').replace(/\r\n?/g, '\n')
  const path = preferencesPath(root)
  await mkdir(join(root, 'runtime'), { recursive: true })
  if (body.trim() === '') {
    // 清空 = 删掉文件，别留一个只有空行的文件在库里。
    await rm(path, { force: true })
    return { text: '', path, updatedAt: null }
  }
  const normalized = `${body.trimEnd()}\n`
  await writeFile(path, normalized, 'utf8')
  return { text: normalized, path, updatedAt: Date.now() }
}

/** 素材库里的个性化指令现状（给页面显示位置与时间）。 */
export async function inspectPreferences(root) {
  const path = preferencesPath(root)
  let updatedAt = null
  let exists = false
  try {
    const info = await stat(path)
    exists = info.isFile()
    updatedAt = exists ? info.mtimeMs : null
  } catch {
    exists = false
  }
  let text = ''
  if (exists) {
    try {
      text = await readFile(path, 'utf8')
    } catch {
      text = ''
    }
  }
  return { text, path, exists, updatedAt }
}

// ── HTTP 小工具 ─────────────────────────────────────────────────────────────

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function sendMethodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

/** 收一个有上限的请求体；超限返回 null（流已经排干，连接可以复用）。 */
async function readBoundedBody(req, limit = MAX_BODY_BYTES) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.byteLength
    if (size > limit) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function readJsonBody(req) {
  const buffer = await readBoundedBody(req)
  if (buffer === null) return { tooLarge: true }
  try {
    return { value: JSON.parse(buffer.toString('utf8')) }
  } catch {
    return { invalid: true }
  }
}

/** 只取 basename，去掉控制字符与路径分隔符，防止用文件名跳目录。 */
function safeFileName(raw) {
  const decoded = String(raw ?? '')
  const base = decoded.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim()
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return ''
  return cleaned.slice(0, 160)
}

function splitTopics(raw) {
  if (Array.isArray(raw)) return raw.map(item => String(item).trim()).filter(Boolean)
  return String(raw ?? '')
    .split(/[、,，]/)
    .map(item => item.trim())
    .filter(Boolean)
}

function searchParamsOf(req) {
  const raw = String(req.url ?? '/')
  const index = raw.indexOf('?')
  return new URLSearchParams(index < 0 ? '' : raw.slice(index + 1))
}

/** 错误转成一句话给页面看；不把 stack 抛出去。 */
function reasonOf(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * 注册工作台的 HTTP 路由。
 *
 * @param {object} ctx Cordis Host 上下文
 * @param {object} deps
 * @param {object} deps.config 规范化后的插件配置
 * @param {(config: object) => Promise<object>} deps.getContext 取素材库上下文（含 corpus/store）
 * @param {(root: string) => void} deps.invalidateContext 导入后让缓存失效
 * @param {(sessionId: string|null) => Promise<object>} deps.buildState 生成工作台快照
 * @returns {boolean} 是否真的注册（没有 webServer 时返回 false）
 */
export function registerWritingApi(ctx, deps) {
  /** 同源 + 已认证 Peer 才放行；profile 没这个服务时按「本地可信」处理。 */
  const rejected = (req, res) => {
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    if (!connection || typeof connection.requestRejection !== 'function') return false
    const rejection = connection.requestRejection(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  const routes = {
    async state(req, res) {
      if (rejected(req, res)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendMethodNotAllowed(res, 'GET')
        return
      }
      const session = String(searchParamsOf(req).get('session') ?? '').trim()
      try {
        const state = await deps.buildState(session === '' ? null : session)
        sendJson(res, 200, { ok: true, state })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: reasonOf(error) })
      }
    },

    async preferences(req, res) {
      if (rejected(req, res)) return
      try {
        const context = await deps.getContext(deps.config)
        if (req.method === 'GET' || req.method === 'HEAD') {
          const info = await inspectPreferences(context.root)
          sendJson(res, 200, {
            ok: true,
            text: info.text,
            path: info.path,
            exists: info.exists,
            updatedAt: info.updatedAt,
          })
          return
        }
        if (req.method !== 'POST') {
          sendMethodNotAllowed(res, 'GET, POST')
          return
        }
        const parsed = await readJsonBody(req)
        if (parsed.tooLarge) {
          sendJson(res, 413, { ok: false, error: '个性化指令太长了（上限 1 MB 量级），请分段写。' })
          return
        }
        if (parsed.invalid) {
          sendJson(res, 400, { ok: false, error: '请求体必须是 JSON：{ "text": "..." }' })
          return
        }
        const text = typeof parsed.value?.text === 'string' ? parsed.value.text : null
        if (text === null) {
          sendJson(res, 400, { ok: false, error: '缺少 text 字段（字符串）' })
          return
        }
        if (text.length > 20000) {
          sendJson(res, 400, { ok: false, error: '个性化指令超过 20000 字，请精简后再保存。' })
          return
        }
        const saved = await writePreferences(context.root, text)
        sendJson(res, 200, {
          ok: true,
          text: saved.text,
          path: saved.path,
          exists: saved.text !== '',
          updatedAt: saved.updatedAt,
        })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: reasonOf(error) })
      }
    },

    async materialsText(req, res) {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const parsed = await readJsonBody(req)
      if (parsed.tooLarge) {
        sendJson(res, 413, { ok: false, error: '正文太大，请拆成几段分别保存。' })
        return
      }
      if (parsed.invalid) {
        sendJson(res, 400, { ok: false, error: '请求体必须是 JSON：{ "title", "text" }' })
        return
      }
      const title = String(parsed.value?.title ?? '').trim()
      const text = String(parsed.value?.text ?? '')
      if (title === '') {
        sendJson(res, 400, { ok: false, error: '请先给这段材料起个标题。' })
        return
      }
      if (text.trim() === '') {
        sendJson(res, 400, { ok: false, error: '正文是空的，没有可保存的内容。' })
        return
      }
      try {
        const context = await deps.getContext(deps.config)
        const report = await importText({
          root: context.root,
          text,
          metadata: {
            title,
            category: String(parsed.value?.category ?? '').trim(),
            topics: splitTopics(parsed.value?.topics),
            preferredMethod: String(parsed.value?.method ?? '').trim(),
          },
        })
        deps.invalidateContext(context.root)
        sendJson(res, 200, { ok: true, report })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: reasonOf(error) })
      }
    },

    async materialsFile(req, res) {
      if (rejected(req, res)) return
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST')
        return
      }
      const params = searchParamsOf(req)
      const header = req.headers['x-writing-filename']
      // 头里的文件名是页面 encodeURIComponent 过的；坏了就当没给，走查询参数。
      let decodedHeader = ''
      if (header !== undefined) {
        try {
          decodedHeader = decodeURIComponent(String(header))
        } catch {
          decodedHeader = ''
        }
      }
      const name = safeFileName(decodedHeader !== '' ? decodedHeader : (params.get('name') ?? ''))
      if (name === '') {
        sendJson(res, 400, { ok: false, error: '缺少文件名：请在 x-writing-filename 头里带上原始文件名（含扩展名）。' })
        return
      }
      const extension = extname(name).toLowerCase()
      if (!IMPORTABLE.has(extension)) {
        sendJson(res, 415, {
          ok: false,
          error: `暂不支持 ${extension || '这种'} 格式：当前只做 .docx / .md / .txt 的保真转换。`,
        })
        return
      }
      const buffer = await readBoundedBody(req)
      if (buffer === null) {
        sendJson(res, 413, {
          ok: false,
          error: `文件超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB，请先用 Word 精简后再传。`,
        })
        return
      }
      if (buffer.byteLength === 0) {
        sendJson(res, 400, { ok: false, error: '文件是空的。' })
        return
      }
      let uploaded = null
      try {
        const context = await deps.getContext(deps.config)
        await ensureLibrary(context.root)
        const uploadDir = join(context.root, 'runtime', 'uploads')
        await mkdir(uploadDir, { recursive: true })
        uploaded = join(uploadDir, `${Date.now()}-${randomUUID().slice(0, 8)}-${name}`)
        await writeFile(uploaded, buffer)
        const report = await importDocument({
          root: context.root,
          sourcePath: uploaded,
          filename: name,
          origin: 'upload',
          metadata: {
            title: String(params.get('title') ?? '').trim() || undefined,
            category: String(params.get('category') ?? '').trim(),
            topics: splitTopics(params.get('topics')),
            preferredMethod: String(params.get('method') ?? '').trim(),
          },
        })
        deps.invalidateContext(context.root)
        sendJson(res, 200, { ok: true, report })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: reasonOf(error) })
      } finally {
        if (uploaded !== null) await rm(uploaded, { force: true }).catch(() => {})
      }
    },

    /** 只读查看一篇本地素材的正文（右栏知识库里的素材链接，新标签打开）。 */
    async materialDocument(req, res) {
      if (rejected(req, res)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendMethodNotAllowed(res, 'GET')
        return
      }
      const sourceId = String(searchParamsOf(req).get('source_id') ?? '').trim()
      if (!/^S\d{2,}$/.test(sourceId)) {
        sendJson(res, 400, { ok: false, error: '缺少或非法的素材编号（source_id）' })
        return
      }
      try {
        const context = await deps.getContext(deps.config)
        const materials = await loadMaterials(context.root)
        const material = materials.find(item => item.source_id === sourceId)
        if (!material) {
          sendJson(res, 404, { ok: false, error: '素材库里没有这篇素材：' + sourceId })
          return
        }
        const relative = String(material.normalized_path || '').trim()
        if (relative === '') {
          sendJson(res, 404, { ok: false, error: '这篇素材没有可查看的正文（缺少 normalized_path）' })
          return
        }
        const target = resolvePath(context.root, relative)
        if (!isInside(context.root, target)) {
          sendJson(res, 403, { ok: false, error: '素材路径越界，拒绝读取' })
          return
        }
        const text = await readFile(target, 'utf8')
        res.statusCode = 200
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(req.method === 'HEAD' ? undefined : text)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: reasonOf(error) })
      }
    },
  }

  /** 兜住 handler 里没预料到的异常：一定要回一个响应，不能让页面等到超时。 */
  const guarded = handler => async (req, res) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: reasonOf(error) })
    }
  }

  const table = [
    [`${API_PREFIX}/state`, guarded(routes.state)],
    [`${API_PREFIX}/materials/document`, guarded(routes.materialDocument)],
    [`${API_PREFIX}/preferences`, guarded(routes.preferences)],
    [`${API_PREFIX}/materials/text`, guarded(routes.materialsText)],
    [`${API_PREFIX}/materials/file`, guarded(routes.materialsFile)],
  ]

  /** 拿到 webServer 之后才能注册；注册失败不该把插件整体带下去。 */
  const install = (scope) => {
    const webServer = scope && scope.webServer ? scope.webServer : null
    if (!webServer || typeof webServer.register !== 'function') return false
    for (const [path, handler] of table) {
      const effect = typeof scope.effect === 'function' ? scope.effect : null
      const register = () => webServer.register({ kind: 'exact', path, handler })
      try {
        if (effect) effect(register, `writing-assistant: ${path}`)
        else register()
      } catch (error) {
        console.warn(`[writing-assistant] 路由 ${path} 注册失败，页面上的对应操作会提示不可用`, error)
      }
    }
    return true
  }

  if (typeof ctx.inject === 'function') {
    let installed = false
    try {
      ctx.inject(['webServer'], (scope) => {
        installed = install(scope) || installed
      })
    } catch {
      installed = false
    }
    if (installed) return true
  }
  // 没有 inject 通道的宿主：webServer 已经在手边就直接装。
  if (typeof ctx.get === 'function' && ctx.get('webServer')) {
    return install({ webServer: ctx.get('webServer'), effect: ctx.effect })
  }
  return false
}

/**
 * 注册系统提示词里的「用户写作偏好」一节。
 *
 * 不进提示词的话，用户写在「个性化指令」里的要求就只有他自己看得见——模型每一步都该看到。
 * 这一节的作用域是整个 profile（所有预设），所以文本自带限定语：只约束宣传材料怎么写。
 *
 * @param {object} ctx
 * @param {object} config 插件配置
 * @returns {boolean} 是否注册成功
 */
export function registerPreferencesSection(ctx, config) {
  /** 真正注册一节提示词；返回是否注册成功。 */
  const install = (prompt) => {
    if (!prompt || typeof prompt.section !== 'function') return false
    try {
      const register = () => prompt.section({
        name: 'writing:user-preferences',
        // 紧跟在人设之后、各种工具说明之前：写法偏好先于工具细节起作用。
        order: 450,
        // 每步都重新读盘：用户改完「个性化指令」，下一个步骤就生效，不用重启。
        text: () => preferencesSection(resolveCorpusRoot(config, process.cwd())),
      })
      const effect = typeof ctx.effect === 'function' ? ctx.effect : null
      if (effect) effect(register, 'writing-assistant: preferences section')
      else register()
      return true
    } catch (error) {
      console.warn('[writing-assistant] 个性化指令没能进系统提示词（工具与页面照常可用）', error)
      return false
    }
  }

  // 服务可能比本插件晚就绪：先等它出现，再注册（`ctx.get` 这一步经常还是空的）。
  if (typeof ctx.inject === 'function') {
    let installed = false
    try {
      ctx.inject(['systemPrompt'], (scope) => {
        installed = install(scope && scope.systemPrompt) || installed
      })
    } catch {
      installed = false
    }
    if (installed) return true
  }
  if (typeof ctx.get === 'function') return install(ctx.get('systemPrompt'))
  return false
}
