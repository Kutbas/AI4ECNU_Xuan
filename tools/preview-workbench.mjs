/**
 * 本地预览渲染：把客户端卡片渲染成静态 HTML，便于在浏览器/截图里目视检查
 * （明暗两种主题、三种典型状态），**不启动 DSH 服务、不改任何配置**。
 *
 * 用法：
 *   node tools/preview-workbench.mjs
 * 输出：
 *   docs/screenshots/workbench.html
 *
 * 依赖：packages/writing-assistant/node_modules 下有 react / react-dom（开发期复制，见 .gitignore）。
 * 注意：这是「组件在本地外壳中的渲染」，不是 DSH 真实会话截图；
 * 真实 GUI 集成验收仍需在 EduWork 内完成（见 docs/COMPATIBILITY.md §P0）。
 */

import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const repoRoot = join(import.meta.dirname, '..')
const packageRoot = join(repoRoot, 'packages', 'writing-assistant')
const require = createRequire(pathToFileURL(join(packageRoot, 'lib', 'x.js')).href)

let React
try {
  React = require('react')
  require('react-dom/server')
} catch (error) {
  console.error('缺少 react/react-dom，请先按 packages/writing-assistant/README.md 复制开发依赖')
  throw error
}
const { renderToStaticMarkup } = require('react-dom/server')

// 1) 装载客户端产物（与浏览器一致的 __ModuleLoader__ 契约）
let spec = null
// 面板与 dock 会从 localStorage 读快照，这里给一个最小替身
const snapshotStore = new Map()
globalThis.window = {
  __ModuleLoader__: {
    load(loaded) {
      spec = loaded
    },
  },
  localStorage: {
    getItem: (key) => (snapshotStore.has(key) ? snapshotStore.get(key) : null),
    setItem: (key, value) => snapshotStore.set(key, String(value)),
    removeItem: (key) => snapshotStore.delete(key),
  },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
}
await import(`${pathToFileURL(join(packageRoot, 'lib', 'client.js')).href}?preview=${Date.now()}`)
if (!spec) throw new Error('client.js 未调用 __ModuleLoader__.load')

const api = spec.factory((name) => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return require('react/jsx-runtime')
  throw new Error(`预览环境未提供 ${name}`)
})

// 2) 收集 slot 注册，同时拿到本地化字典；右侧栏服务用一个记录型替身
const dictionaries = {}
const components = {}
const tabTypes = []
const openedTabs = []
api.apply({
  effect: (fn) => fn(),
  locale: {
    register(namespace, dictionary) {
      dictionaries[namespace] = dictionary
      return () => {}
    },
    // 与真实 Host 一样按命名空间绑定，首页这类零参组件才不会退回原始 key
    bind(namespace) {
      const entry = dictionaries[namespace] ?? {}
      const table = entry.zh ?? entry.en ?? {}
      return (key) => table[key] ?? key
    },
  },
  inject(_deps, callback) {
    callback({
      effect: (fn) => fn(),
      sidebarRightTabs: {
        register(definition) {
          tabTypes.push(definition)
          return () => {}
        },
      },
    })
  },
  get(name) {
    // 首页的按钮要真的能判断「界面服务就绪」，这里给替身；点了不真的开会话。
    if (name === 'uiWorkspace') {
      return {
        startSession() { return true },
        openSession() { return true },
      }
    }
    if (name !== 'sidebarRight') return undefined
    return {
      openTabIn(sessionId, kind, options) {
        openedTabs.push({ sessionId, kind, params: options?.params })
      },
      tabsIn: () => [{ id: 'preview-tab', kind: 'writingVerification' }],
    }
  },
  slots: {
    inject: (slot, register) => {
      const { registered, component } = register()
      // 同一个 slot 下按 key 注册了多个组件（tool.call.toolview 有工作台卡片 + 每类工具的流程卡片），
      // 只记 slot 名会被最后注册的那个顶掉——预览便拿流程卡片去渲染工作台的结果，退化成一段原始文本。
      components[slot] = component
      const key = registered && (registered.key ?? registered.id)
      if (key) components[`${slot}#${key}`] = component
    },
    register: (registered, component) => ({ registered, component }),
  },
})
if (!components['tool.call.toolview']) throw new Error('未注册 tool.call.toolview 组件')

