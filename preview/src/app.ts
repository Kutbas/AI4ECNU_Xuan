/**
 * 交互预览入口（TypeScript）：整页完整应用界面 + 顶部流程控制。
 * 预览脚本只负责：装载真实 client.js、桥接宿主替身、主题/宽度切换、热刷新。
 */
import { FLOW_SESSION } from './constants.js'
import { FlowBar, FlowStore } from './flow-ui.js'
import { bootHost } from './host.js'
import { AppShell } from './shell.js'
import type { StaticFlowData } from './flow-types.js'
import type { PreviewHost, ReactRoot } from './types.js'

const React = window.React
const ReactDOM = window.ReactDOM
const h = React.createElement

function mustElement<T extends Element>(id: string): T {
  const node = document.getElementById(id)
  if (!node) throw new Error('预览壳缺少元素 #' + id)
  return node as unknown as T
}

const canvasEl = mustElement<HTMLDivElement>('canvas')
const themeEl = mustElement<HTMLSelectElement>('theme')
const widthEl = mustElement<HTMLSelectElement>('width')
const statusEl = mustElement<HTMLSpanElement>('status')
const errorEl = mustElement<HTMLDivElement>('boot-error')
const flowControlsEl = mustElement<HTMLElement>('flow-controls')

const WIDTHS = ['auto', '1440', '1280', '1024', '768', '390']
const flowStore = new FlowStore(FLOW_SESSION)

let host: PreviewHost | null = null
let root: ReactRoot | null = null
let barRoot: ReactRoot | null = null
let current: { theme: 'light' | 'dark'; width: string } = { theme: 'light', width: 'auto' }

function showError(error: unknown): void {
  errorEl.textContent = '预览加载失败：' + (error instanceof Error && error.stack ? error.stack : String(error))
  errorEl.classList.add('show')
  statusEl.textContent = '加载失败'
  statusEl.classList.add('error')
}

function setStatus(text: string, isError: boolean): void {
  statusEl.textContent = text
  statusEl.classList.toggle('error', Boolean(isError))
}

function applyFrame(): void {
  canvasEl.classList.toggle('theme-dark', current.theme === 'dark')
  canvasEl.classList.toggle('theme-light', current.theme !== 'dark')
  if (current.width === 'auto') {
    canvasEl.classList.remove('width-fixed')
    canvasEl.style.removeProperty('--frame-w')
    canvasEl.style.removeProperty('--frame-max')
  } else {
    canvasEl.classList.add('width-fixed')
    canvasEl.style.setProperty('--frame-w', current.width + 'px')
    canvasEl.style.removeProperty('--frame-max')
  }
  syncHash()
  updateStatus()
}

function syncHash(): void {
  const hash = '#theme=' + encodeURIComponent(current.theme) + '&w=' + encodeURIComponent(current.width)
  history.replaceState(null, '', hash)
}

function updateStatus(): void {
  const prefix = window.__PREVIEW_STATIC__ === true ? '在线演示 · 静态流程快照' : '完整界面 · 真实 client.js · 真实 core 模拟'
  setStatus(prefix + ' · ' + (current.theme === 'dark' ? '深色' : '浅色') + ' · 宽度 ' + (current.width === 'auto' ? '自适应' : current.width), false)
}

