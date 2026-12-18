import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { apply } from '../packages/writing-assistant/lib/index.js'
import {
  API_PREFIX,
  PREFERENCES_RELATIVE,
  inspectPreferences,
  preferencesPath,
  preferencesSection,
  readPreferencesSync,
  writePreferences,
} from '../packages/writing-assistant/lib/core/api.js'
import { libraryTest as test, corpusRoot } from './helpers.mjs'

/**
 * 界面侧接口的测试：知识库上传、粘贴正文、个性化指令、按会话取快照。
 *
 * 这四条路由与工具共用同一份实现（`core/import.js`），所以这里既验路由，也验
 * 落盘与提示词——个性化指令要真的进系统提示词，否则用户写了等于没写。
 */

const TMP_ROOT = join(corpusRoot, 'tests', '.tmp')

async function tempCorpus() {
  await mkdir(TMP_ROOT, { recursive: true })
  const root = await mkdtemp(join(TMP_ROOT, 'api-'))
  await cp(join(corpusRoot, 'catalog'), join(root, 'catalog'), { recursive: true })
  await cp(join(corpusRoot, 'corpus'), join(root, 'corpus'), { recursive: true })
  return root
}

/** 带 webServer / systemPrompt 的 Host 上下文替身：注册了就记下来，供测试直接调用。 */
function hostContext() {
  const routes = new Map()
  const sections = []
  const tools = []
  const webServer = {
    register(route) {
      routes.set(route.path, route.handler)
      return () => routes.delete(route.path)
    },
  }
  const systemPrompt = {
    section(section) {
      sections.push(section)
      return () => {}
    },
  }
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
    get(name) {
      if (name === 'webServer') return webServer
      if (name === 'systemPrompt') return systemPrompt
      return undefined
    },
    // 真实宿主上服务可能晚一步就绪：这里同时模拟 inject 通道（插件应优先用它）。
    inject(deps, callback) {
      if (!Array.isArray(deps)) return
      if (deps.includes('webServer') && deps.includes('systemPrompt')) {
        callback({ webServer, systemPrompt, effect: ctx.effect })
        return
      }
      if (deps.includes('webServer')) callback({ webServer, effect: ctx.effect })
      else if (deps.includes('systemPrompt')) callback({ systemPrompt, effect: ctx.effect })
    },
  }
  return { ctx, routes, sections, tools }
}