// dictionaries[namespace] = { zh, en }
const registered = dictionaries.writingWorkbench ?? Object.values(dictionaries)[0] ?? {}
const dict = registered.zh ?? registered.en ?? {}
const t = (key) => dict[key] ?? key

/** 构造三种典型状态。以下全部是**合成示例数据**，不含任何真实材料。 */
const corpus = { label: '宣传素材库', materials: 3, paragraphs: 42, images: 2, warnings: [] }
const materials = [
  { id: 'S001', title: '示例材料一 · 工作模式总结', category: '工作模式总结', method: 'pattern-case', status: 'example_only', paragraphs: 16, images: 1 },
  { id: 'S002', title: '示例材料二 · 问题导向改革经验', category: '问题导向改革经验', method: 'problem-driven', status: 'example_only', paragraphs: 14, images: 1 },
  { id: 'S003', title: '示例材料三 · 经验案例总结', category: '经验案例总结', method: 'experience-summary', status: 'example_only', paragraphs: 12, images: 0 },
]
const methods = [
  { id: 'pattern-case', name: '模式凝练型', skill: 'ecnu-pattern-case', slots: ['工作思路', '实施内容', '特色做法', '实际成效'], avoid: ['只有零散活动、没有稳定机制'] },
  { id: 'problem-driven', name: '问题导向型', skill: 'ecnu-problem-driven', slots: ['主要问题', '针对性举措', '主要成果'], avoid: ['没有真实困难、只写成绩'] },
  { id: 'experience-summary', name: '经验总结型', skill: 'ecnu-experience-summary', slots: ['建设思路', '特色举措', '育人成效', '案例启示'], avoid: ['实践尚未落地'] },
]
const disclaimer = [
  '检索分数只表示相关性，不是可信度。',
  '方法适合度不等于事实可靠性。',
  '审核通过仅表示程序检查完成，不等于对外发布批准。',
]

const overview = {
  kind: 'writing-workbench', version: 1,
  corpus,
  materials,
  methods,
  task: null,
  guidance: ['先选定素材（material_list / material_search），再让模型推荐写法。', '新建任务：writing_task action=create，再依次 select_sources → select_method。'],
  disclaimer,
}