/** 静态部署版：用内嵌快照与本地存储替掉 /writing-assistant/api 的写接口。 */
function installStaticBridge(data: StaticFlowData, store: FlowStore): void {
  const nativeFetch = window.fetch.bind(window)
  const prefsKey = 'ecnu-writing-workbench:static-prefs'
  const prefs = data.preferences
  try {
    const savedRaw = localStorage.getItem(prefsKey)
    if (savedRaw) {
      const saved = JSON.parse(savedRaw) as { text?: unknown; updatedAt?: unknown }
      if (typeof saved.text === 'string') {
        prefs.text = saved.text
        prefs.updatedAt = typeof saved.updatedAt === 'number' ? saved.updatedAt : null
      }
    }
  } catch {
    /* 无存储权限时使用构建时默认值。 */
  }
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = (init && init.method) || 'GET'
    if (url.includes('/writing-assistant/api/state')) {
      const snap = store.getSnapshot()
      const state = snap.data ? snap.data.state : data.steps[0]?.state
      return Promise.resolve(json({ ok: true, state }))
    }
    if (url.includes('/writing-assistant/api/preferences')) {
      if (method === 'POST') {
        let text = ''
        try {
          const body = JSON.parse(String((init && init.body) || '{}')) as { text?: unknown }
          if (typeof body.text === 'string') text = body.text
        } catch {
          /* 非法 JSON 按空串处理。 */
        }
        const normalized = text.trim() === '' ? '' : text.replace(/\r\n?/g, '\n').trimEnd() + '\n'
        prefs.text = normalized
        prefs.updatedAt = normalized === '' ? null : Date.now()
        try {
          localStorage.setItem(prefsKey, JSON.stringify({ text: prefs.text, updatedAt: prefs.updatedAt }))
        } catch {
          /* 无存储权限时只影响本次页面会话。 */
        }
        return Promise.resolve(json({ ok: true, text: normalized, path: prefs.path, exists: normalized !== '', updatedAt: prefs.updatedAt }))
      }
      return Promise.resolve(json({ ok: true, text: prefs.text, path: prefs.path, exists: prefs.text !== '', updatedAt: prefs.updatedAt }))
    }
    if (url.includes('/writing-assistant/api/materials/text') || url.includes('/writing-assistant/api/materials/file')) {
      return Promise.resolve(json({ ok: false, error: '在线演示为静态流程快照：素材导入请在本地运行 preview 进行。' }, 400))
    }
    return nativeFetch(input, init)
  }) as typeof fetch

  // 素材正文链接在静态版里指向随包导出的 Markdown 文本，新标签直接打开。
  const rewriteMaterialLinks = (root: ParentNode): void => {
    root.querySelectorAll('a[data-material-link]').forEach((node) => {
      const link = node as HTMLAnchorElement
      const id = link.getAttribute('data-material-link') || ''
      if (!(id in data.documents)) return
      const href = './assets/docs/' + encodeURIComponent(id) + '.md'
      if (link.getAttribute('href') !== href) link.setAttribute('href', href)
    })
  }
  rewriteMaterialLinks(document)
  try {
    const observer = new MutationObserver(() => rewriteMaterialLinks(document))
    observer.observe(document.documentElement, { childList: true, subtree: true })
  } catch {
    /* 没有 MutationObserver 时只在启动时改写一次。 */
  }
}

function readHash(): void {
  const raw = location.hash.replace(/^#/, '')
  if (!raw) return
  const parsed = new URLSearchParams(raw)
  const theme = parsed.get('theme')
  if (theme === 'dark' || theme === 'light') current.theme = theme
  const width = parsed.get('w')
  if (width && WIDTHS.includes(width)) current.width = width
}

function bindEvents(): void {
  themeEl.addEventListener('change', () => {
    current.theme = themeEl.value === 'dark' ? 'dark' : 'light'
    applyFrame()
  })
  widthEl.addEventListener('change', () => {
    current.width = widthEl.value
    applyFrame()
  })
}

function connectLiveReload(): void {
  if (!('EventSource' in window)) return
  try {
    const source = new EventSource('/__events')
    source.addEventListener('change', () => {
      setStatus('检测到文件改动，正在重新加载…', false)
      location.reload()
    })
  } catch {
    /* 热刷新不可用不影响预览 */
  }
}

async function main(): Promise<void> {
  readHash()
  const isStatic = window.__PREVIEW_STATIC__ === true
  if (isStatic) {
    const response = await fetch(new URL('./flow-data.json', import.meta.url))
    const data = await response.json() as StaticFlowData
    installStaticBridge(data, flowStore)
    flowStore.attachStatic(data)
  }
  host = await bootHost({
    onOpenTab: (sessionId, _kind, options) => {
      if (sessionId === FLOW_SESSION) flowStore.setTabParams(options?.params ?? {})
    },
  })
  window.__workbenchPreview = host
  ;(window as unknown as Record<string, unknown>).__workbenchFlow = flowStore
  themeEl.value = current.theme
  widthEl.value = current.width
  applyFrame()
  bindEvents()
  if (!isStatic) await flowStore.refresh()
  canvasEl.dataset.ready = 'true'
  root = ReactDOM.createRoot(canvasEl)
  root.render(h(AppShell, { store: flowStore, host }))
  barRoot = ReactDOM.createRoot(flowControlsEl)
  barRoot.render(h(FlowBar, { store: flowStore }))
  if (!isStatic) connectLiveReload()
}

main().catch(showError)