function fakeRequest({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
  const chunks = body === '' ? [] : [Buffer.from(body, 'utf8')]
  return {
    method,
    url,
    headers,
    resume() {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

function fakeResponse() {
  const record = { status: 200, headers: {}, body: '' }
  return {
    record,
    set statusCode(value) {
      record.status = value
    },
    get statusCode() {
      return record.status
    },
    setHeader(name, value) {
      record.headers[String(name).toLowerCase()] = value
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) record.body += Buffer.from(chunk).toString('utf8')
    },
    json() {
      return record.body === '' ? null : JSON.parse(record.body)
    },
  }
}

async function call(handler, request) {
  const response = fakeResponse()
  await handler(request, response)
  return response
}

test('个性化指令：写进素材库、读得回来、清空就把文件删掉', async () => {
  const root = await tempCorpus()
  try {
    assert.equal(readPreferencesSync(root), '', '没写过时是空串，不报错')
    assert.equal(preferencesSection(root), '', '没写过就不占提示词的位置')

    const saved = await writePreferences(root, '口吻正式，不用破折号。\n')
    assert.equal(saved.text, '口吻正式，不用破折号。\n')
    assert.equal(preferencesPath(root), join(root, PREFERENCES_RELATIVE))
    assert.equal(existsSync(preferencesPath(root)), true)
    assert.equal(readPreferencesSync(root), '口吻正式，不用破折号。\n')

    const info = await inspectPreferences(root)
    assert.equal(info.exists, true)
    assert.ok(typeof info.updatedAt === 'number' && info.updatedAt > 0)
    assert.equal(info.text, '口吻正式，不用破折号。\n')

    const cleared = await writePreferences(root, '   \n ')
    assert.equal(cleared.text, '')
    assert.equal(existsSync(preferencesPath(root)), false, '清空 = 删文件，不留空行文件')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('个性化指令：进了系统提示词，并且只约束怎么写', async () => {
  const root = await tempCorpus()
  try {
    const { ctx, sections } = hostContext()
    apply(ctx, { corpusRoot: root })

    assert.equal(sections.length, 1, '应注册一节「用户写作偏好」')
    const section = sections[0]
    assert.equal(section.name, 'writing:user-preferences')
    assert.equal(typeof section.order, 'number')
    assert.equal(section.text(), '', '用户没写时这一节是空的')

    await writePreferences(root, '- 领导首次出现写职务 + 姓名\n- 不要用「不仅…而且…」')
    const text = section.text()
    assert.ok(text.includes('用户写作偏好'), '要有给模型看的标题')
    assert.ok(text.includes('领导首次出现写职务'), '要带上用户写的内容')
    assert.ok(text.includes('不提供任何事实'), '要说清它只约束写法，不提供事实')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('路由：个性化指令能读能存，且与提示词是同一份文件', async () => {
  const root = await tempCorpus()
  try {
    const { ctx, routes } = hostContext()
    apply(ctx, { corpusRoot: root })
    const handler = routes.get(`${API_PREFIX}/preferences`)
    assert.ok(handler, '要注册 /preferences 路由')

    const empty = await call(handler, fakeRequest({ url: `${API_PREFIX}/preferences` }))
    assert.equal(empty.record.status, 200)
    assert.equal(empty.json().ok, true)
    assert.equal(empty.json().text, '')
    assert.equal(empty.json().path, preferencesPath(root))

    const saved = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/preferences`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '篇幅 1200 字左右，开头一句话说清这件事。' }),
    }))
    assert.equal(saved.record.status, 200)
    assert.equal(saved.json().ok, true)
    assert.equal(readPreferencesSync(root), '篇幅 1200 字左右，开头一句话说清这件事。\n')

    const bad = await call(handler, fakeRequest({ method: 'POST', url: `${API_PREFIX}/preferences`, body: '{' }))
    assert.equal(bad.record.status, 400)
    assert.equal(bad.json().ok, false)

    const wrongMethod = await call(handler, fakeRequest({ method: 'DELETE', url: `${API_PREFIX}/preferences` }))
    assert.equal(wrongMethod.record.status, 405)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('路由：右栏素材链接可只读查看本地素材正文', async () => {
  const root = await tempCorpus()
  try {
    const { ctx, routes } = hostContext()
    apply(ctx, { corpusRoot: root })
    const importHandler = routes.get(`${API_PREFIX}/materials/text`)
    const imported = await call(importHandler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/text`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '调研座谈纪要', text: '4 月 2 日，宣传部召开调研座谈会。' }),
    }))
    assert.equal(imported.record.status, 200, imported.record.body)
    const sourceId = imported.json().report.source_id

    const handler = routes.get(`${API_PREFIX}/materials/document`)
    assert.ok(handler, '要注册 /materials/document 路由')
    const ok = await call(handler, fakeRequest({ url: `${API_PREFIX}/materials/document?source_id=${sourceId}` }))
    assert.equal(ok.record.status, 200, ok.record.body)
    assert.equal(ok.record.headers['content-type'], 'text/plain; charset=utf-8')
    assert.ok(ok.record.body.includes('调研座谈会'), '返回本地素材正文')

    const bad = await call(handler, fakeRequest({ url: `${API_PREFIX}/materials/document?source_id=../../etc` }))
    assert.equal(bad.record.status, 400, '非法 source_id 拒绝')
    const missing = await call(handler, fakeRequest({ url: `${API_PREFIX}/materials/document?source_id=S999` }))
    assert.equal(missing.record.status, 404, '不存在的素材返回 404')
    const wrong = await call(handler, fakeRequest({ method: 'POST', url: `${API_PREFIX}/materials/document?source_id=${sourceId}` }))
    assert.equal(wrong.record.status, 405, '只读路由不接受写请求')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('路由：粘贴一段正文就进素材库，随后的快照里能查到它', async () => {
  const root = await tempCorpus()
  try {
    const { ctx, routes } = hostContext()
    apply(ctx, { corpusRoot: root })

    const handler = routes.get(`${API_PREFIX}/materials/text`)
    const response = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/text`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: '调研座谈纪要',
        text: '4 月 2 日，宣传部召开调研座谈会。\n会上就材料写法交换了意见。',
        category: '活动纪实',
      }),
    }))
    assert.equal(response.record.status, 200, response.record.body)
    const payload = response.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.report.status, 'imported')
    assert.match(payload.report.source_id, /^S\d{3}$/)
    assert.equal(payload.report.material.title, '调研座谈纪要')

    // 同一份数据通过快照路由能读到（与 writing_workbench 同一份 buildWorkbenchState）
    const stateHandler = routes.get(`${API_PREFIX}/state`)
    const stateResponse = await call(stateHandler, fakeRequest({
      url: `${API_PREFIX}/state?session=session-test`,
    }))
    assert.equal(stateResponse.record.status, 200)
    const state = stateResponse.json()
    assert.equal(state.ok, true)
    assert.equal(state.state.kind, 'writing-workbench')
    assert.ok(
      state.state.materials.some(material => material.id === payload.report.source_id),
      '新素材要出现在快照里',
    )

    // 标题必填、正文不能空
    const noTitle = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/text`,
      body: JSON.stringify({ text: '正文' }),
    }))
    assert.equal(noTitle.record.status, 400)
    assert.ok(noTitle.json().error.includes('标题'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('路由：上传文件按原始文件名导入，临时文件用完就删', async () => {
  const root = await tempCorpus()
  try {
    const { ctx, routes } = hostContext()
    apply(ctx, { corpusRoot: root })
    const handler = routes.get(`${API_PREFIX}/materials/file`)
    const name = '支部主题党日纪实.md'
    const body = '# 支部主题党日纪实\n\n6 月 5 日，支部开展主题党日活动。\n'

    const response = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/file?name=${encodeURIComponent(name)}`,
      headers: {
        'content-type': 'application/octet-stream',
        'x-writing-filename': encodeURIComponent(name),
      },
      body,
    }))
    assert.equal(response.record.status, 200, response.record.body)
    const payload = response.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.report.material.title, '支部主题党日纪实')

    const uploads = join(root, 'runtime', 'uploads')
    const left = existsSync(uploads) ? await readdir(uploads) : []
    assert.deepEqual(left, [], '上传的临时文件不能留在库里')

    // 只做 docx/md/txt：其它格式明确拒绝，不假装转换成功
    const pdf = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/file?name=${encodeURIComponent('通知.pdf')}`,
      headers: { 'x-writing-filename': encodeURIComponent('通知.pdf') },
      body: '%PDF-1.4',
    }))
    assert.equal(pdf.record.status, 415)
    assert.ok(pdf.json().error.includes('docx'))

    // 文件名想跳出目录：只取 basename，且必须是可导入的扩展名
    const traversal = await call(handler, fakeRequest({
      method: 'POST',
      url: `${API_PREFIX}/materials/file`,
      headers: { 'x-writing-filename': encodeURIComponent('../../evil.exe') },
      body: 'MZ',
    }))
    assert.equal(traversal.record.status, 415)

    const wrongMethod = await call(handler, fakeRequest({ url: `${API_PREFIX}/materials/file` }))
    assert.equal(wrongMethod.record.status, 405)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('路由：没有 webServer 的 profile 不注册，也不影响工具', async () => {
  const root = await tempCorpus()
  try {
    const tools = []
    const sections = []
    const ctx = {
      tools: { register: definition => { tools.push(definition); return () => {} } },
      effect(fn) {
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : () => {}
      },
      get(name) {
        if (name === 'systemPrompt') return { section: (section) => { sections.push(section); return () => {} } }
        return undefined
      },
    }
    apply(ctx, { corpusRoot: root })
    assert.ok(tools.length >= 13, '工具照常注册')
    assert.equal(sections.length, 1, '个性化指令仍然进提示词')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