const reviewing = {
  kind: 'writing-workbench', version: 3,
  session_id: 'preview-dock',
  // 一篇 = 一个会话：dock 上直接列出其他在写的文章，点「打开」跳回那个会话
  tasks: [
    { id: 'T20261101102030-B3M8', title: '写一篇实践育人工作模式总结', status: 'DRAFT_PENDING', session_id: 'preview-other', updated_at: '2026-11-25T09:30:00.000Z' },
    { id: 'T20261028144501-C9Q1', title: '写一篇课程改革经验案例', status: 'REVIEW_REQUIRED', session_id: 'preview-other-2', updated_at: '2026-11-24T16:45:00.000Z' },
  ],
  corpus,
  materials,
  methods,
  task: {
    id: 'T20261102153012-A7K2',
    status: 'REVIEW_REQUIRED',
    request: '写一篇「课程改革」经验材料，投校内简报',
    sources: ['S002'],
    method: 'problem-driven',
    outline: { version: 1, preview: '## 一、主要问题\n## 二、针对性举措\n## 三、主要成果', approved: true },
    draft: {
      version: 2,
      chars: 2184,
      claims: 6,
      // 正文里的 S002:P0009 这类锚点会渲染成可点角标（这一段有冲突项 → 标黄）
      preview: '## 一、主要问题\n\n改革在课程、师资、评价三个环节存在断点（S002:P0009）。\n\n## 二、针对性举措\n\n累计开展联合教研 12 场，覆盖教师 300 人次（S002:P0007）。',
    },
    audit: {
      summary: { claims: 6, supported: 3, partial: 1, unsupported: 1, conflict: 1, needs_external_verification: 0, blocking_issues: 2, warning_issues: 1 },
      issues: [],
    },
    // v0.3.0：右侧栏「待核实条目」的数据源
    verification: {
      total: 3,
      counts: {
        supported: 3,
        conflict: 1,
        unsupported: 1,
        partial: 1,
        needs_external_verification: 0,
        issue: 0,
        blocking_issues: 2,
        warning_issues: 1,
        auto_located: 1,
        uncovered_facts: 0,
      },
      audited_at: '2026-11-26T08:12:00.000Z',
      summary: { claims: 6, supported: 3, partial: 1, unsupported: 1, conflict: 1, needs_external_verification: 0, blocking_issues: 2, warning_issues: 1 },
      claims: 6,
      truncated: false,
      items: [
        {
          id: 'C005',
          support: 'conflict',
          text: '教学资源库于 2024 年建成并投入使用。',
          reason: '时间冲突：主张含 2024年，引用段落含 2023年，须人工裁定，不得自行取舍',
          evidence: '2023 年 12 月，教学资源库完成验收并向全区学校开放。',
          facts_missing: ['2024年'],
          sources: ['S002:P0009'],
          auto_located: false,
        },
        {
          id: 'C003',
          support: 'unsupported',
          text: '三年累计开展联合教研 12 场，覆盖教师 300 人次。',
          reason: '引用段落中查不到以下硬事实：12、300',
          evidence: '',
          facts_missing: ['12', '300'],
          sources: ['S002:P0007'],
          auto_located: true,
        },
        {
          id: 'C004',
          support: 'partial',
          text: '形成 3 个可复制的教学模块，向 12 所学校推广。',
          reason: '部分硬事实未在引用段落中出现：12',
          evidence: '已形成 3 个可复制的教学模块，并在区内推广。',
          facts_missing: ['12'],
          sources: ['S002:P0011'],
          auto_located: false,
        },
      ],
    },
    approved_by: null,
    exports: [],
    history: [],
  },
  guidance: ['处理 2 项阻断问题：「2024年」需人工裁定，「12 场 / 300 人次」需补出处。', '改完重新 draft_save 再 draft_validate，右侧栏会跟着刷新。'],
  disclaimer,
}

function block(state) {
  return {
    kind: 'tool-result',
    callId: 'preview',
    content: [{
      type: 'text',
      text: `工作台\n\n<writing_workbench>\n${JSON.stringify(state)}\n</writing_workbench>`,
    }],
  }
}

const outlining = {
  kind: 'writing-workbench', version: 1,
  corpus,
  materials,
  methods,
  task: {
    id: 'T20261102152140-Q3F9',
    status: 'OUTLINE_APPROVED',
    request: '写一篇「课程改革」经验材料，投校内简报',
    sources: ['S002'],
    method: 'problem-driven',
    outline: {
      version: 2,
      approved: true,
      preview: '## 一、主要问题\n1. 课程衔接存在断点：各学段目标梯度不清，内容重复与倒挂并存。\n2. 师资配备不均衡：专职教师缺口集中在低学段，兼职教师培训覆盖不足。\n\n## 二、针对性举措\n1. 建立“主题引领、全链条衔接”的课程与教学体系。\n2. 组建跨学段教研共同体，按主题开展联合备课。\n3. 建设教学资源库，向全区共享。\n\n## 三、主要成果\n1. 形成 3 个可复制的教学模块。\n2. 累计开展联合教研 12 场，覆盖教师 260 人次。',
    },
    draft: null,
    audit: null,
    approved_by: null,
    exports: [],
    history: [],
  },
  guidance: ['提纲已确认，可以起草：draft_save 传入正文 Markdown。', '起草后立即 draft_validate 核对时间、数字与机构名称。'],
  disclaimer,
}

// 草稿页：正文里的 S002:P0009 这类锚点渲染成可点角标（这一段有待核实项时才标黄）
const citing = JSON.parse(JSON.stringify(reviewing))
delete citing.task.verification
citing.task.status = 'DRAFT_PENDING'
citing.task.audit = { summary: { claims: 6 }, issues: [] }
citing.task.draft.preview = '## 一、主要问题\n\n改革在课程、师资、评价三个环节存在断点（S002:P0009）。\n\n## 二、针对性举措\n\n累计开展联合教研 12 场，覆盖教师 300 人次（S002:P0007）。'
citing.guidance = ['正文里的 S002:P0009 是素材锚点，点开能看到这一段对应的待核实项。']

const variants = [
  { theme: 'light', label: '总览 · 素材页（浅色）', state: overview },
  { theme: 'light', label: '提纲 · 已确认（浅色）', state: outlining },
  { theme: 'light', label: '草稿 · 素材引用角标（浅色）', state: citing },
  { theme: 'light', label: '草稿 · 待核实段的角标标黄（浅色）', state: reviewing, tab: 'draft' },
  { theme: 'dark', label: '审稿 · 待核实条目（深色）', state: reviewing },
]

// dock 与右侧栏面板都从 localStorage 读快照；先按会话写两份
const SNAPSHOT_KEY = 'ecnu-writing-workbench:snapshot'
window.localStorage.setItem(`${SNAPSHOT_KEY}:preview-dock`, JSON.stringify({ at: Date.now(), state: reviewing }))
window.localStorage.setItem(`${SNAPSHOT_KEY}:preview-panel`, JSON.stringify({ at: Date.now(), state: reviewing }))

// 把 React 的 console.error 当作 lint：出现 key 警告等说明组件实现有问题
const reactWarnings = []
const originalError = console.error
console.error = (...args) => { reactWarnings.push(args.map(String).join(' ')) }

const panels = variants.map(({ theme, label, state, tab }) => {
  const props = { block: block(state), t }
  if (tab) props.tab = tab
  const html = renderToStaticMarkup(React.createElement(components['tool.call.toolview#writing_workbench'], props))
  return `
  <section class="panel ${theme}">
    <div class="caption">${label}</div>
    <div class="chat">
      <div class="role">用户</div>
      <div class="bubble">打开写作工作台，看看写到哪了。</div>
      <div class="role">助手 · 调用 <code>writing_workbench</code></div>
      <div class="card">${html}</div>
    </div>
  </section>`
}).join('\n')

// 会话内 dock（带「待核实 3」徽标）与右侧栏面板：同一份快照的两种呈现
const dockHtml = renderToStaticMarkup(React.createElement(components['conversation.input.dock'], {
  sessionId: 'preview-dock',
  useProjection: () => 'ecnu-writing',
  t,
  // 预览里点按钮不真的开新会话，只看入口长什么样
  onNew: () => true,
  onOpenSession: () => true,
}))

const panelHtml = (sessionId, initialPane, extra = {}) => renderToStaticMarkup(React.createElement(components['sidebar.right.pane.tab'], {
  sessionId,
  t,
  ...(initialPane ? { initialPane } : {}),
  ...extra,
  useTabInfo: () => ({ sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane-1', isFloating: false }, tab: { navigation: { params: { focus: 'C005' } } } }),
}))

// 欢迎页：没选会话时中列照原生新会话首屏排（logo + 大字标题 + 副标题 + 五步一行）
const homeState = {
  kind: 'writing-workbench',
  version: 3,
  session_id: 'preview-home',
  corpus,
  materials,
  methods,
  task: null,
  tasks: [
    { id: 'T20261102153012-A7K2', title: '写一篇课程改革经验材料', status: 'REVIEW_REQUIRED', session_id: 'preview-dock', updated_at: '2026-11-26T08:12:00.000Z' },
    { id: 'T20261101102030-B3M8', title: '写一篇实践育人工作模式总结', status: 'DRAFT_PENDING', session_id: 'preview-other', updated_at: '2026-11-25T09:30:00.000Z' },
    { id: 'T20261028144501-C9Q1', title: '写一篇课程改革经验案例', status: 'CREATED', session_id: null, updated_at: '2026-11-24T16:45:00.000Z' },
  ],
  guidance: [],
  disclaimer,
}
window.localStorage.setItem(`${SNAPSHOT_KEY}:preview-home`, JSON.stringify({ at: Date.now(), state: homeState }))
window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ at: Date.now(), state: homeState }))

// 左列的写作会话：预览里给一份和 homeState.tasks 对得上的会话表
const previewSessionList = {
  ids: ['preview-dock', 'preview-other', 'preview-blank'],
  byId: {
    'preview-dock': {
      displayTitle: '写一篇课程改革经验材料',
      blank: false,
      updatedAt: Date.parse('2026-11-26T08:12:00.000Z'),
      projectionValues: { agentPreset: 'ecnu-writing' },
    },
    'preview-other': {
      displayTitle: '写一篇实践育人工作模式总结',
      blank: false,
      updatedAt: Date.parse('2026-11-25T09:30:00.000Z'),
      projectionValues: { agentPreset: 'ecnu-writing' },
    },
    'preview-blank': {
      displayTitle: '新会话',
      blank: true,
      updatedAt: Date.parse('2026-11-27T10:00:00.000Z'),
      projectionValues: { agentPreset: 'ecnu-writing' },
    },
  },
}

// 预览里给一份工作区表：左列按工作区分组（换目录 = 另开一篇）；没有写作会话的目录不展示。
const previewWorkspaceSnapshot = {
  phase: 'ready',
  items: [
    { workspaceId: 'w-corpus', title: '示例目录 A', path: 'D:\\\\Documents\\\\Demo', sessionIds: ['preview-dock', 'preview-other'] },
    { workspaceId: 'w-lab', title: '示例目录 B', path: 'D:\\\\Documents\\\\Demo\\\\示例目录', sessionIds: ['preview-blank'] },
  ],
  archivedSessionIds: [],
}

const homeHtml = () => renderToStaticMarkup(React.createElement(components['main'], {
  sessionList: previewSessionList,
  workspaceSnapshot: previewWorkspaceSnapshot,
  paneSessionId: 'preview-dock',
  // 预览里没有真宿主，给个空的 factory 渲染器，让「添加工作区…」按钮能照真实界面画出来。
  renderFactorySlot: () => null,
}))

// 空白默认进入页（README 头图）：没有任何写作会话、没有任何快照。
// 渲染时临时清掉全局快照，让右侧栏也显示「还没有快照」的默认空态。
const blankSessionList = { ids: [], byId: {} }
const blankWorkspaceSnapshot = { phase: 'ready', items: [], archivedSessionIds: [] }
const blankHtml = () => {
  const saved = snapshotStore.get(SNAPSHOT_KEY)
  snapshotStore.delete(SNAPSHOT_KEY)
  try {
    return renderToStaticMarkup(React.createElement(components['main'], {
      sessionList: blankSessionList,
      workspaceSnapshot: blankWorkspaceSnapshot,
      renderFactorySlot: () => null,
    }))
  } finally {
    if (saved !== undefined) snapshotStore.set(SNAPSHOT_KEY, saved)
  }
}
const blankPanel = `
  <section class="panel light blank-shot">
    <div class="caption">空白默认进入页（没有任何写作会话；README 头图）</div>
    <div class="shell ws-shell">
      <div class="main-col">${blankHtml()}</div>
    </div>
  </section>`

// 素材引用上拉框：静态渲染需要固定一个「已打开」的锚点，所以借用 __ui 里的纯展示组件
const sheetHtml = (sourceId, paragraphId) => renderToStaticMarkup(React.createElement(api.__ui.CiteSheet, {
  open: { sourceId, paragraphId },
  state: reviewing,
  t,
  onClose: () => {},
}))

const homePanels = [
  { theme: 'light', label: '整页工作区 · 左写作会话 / 中欢迎页（照原生首屏）/ 右审查（浅色）' },
  { theme: 'dark', label: '整页工作区 · 同一个页面（深色）' },
].map(({ theme, label }) => `
  <section class="panel ${theme}">
    <div class="caption">${label}</div>
    <div class="shell ws-shell">
      <div class="main-col">${homeHtml()}</div>
    </div>
  </section>`).join('\n')

const sheetPanels = [
  { label: '素材引用上拉框 · 这一段有待核实项（点角标后弹出）', source: 'S002', para: 'P0009' },
  { label: '素材引用上拉框 · 这一段没有待核实项', source: 'S005', para: 'P0012' },
].map(({ label, source, para }) => `
  <section class="panel light">
    <div class="caption">${label}</div>
    <div class="sheetbox">${sheetHtml(source, para)}</div>
  </section>`).join('\n')

const columnPanels = [
  { theme: 'light', label: '右侧栏 · 审查报告（浅色，默认聚焦冲突项）', pane: 'audit' },
  { theme: 'light', label: '右侧栏 · 知识库（浅色，可上传文件 / 粘贴正文）', pane: 'kb', extra: { initialPaste: true } },
  { theme: 'light', label: '右侧栏 · 个性化指令（浅色，写进系统提示词）', pane: 'pref' },
  { theme: 'dark', label: '右侧栏 · 审查报告（深色）', pane: 'audit' },
].map(({ theme, label, pane, extra }) => `
  <section class="panel ${theme}">
    <div class="caption">${label}</div>
    <div class="shell">
      <div class="sidebar-right">${panelHtml('preview-panel', pane, extra)}</div>
    </div>
  </section>`).join('\n')

const dockPanel = `
  <section class="panel light">
    <div class="caption">会话输入框上方的工作台（带「待核实 3」入口）</div>
    <div class="chat">
      <div class="dockwrap">${dockHtml}</div>
      <div class="composer">说说要写什么材料……</div>
    </div>
  </section>`

console.error = originalError
if (reactWarnings.length > 0) {
  console.error(`渲染期出现 ${reactWarnings.length} 条 React 警告：`)
  for (const warning of reactWarnings.slice(0, 5)) console.error('-', warning.slice(0, 400))
  process.exitCode = 1
}

const page = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>写作工作台 · 客户端卡片预览</title>
<style>
  /* 宿主主题变量的浅色取值：预览要能看出插件是不是真的走了 token。 */
  :root {
    --dsw-alias-label-primary: #1f2328;
    --dsw-alias-label-secondary: #5b6270;
    --dsw-alias-label-tertiary: #79808d;
    --dsw-alias-border-l2: #e3e6ec;
    --dsw-alias-border-l3: #d6dae1;
    --dsw-alias-interactive-bg-hover: #eef0f4;
    --dsw-alias-brand-primary: #2f6feb;
    --dsw-specific-sidebar-fill: #f7f8fa;
    --dsw-radius-sm: 6px;
    --dsw-radius-md: 8px;
    --dsw-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  /* 插件自己的样式表：与真实页面注入的是同一份文本。 */
${api.__ui.__styles}
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px;
    font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif;
    background: #f4f5f7; color: #1f2328;
  }
  h1 { font-size: 16px; margin: 0 0 4px; }
  .note { font-size: 12px; color: #6b7280; margin: 0 0 20px; }
  .panels { display: flex; flex-direction: column; gap: 20px; }
  .panel { border-radius: 12px; padding: 16px 18px 20px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  .panel.light { background: #ffffff; }
  .panel.dark { background: #17181c; color: #e6e6e6; }
  .caption { font-size: 12px; margin-bottom: 12px; opacity: .65; letter-spacing: .02em; }
  .chat { display: flex; flex-direction: column; gap: 8px; }
  .role { font-size: 12px; opacity: .6; }
  .role code { font-family: ui-monospace, Consolas, monospace; }
  .bubble, .card { border-radius: 10px; padding: 8px 12px; font-size: 13px; }
  .panel.light .bubble { background: #eef1f6; }
  .panel.dark .bubble { background: #24262c; }
  .panel.light .card { background: #fbfbfd; }
  .panel.dark .card { background: #1d1f24; }
  /* 输入框上方的 dock 与右侧栏列：外壳尽量贴近 EduWork 的观感 */
  .dockwrap { width: 100%; }
  .composer {
    border: 1px solid #d6dbe3; border-radius: 10px; padding: 10px 12px;
    font-size: 13px; color: #8a919c; background: #fff;
  }
  .shell {
    display: flex; justify-content: flex-end; gap: 0;
    border: 1px solid #d9dee6; border-radius: 10px; overflow: hidden;
    background: #f7f8fa; min-height: 420px;
    max-width: 820px; margin-left: auto;
  }
  .panel.dark .shell { border-color: #2b2e35; background: #15161a; }
  .sidebar-right { width: 372px; max-width: 46%; border-left: 1px solid #dfe3ea; background: #fff; }
  .panel.dark .sidebar-right { border-left-color: #2b2e35; background: #1b1c21; }
  .main-col { width: 100%; background: #fff; min-height: 520px; }
  .main-col > [data-writing-workspace] { min-height: 520px; }
  .panel.dark .main-col { --dsw-alias-fill-l2: #2a2d34; }
  /* 整页工作区按真实宽度（1280）排，再整体缩到预览页宽里，避免截图被切成两半 */
  .ws-shell { display: block; max-width: none; margin: 0; background: #fff; }
  .panel.dark .ws-shell { background: #1b1c21; }
  .blank-shot .main-col,
  .blank-shot .main-col > [data-writing-workspace] { min-height: 640px !important; }
  .ws-shell [data-ws-column='sessions'] { width: 244px; }
  .ws-shell [data-ws-column='review'] { width: 280px; }
  .ws-shell .main-col { width: 100%; }
  .ws-shot { width: 100%; }
  .sheetbox { position: relative; height: 360px; overflow: hidden; border: 1px solid #d9dee6; border-radius: 10px; background: #f3f5f8; }
  .sheetbox [data-cite-sheet] { position: absolute !important; inset: 0 !important; }
  .panel.dark .main-col { background: #1b1c21; }
  .panel.dark .main-col { --dsw-alias-label-primary: #e6e6e6; --dsw-alias-label-secondary: #a8adb7; --dsw-alias-label-tertiary: #8b909a; }
  .panel.dark .composer { background: #1d1f24; border-color: #2b2e35; color: #7b828d; }
  .panel.dark { --dsw-alias-label-primary: #e6e6e6; --dsw-alias-label-secondary: #a8adb7; --dsw-alias-label-tertiary: #8b909a; }
  .panel.dark { --dsw-alias-border-l2: #2b2e35; --dsw-alias-border-l3: #33363d; --dsw-alias-bg-layer-2: #23252b; }
  .panel.dark { --dsw-alias-interactive-bg-hover: #2a2d34; }
  .panel.dark { --dsw-specific-sidebar-fill: #16171b; --dsw-alias-bg-layer-1: #1f2126; --dsw-menu-surface-fill: #1f2126; }
</style>
</head>
<body>
  <h1>写作工作台 · 客户端卡片（本地渲染预览）</h1>
  <p class="note">用 packages/writing-assistant/lib/client.js 的真实组件渲染，喂入 writing_workbench 的快照数据；外壳样式为本地模拟，非 DSH 会话原样。</p>
  <div class="panels">${blankPanel}
${homePanels}
${panels}
${dockPanel}
${sheetPanels}
${columnPanels}
  </div>
</body>
</html>
`

const outDir = join(repoRoot, 'docs', 'screenshots')
await mkdir(outDir, { recursive: true })
const outFile = join(outDir, 'workbench.html')
await writeFile(outFile, page, 'utf8')
console.log('已生成', outFile)
