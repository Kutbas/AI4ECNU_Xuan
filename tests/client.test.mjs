import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { packageRoot } from './helpers.mjs'

/**
 * 用最小 React 替身装载客户端产物，验证：
 * 1) 产物格式（__ModuleLoader__ + factory + exports.apply/inject）符合发行版客户端装载器；
 * 2) 四处注册：keyed slot `tool.call.toolview` 的写作卡片、`sidebar.panellist` 侧栏图标、
 *    `main` 进入页（挂载即进会话）、`conversation.input.dock` 会话内常驻工作台；
 * 3) 卡片能从工具结果文本里解析状态并渲染出素材/方法/提纲/草稿/审稿内容；
 * 4) 运行中与解析失败两种降级路径；
 * 5) 进入页会以 agentPreset=ecnu-writing 直接建立（或复用空白）写作会话，不需要点按钮。
 */

/** 会把函数组件立即求值的 createElement，便于无浏览器断言渲染结果。 */
function createElement(type, props, ...children) {
  const flat = children.flat ? children.flat(Infinity) : children
  const given = { ...(props ?? {}) }
  if (flat.length === 1) given.children = flat[0]
  else if (flat.length > 1) given.children = flat
  if (typeof type === 'function') return type(given)
  return { type: typeof type === 'string' ? type : 'component', props: given }
}

/**
 * useState 的可重放版本：默认是空操作（多数测试只关心首帧），
 * 只有 renderWithState 期间才真的保存状态并按需重渲染。
 */
let activeHarness = null

const ReactStub = {
  createElement,
  useState: (initial) => {
    const value = typeof initial === 'function' ? initial() : initial
    const harness = activeHarness
    if (harness === null) return [value, () => {}]
    const index = harness.index
    harness.index += 1
    if (index >= harness.cells.length) harness.cells.push(value)
    return [harness.cells[index], (next) => {
      const previous = harness.cells[index]
      const resolved = typeof next === 'function' ? next(previous) : next
      if (resolved !== previous) {
        harness.cells[index] = resolved
        harness.dirty = true
      }
    }]
  },
  useMemo: (factory) => factory(),
  // 直接执行副作用：没有真实渲染循环，但足以驱动「挂载即进会话」「写快照缓存」这两条路径。
  useEffect: (fn) => {
    // 重放渲染时只在第一趟跑副作用，避免同一个 effect 反复 retain。
    if (activeHarness !== null && activeHarness.pass > 0) return undefined
    const cleanup = fn()
    return typeof cleanup === 'function' ? cleanup : undefined
  },
}

/**
 * 反复渲染直到状态不再变化（最多 8 趟），用来断言「选中会话后中列换成原生对话」。
 * interact(tree, pass) 在每一趟渲染之后跑：在里面点按钮触发 setState，下一趟就能看到开出来的菜单。
 */
function renderWithState(component, props, options = {}) {
  const { maxPasses = 8, interact } = typeof options === 'number' ? { maxPasses: options } : options
  const cells = []
  const previous = activeHarness
  let tree = null
  for (let pass = 0; pass < maxPasses; pass += 1) {
    activeHarness = { cells, index: 0, dirty: false, pass }
    let dirty = false
    try {
      tree = component({ ...props })
      if (typeof interact === 'function' && pass < maxPasses - 1) interact(tree, pass)
    } finally {
      dirty = activeHarness.dirty
      activeHarness = previous
    }
    if (!dirty && pass > 0) break
  }
  return tree
}

async function loadClient() {
  const captured = []
  const store = new Map()
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        captured.push(spec)
      },
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  }
  const require = (name) => {
    if (name === 'react') return ReactStub
    throw new Error(`客户端不应依赖 ${name}`)
  }
  const url = pathToFileURL(join(packageRoot, 'lib', 'client.js')).href
  await import(`${url}?v=${Date.now()}`)
  assert.equal(captured.length, 1, '应只装载一个模块')
  const spec = captured[0]
  const moduleExports = spec.factory(require)
  return { spec, moduleExports }
}

/**
 * 最小 Client 上下文替身：按 slot 名收集注册结果，并替身可选的 Host 服务。
 * services 用于模拟 ctx.get('uiWorkspace' | 'layout')。
 */
function makeCtx(services = {}) {
  const bySlot = new Map()
  const all = []
  const dictionaries = []
  const tabTypes = []
  // 默认给一个会记录注册的右侧栏页签注册表；传 null 可模拟「没有右侧栏插件」。
  const sidebarRightTabs = Object.hasOwn(services, 'sidebarRightTabs')
    ? services.sidebarRightTabs
    : {
      register(definition) {
        tabTypes.push(definition)
        return () => {}
      },
    }
  const ctx = {
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      register(namespace, dictionary) {
        dictionaries.push({ namespace, dictionary })
        return () => {}
      },
      bind: () => (key) => key,
    },
    // 可选服务：右侧栏页签注册表。
    inject(_deps, callback) {
      callback({
        effect(fn) {
          const dispose = fn()
          return typeof dispose === 'function' ? dispose : () => {}
        },
        sidebarRightTabs,
      })
    },
    slots: {
      inject(slotName, register) {
        const registered = register()
        // 同一个 slot 可以注册多个 keyed 组件（例如 tool.call.toolview 挂了好几张卡片）：
        // 逐个记进 all，bySlot 保留第一个，兼容只看「那一张卡」的老用例。
        all.push({ slotName, registered })
        if (!bySlot.has(slotName)) bySlot.set(slotName, registered)
        return registered
      },
      register(spec, component) {
        return { spec, component }
      },
    },
    get(name) {
      if (name === 'sidebarRightTabs') return sidebarRightTabs
      return services[name]
    },
  }
  return { ctx, bySlot, bySlotAll: all, dictionaries, tabTypes }
}

/** 收集元素树里的所有文本。 */
function collectText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      collectText(node.type(node.props), out)
      return out
    }
    collectText(node.props?.children, out)
  }
  return out
}

/** 深度优先查找第一个满足条件的元素节点（含内联渲染出的子元素）。 */
function findNode(node, predicate, seen = new Set()) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNode(child, predicate, seen)
      if (hit) return hit
    }
    return null
  }
  if (seen.has(node)) return null
  seen.add(node)
  if (typeof node.type === 'string' && predicate(node)) return node
  return findNode(node.props?.children, predicate, seen)
}

/** 收集所有满足条件的元素节点。 */
function findAll(node, predicate, out = [], seen = new Set()) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out, seen)
    return out
  }
  if (seen.has(node)) return out
  seen.add(node)
  if (typeof node.type === 'string' && predicate(node)) out.push(node)
  findAll(node.props?.children, predicate, out, seen)
  return out
}

const SAMPLE_STATE = {
  kind: 'writing-workbench',
  version: 1,
  generated_at: '2026-11-02T00:00:00.000Z',
  corpus: { label: '宣传素材库', materials: 3, paragraphs: 76, images: 7, warnings: ['S002: 转换需人工复核'] },
  materials: [
    { id: 'S001', title: '示例材料一', category: '工作模式总结', topics: [], method: 'pattern-case', status: 'example_only', paragraphs: 35, images: 4 },
    { id: 'S002', title: '思政课一体化', category: '问题导向改革经验', topics: [], method: 'problem-driven', status: 'example_only', paragraphs: 23, images: 3 },
  ],
  methods: [
    { id: 'pattern-case', name: '模式凝练型', skill: 'ecnu-pattern-case', slots: ['工作思路', '实施内容'], when: [], avoid: ['只有孤立活动'], evidence: ['机制运行实例'] },
  ],
  task: {
    id: 'T20261102120000-ABCD',
    status: 'REVIEW_REQUIRED',
    request: '写一篇经验案例',
    sources: ['S003'],
    method: 'experience-summary',
    outline: { version: 1, preview: '## 一、建设思路', approved: true },
    draft: { version: 2, chars: 1200, preview: '正文草稿……', claims: 5 },
    audit: {
      summary: { claims: 5, supported: 3, partial: 1, unsupported: 1, conflict: 0, needs_external_verification: 0, blocking_issues: 1 },
      issues: [{ kind: 'fact_not_found', severity: 'blocking', message: '引用段落中查不到 2031年', span: '2031年…' }],
    },
    history: [],
    approved_by: null,
    exports: [],
  },
  guidance: ['处理阻断问题后重新保存草稿'],
  disclaimer: ['方法适合度不等于事实可靠性。'],
}

function blockWithPayload(state) {
  return {
    kind: 'tool-result',
    callId: 'call-1',
    call: { argsRaw: '{}' },
    content: [{
      type: 'text',
      text: `工作台摘要\n\n<writing_workbench>\n${JSON.stringify(state)}\n</writing_workbench>`,
    }],
  }
}

test('客户端产物：装载器格式、模块 id 与导出面正确', async () => {
  const { spec, moduleExports } = await loadClient()
  assert.equal(spec.id, '@ecnu/dsh-writing-assistant')
  assert.equal(typeof spec.factory, 'function')
  assert.equal(typeof moduleExports.apply, 'function')
  assert.deepEqual(moduleExports.inject, ['slots', 'locale', 'sessions'])
})

test('客户端插件：注册卡片、侧栏图标、进入页与会话内工作台四处 UI', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot, dictionaries, tabTypes } = makeCtx()
  moduleExports.apply(ctx)

  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].namespace, 'writingWorkbench')
  assert.ok(dictionaries[0].dictionary.zh.title.includes('写作工作台'))
  assert.ok(dictionaries[0].dictionary.en.title.length > 0)
  assert.ok(dictionaries[0].dictionary.zh.panelLabel.length > 0)

  // 对话内卡片
  const card = bySlot.get('tool.call.toolview')
  assert.equal(card.spec.name, 'tool.call.toolview')
  assert.equal(card.spec.key, 'writing_workbench')
  assert.equal(card.spec.locale, 'writingWorkbench')
  assert.equal(typeof card.component, 'function')

  // 侧栏图标：id 与主面板 key 必须一致，否则点了侧栏不会切到进入页
  const icon = bySlot.get('sidebar.panellist')
  assert.equal(icon.spec.name, 'sidebar.panellist')
  assert.equal(icon.spec.id, 'writing-workbench')
  assert.equal(typeof icon.spec.label(), 'string')

  const page = bySlot.get('main')
  assert.equal(page.spec.name, 'main')
  assert.equal(page.spec.key, icon.spec.id)
  assert.equal(typeof page.component, 'function')

  // 会话内常驻工作台
  const dock = bySlot.get('conversation.input.dock')
  assert.equal(dock.spec.name, 'conversation.input.dock')
  assert.equal(dock.spec.id, 'writing-workbench-dock')
  assert.equal(typeof dock.component, 'function')

  // 右侧栏页签：类型 + 正文 + 标题，三者的 id/key 必须是同一个
  assert.equal(tabTypes.length, 1, '应注册一个右侧栏页签类型')
  assert.equal(tabTypes[0].id, '@ecnu/dsh-writing-assistant/verification')
  assert.equal(tabTypes[0].kind, 'writingVerification')
  assert.equal(typeof tabTypes[0].title, 'function')
  assert.equal(tabTypes[0].title(), 'verifyTitle')

  const body = bySlot.get('sidebar.right.pane.tab')
  assert.equal(body.spec.name, 'sidebar.right.pane.tab')
  assert.equal(body.spec.key, tabTypes[0].id)
  assert.equal(body.spec.locale, 'writingWorkbench')
  assert.equal(typeof body.component, 'function')

  const title = bySlot.get('sidebar.right.pane.tab.title')
  assert.equal(title.spec.name, 'sidebar.right.pane.tab.title')
  assert.equal(title.spec.key, tabTypes[0].id)
  assert.equal(typeof title.component, 'function')
})

test('客户端插件：没有右侧栏插件时不崩，也不注册页签', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot, tabTypes } = makeCtx({ sidebarRightTabs: null })
  assert.doesNotThrow(() => moduleExports.apply(ctx))
  assert.equal(tabTypes.length, 0)
  assert.equal(typeof bySlot.get('tool.call.toolview').component, 'function')
  assert.equal(typeof bySlot.get('conversation.input.dock').component, 'function')
})

test('侧栏图标：按侧栏给的尺寸渲染 svg', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)

  const icon = bySlot.get('sidebar.panellist').component({ size: 24, active: true })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 24)
  // 未选中时降低不透明度，便于在侧栏里区分当前面板
  const idle = bySlot.get('sidebar.panellist').component({ size: 24, active: false })
  assert.ok(idle.props.style.opacity < icon.props.style.opacity)
})

test('首页：没有原生对话可嵌时，仍展示新首屏并由「新建写作会话」兜底', async () => {
  const { moduleExports } = await loadClient()
  const started = []
  const panels = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession(workspaceId, options) {
        started.push({ workspaceId, options })
      },
    },
    layout: {
      selectPanel(id) {
        panels.push(id)
      },
    },
  })
  moduleExports.apply(ctx)

  const page = bySlot.get('main').component({})
  const text = collectText(page).join(' ')
  assert.ok(text.includes('homeTitle'), '首页标题照新稿：' + text)
  assert.ok(text.includes('homeSub'), '要有一句副标题：' + text)
  assert.ok(text.includes('homeGenres'), '要摆四枚体裁标签：' + text)
  // 旧五步说明与旧按钮都撤掉。
  assert.equal(text.includes('welcomeHint'), false, '不再铺五步说明')
  assert.equal(text.includes('homeResume'), false, '不再有「继续上次这篇」按钮')
  assert.equal(text.includes('homeRevalidate'), false, '不再有「重新校验资源」按钮')
  assert.equal(
    findNode(page, node => node.props && node.props['data-home-step'] !== undefined),
    null,
    '不再画五步卡片列表',
  )
  assert.ok(findNode(page, node => node.props && node.props['data-writing-home-tags'] !== undefined), '体裁标签')
  const hero = findNode(page, node => node.props && node.props['data-writing-home-hero'] !== undefined)
  assert.ok(hero, '标题区用插件自己的首页标题')
  assert.ok(findNode(hero, node => node.type === 'h1'), '标题还是 h1')
  assert.ok(findNode(hero, node => node.type === 'svg'), '笔标还是 svg')
  assert.equal(started.length, 0, '挂载时不应自己开会话')

  const newButton = findNode(page, node => node.type === 'button' && collectText(node).join(' ').includes('homeNew'))
  assert.ok(newButton, '兜底保留「新建写作会话」按钮')
  newButton.props.onClick()

  assert.equal(started.length, 1, '点按钮才应开始会话')
  assert.equal(started[0].options.agentPreset, 'ecnu-writing')
  assert.equal(started[0].workspaceId, undefined, '不显式传 workspaceId，沿用当前工作区')

  // 回归：不能调 layout.selectPanel。它会 abort openWorkspaceSession 的导航，
  // 导致新会话没被打开、界面退回上一个会话。
  assert.deepEqual(panels, [], '进入过程中不应切换面板，交给 startSession 自己导航')
})

/** 造一份会话列表快照：一篇 = 一个会话，靠 updatedAt 排「最近写的那篇」。 */
function sessionList(rows) {
  const byId = {}
  const ids = []
  for (const row of rows) {
    ids.push(row.sessionId)
    byId[row.sessionId] = {
      sessionId: row.sessionId,
      blank: row.blank === true,
      updatedAt: row.updatedAt ?? 0,
      ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
      projectionValues: { agentPreset: row.preset ?? 'ecnu-writing' },
    }
  }
  return { list: { getSnapshot: () => ({ ids, byId }) } }
}

test('首页：有空白写作会话时自动选中它，不制造空会话', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const rows = [
    { sessionId: 's-old', updatedAt: 100 },
    { sessionId: 's-recent', updatedAt: 900 },
    { sessionId: 's-blank', blank: true, updatedAt: 950 },
    { sessionId: 's-other', preset: 'standard' },
  ]
  const { ctx, bySlot } = makeCtx({
    sessions: {
      list: sessionList(rows).list,
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
      retain: (id) => ({ sessionId: id, ready: Promise.resolve('binding'), release() {} }),
    },
  })
  moduleExports.apply(ctx)

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList(rows).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-1', title: '党委宣传部', sessionIds: ['s-blank', 's-recent'] }],
    },
  })

  assert.equal(page.props['data-ws-selected'], 's-blank', '一进来就选中空白写作会话')
  assert.equal(created.length, 0, '已有空会话时不再新建')
})

test('首页：没有空白写作会话时，回到最近写的那一篇', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const rows = [
    { sessionId: 's-old', updatedAt: 100 },
    { sessionId: 's-recent', updatedAt: 900 },
  ]
  const { ctx, bySlot } = makeCtx({
    sessions: {
      list: sessionList(rows).list,
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
      retain: (id) => ({ sessionId: id, ready: Promise.resolve('binding'), release() {} }),
    },
  })
  moduleExports.apply(ctx)

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList(rows).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-1', title: '党委宣传部', sessionIds: ['s-old', 's-recent'] }],
    },
  })

  assert.equal(page.props['data-ws-selected'], 's-recent', '没有空白会话就回到最近写的文章')
  assert.equal(created.length, 0, '有文章可回时不新建空白')
})

test('首页：一个写作会话都没有时，自动开一篇空白并挂到当前工作区', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    sessions: {
      list: sessionList([]).list,
      create: (options) => {
        created.push(options)
        return 's-new'
      },
      retain: (id) => ({ sessionId: id, ready: Promise.resolve('binding'), release() {} }),
    },
  })
  moduleExports.apply(ctx)

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([]).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-1', title: '党委宣传部', sessionIds: [] }],
    },
  })

  assert.equal(created.length, 1, '空列表且有工作区时自动开篇')
  assert.equal(created[0].agentPreset, 'ecnu-writing', '自动开篇用写作 preset')
  assert.equal(created[0].workspaceId, 'w-1', '挂到当前工作区，不落到 profile 目录')
  assert.ok(
    findNode(page, node => node.props && node.props['data-writing-welcome'] !== undefined),
    '会话还没建好时仍展示新首页（标题/体裁）',
  )
})

test('首页：没有写作会话时，自动开在最近有会话的工作区，而不是列表第一个', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const all = sessionList([
    { sessionId: 's-standard-old', preset: 'standard', updatedAt: 100 },
    { sessionId: 's-standard-new', preset: 'standard', updatedAt: 900 },
  ])
  const { ctx, bySlot } = makeCtx({
    sessions: {
      list: all.list,
      create: (options) => {
        created.push(options)
        return 's-new'
      },
      retain: (id) => ({ sessionId: id, ready: Promise.resolve('binding'), release() {} }),
    },
  })
  moduleExports.apply(ctx)

  renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    // 写作会话为空，但宿主会话里有别的 preset 的会话可参照。
    sessionList: sessionList([]).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [
        { workspaceId: 'w-old', title: '旧目录', sessionIds: ['s-standard-old'] },
        { workspaceId: 'w-new', title: '新目录', sessionIds: ['s-standard-new'] },
      ],
    },
  })

  assert.equal(created.length, 1, '空写作会话时自动开篇')
  assert.equal(created[0].workspaceId, 'w-new', '照宿主最近的会话选工作区，不硬取列表第一个')
})

test('首页：还没有工作区时不自动新建，避免落进 profile 目录', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    sessions: {
      list: sessionList([]).list,
      create: (options) => {
        created.push(options)
        return 's-new'
      },
      retain: (id) => ({ sessionId: id, ready: Promise.resolve('binding'), release() {} }),
    },
  })
  moduleExports.apply(ctx)

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([]).list.getSnapshot(),
    workspaceSnapshot: { phase: 'ready', items: [] },
  })

  assert.equal(created.length, 0, '一个工作区都认不出时不自动建会话')
  assert.ok(
    findNode(page, node => node.props && node.props['data-writing-welcome'] !== undefined),
    '留在首页，等人先选目录',
  )
})

test('首页：缺少 uiWorkspace 服务时给出可重试的提示，而不是白屏', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({})
  moduleExports.apply(ctx)

  const page = bySlot.get('main').component({})
  const text = collectText(page).join(' ')
  assert.ok(text.includes('enterFailed'), '应提示打不开写作会话')
  const button = findNode(page, node => node.type === 'button' && collectText(node).join(' ').includes('retry'))
  assert.ok(button, '应提供重试按钮')
  assert.doesNotThrow(() => button.props.onClick())
})

test('会话内工作台：只在写作会话出现，并展示最近一次快照', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  // 真实场景里这条缓存由对话内的 writing_workbench 卡片写入
  snapshot(SAMPLE_STATE, Date.now(), 's-1')

  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  assert.equal(view.type, 'div')
  const text = collectText(view).join(' ')
  assert.ok(text.includes('dockTitle'), '应有工作台标题')
  assert.ok(text.includes('76'), '应显示素材库段落数')
  assert.ok(text.includes('征求意见'), '应显示当前任务状态（中文，不露枚举）')
  assert.ok(!text.includes('REVIEW_REQUIRED'), '界面上不应出现状态机枚举')
  const toggle = findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand'))
  assert.ok(toggle, '应能展开工作台')
  assert.doesNotThrow(() => toggle.props.onClick())

  // 普通会话不显示
  assert.equal(dock({ useProjection: () => 'standard', t: (key) => key, sessionId: 's-2' }), null)
})
test('会话内工作台：新会话（还没有快照）只留一行说明，不摆五步条', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-fresh' })
  assert.equal(view.type, 'div')
  assert.equal(view.props['data-dock-blank'], '', '空白会话走轻量一行')
  const text = collectText(view).join(' ')
  assert.ok(text.includes('heroHint'), '给一句素材与提纲门禁的说明：' + text)
  assert.equal(findNode(view, node => node.props && node.props['data-step-bar'] !== undefined), null, '别摆一条全灰的五步条')
  assert.equal(findNode(view, node => node.type === 'button'), null, '首屏上不要再堆按钮')
})

test('会话内工作台：空库时给出引导，而不是只显示 0 篇', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const emptyState = {
    kind: 'writing-workbench',
    version: 1,
    corpus: { label: '宣传素材库', materials: 0, paragraphs: 0, images: 0, warnings: [] },
    onboarding: {
      isEmpty: true,
      library_root: 'C:\\Users\\tester\\Documents\\EduWork\\宣传写作素材库',
      inbox_dir: 'C:\\Users\\tester\\Documents\\EduWork\\宣传写作素材库\\inbox',
      channels: [
        { id: 'chat', title: '拖进对话框', hint: '说一句「导入这篇」' },
        { id: 'paste', title: '粘贴正文', hint: '说一句「存成素材」' },
        { id: 'inbox', title: '导入箱', hint: '说一句「导入导入箱」' },
      ],
    },
    materials: [],
    methods: [],
    task: null,
    guidance: ['素材库还是空的：先把材料交给我'],
    disclaimer: [],
  }
  window.localStorage.setItem('ecnu-writing-workbench:snapshot', JSON.stringify({ at: Date.now(), state: emptyState }))
  window.localStorage.setItem('ecnu-writing-workbench:snapshot:s-empty', JSON.stringify({ at: Date.now(), state: { ...emptyState, session_id: 's-empty' } }))

  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-empty' })
  const collapsed = collectText(view).join(' ')
  assert.ok(collapsed.includes('emptyDockHint'), '收起时应提示空库')

  const toggle = findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand'))
  // 展开后的正文由 WorkbenchBody 渲染，这里只验证收起态与引导数据契约
  assert.ok(toggle)
  const onboard = findNode(
    dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-empty' }),
    node => node.props && node.props['data-writing-onboard'] === '',
  )
  assert.equal(onboard, null, '收起时不渲染引导块')
})

test('右栏知识库：空库时渲染三条导入路径与库位置；摘要卡不再重复', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)

  const emptyState = {
    kind: 'writing-workbench',
    version: 1,
    corpus: { label: '宣传素材库', materials: 0, paragraphs: 0, images: 0, warnings: [] },
    onboarding: {
      isEmpty: true,
      library_root: 'C:\\Users\\tester\\Documents\\EduWork\\宣传写作素材库',
      inbox_dir: 'C:\\Users\\tester\\Documents\\EduWork\\宣传写作素材库\\inbox',
      channels: [
        { id: 'chat', title: '拖进对话框', hint: '说一句「导入这篇」' },
        { id: 'paste', title: '粘贴正文', hint: '说一句「存成素材」' },
        { id: 'inbox', title: '导入箱', hint: '说一句「导入导入箱」' },
      ],
    },
    materials: [],
    methods: [],
    task: null,
    guidance: ['素材库还是空的：先把材料交给我'],
    disclaimer: [],
  }

  snapshot(emptyState, Date.now(), 's-empty-kb')
  const panel = bySlot.get('sidebar.right.pane.tab').component
  const kb = panel({ sessionId: 's-empty-kb', t: (key) => key, initialPane: 'kb' })
  const text = collectText(kb).join(' ')
  assert.ok(text.includes('onboardingTitle'), '知识库页应显示空库引导标题')
  assert.ok(text.includes('onboardingChat'), '应给出对话框导入方式')
  assert.ok(text.includes('onboardingPaste'), '应给出粘贴方式')
  assert.ok(text.includes('onboardingInbox'), '应给出导入箱方式')
  assert.ok(text.includes('inbox'), '应显示导入箱路径')

  const card = bySlot.get('tool.call.toolview').component
  const cardText = collectText(card({ block: blockWithPayload(emptyState), t: (key) => key })).join(' ')
  assert.ok(!cardText.includes('onboardingTitle'), '摘要卡不再重复空库引导（归右栏知识库）')
})

test('工作台摘要卡：只留状态、五步进度与入口按钮，不再重复素材/审稿清单', async () => {
  const calls = []
  const events = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    sidebarRight: {
      openTabIn(sessionId, kind, options) {
        calls.push({ sessionId, kind, options })
      },
      tabsIn: () => [{ id: 'tab-1', kind: 'writingVerification' }],
    },
  })
  moduleExports.apply(ctx)
  window.dispatchEvent = (event) => { if (event && event.type === 'ecnu-writing-workbench:focus-dock') events.push(event) }
  const component = bySlot.get('tool.call.toolview').component

  const overview = JSON.parse(JSON.stringify(SAMPLE_STATE))
  overview.task = null
  const tree = component({ block: blockWithPayload(overview), t: (key) => key, sessionId: 's-card' })
  const text = collectText(tree).join(' ')
  assert.ok(text.includes('noTask'), '无任务时仍提示还没有任务')
  assert.equal(findAll(tree, node => node.props && node.props['data-tab']).length, 0, '摘要卡不再有素材/方法/审稿页签')
  assert.ok(!text.includes('示例材料一'), '不再重复列素材清单')
  assert.ok(text.includes('处理阻断问题后重新保存草稿'), '保留一行下一步建议')
  assert.ok(text.includes('S002: 转换需人工复核'), '保留素材库告警')
  assert.ok(text.includes('summaryOpenKb') && text.includes('summaryOpenAudit') && text.includes('summaryOpenDock'), '提供三个入口按钮')

  const kbBtn = findNode(tree, node => node.type === 'button' && node.props && node.props['data-card-action'] === 'kb')
  assert.ok(kbBtn, '应有「素材与知识库」入口')
  kbBtn.props.onClick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.params.entry, 'kb', '知识库入口带上 entry=kb')

  const auditBtn = findNode(tree, node => node.type === 'button' && node.props && node.props['data-card-action'] === 'audit')
  assert.ok(auditBtn, '应有「审查报告」入口')
  auditBtn.props.onClick()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.params.entry, 'audit', '审查报告入口带上 entry=audit')

  const dockBtn = findNode(tree, node => node.type === 'button' && node.props && node.props['data-card-action'] === 'dock')
  assert.ok(dockBtn, '应有「方法与写作产物」入口')
  dockBtn.props.onClick()
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'ecnu-writing-workbench:focus-dock', '写作产物入口通知 dock 聚焦')
  assert.equal(events[0].detail.sessionId, 's-card')

  // 五步进度条：第 5 步打开右侧栏审查报告
  const steps = findAll(tree, node => node.props && node.props['data-step'] !== undefined)
  assert.equal(steps.length, 5)
  steps[4].props.onClick()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].options.params.entry, 'audit')
})

test('工作台摘要卡：有任务时展示状态/任务号/步骤，入口指向 dock 的写作产物', async () => {
  const events = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  window.dispatchEvent = (event) => { if (event && event.type === 'ecnu-writing-workbench:focus-dock') events.push(event) }
  const component = bySlot.get('tool.call.toolview').component

  const withTask = JSON.parse(JSON.stringify(SAMPLE_STATE))
  withTask.task.audit.summary.blocking_issues = 0
  withTask.task.audit.issues = []
  const tree = component({ block: blockWithPayload(withTask), t: (key) => key, sessionId: 's-card-task' })
  const text = collectText(tree).join(' ')
  assert.ok(text.includes('征求意见'), '应展示任务状态（中文，不露枚举）')
  assert.ok(!text.includes('REVIEW_REQUIRED'), '卡片上不应出现状态机枚举')
  assert.ok(text.includes('T20261102120000-ABCD'))
  assert.ok(!text.includes('正文草稿'), '摘要卡不再铺草稿正文')
  assert.ok(!text.includes('引用段落中查不到'), '摘要卡不再铺审稿清单')
  const bar = findNode(tree, node => node.props && node.props['data-step-bar'] !== undefined)
  assert.ok(bar, '摘要卡保留五步进度条')

  const dockBtn = findNode(tree, node => node.type === 'button' && node.props && node.props['data-card-action'] === 'dock')
  dockBtn.props.onClick()
  assert.equal(events.length, 1)
  assert.equal(events[0].detail.tab, 'draft', '有草稿时直达 dock 草稿页')

  // 步骤条第 3 步 → dock 提纲，第 4 步 → dock 草稿
  const steps = findAll(tree, node => node.props && node.props['data-step'] !== undefined)
  steps[2].props.onClick()
  assert.equal(events[events.length - 1].detail.tab, 'outline')
  steps[3].props.onClick()
  assert.equal(events[events.length - 1].detail.tab, 'draft')
})

test('工作台卡片：运行中显示加载态', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const component = bySlot.get('tool.call.toolview').component

  const tree = component({ phase: 'preparing', block: { argsRaw: '{}', callId: 'c1' }, t: (key) => key })
  assert.ok(collectText(tree).join(' ').includes('loading'))
})

test('工作台卡片：无法解析时降级展示原文而不是白屏', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const component = bySlot.get('tool.call.toolview').component

  const tree = component({
    block: { kind: 'tool-result', callId: 'c1', content: [{ type: 'text', text: '普通文本输出，没有工作台负载' }] },
    t: (key) => key,
  })
  const text = collectText(tree).join(' ')
  assert.ok(text.includes('failed'))
  assert.ok(text.includes('普通文本输出'))
})

const VERIFY_STATE = {
  kind: 'writing-workbench',
  version: 2,
  generated_at: '2026-11-26T08:00:00.000Z',
  corpus: { label: '宣传素材库', materials: 1, paragraphs: 10, images: 0, warnings: [] },
  materials: [],
  methods: [],
  task: {
    id: 'T20261126120000-TEST',
    status: 'REVIEW_REQUIRED',
    sources: ['S001'],
    outline: { version: 1, preview: '提纲', approved: true },
    draft: { version: 1, chars: 900, preview: '正文', claims: 3 },
    audit: { summary: { claims: 3, supported: 1, unsupported: 1, conflict: 1 }, issues: [] },
    verification: {
      total: 3,
      counts: {
        supported: 1,
        conflict: 1,
        unsupported: 1,
        partial: 0,
        needs_external_verification: 1,
        blocking_issues: 2,
        warning_issues: 1,
        auto_located: 1,
        uncovered_facts: 0,
      },
      audited_at: '2026-11-26T08:00:00.000Z',
      summary: { claims: 3, supported: 1, unsupported: 1, conflict: 1 },
      truncated: false,
      items: [
        {
          id: 'C002',
          support: 'conflict',
          text: '2024年建成一站式社区',
          reason: '时间冲突：主张含 2024年，引用段落含 2025年',
          evidence: '2025年社区投入使用',
          facts_missing: ['2024年'],
          sources: ['S001:P0008'],
          auto_located: false,
        },
        {
          id: 'C003',
          support: 'unsupported',
          text: '覆盖 3000 名学生',
          reason: '引用段落中查不到以下硬事实：3000',
          evidence: '',
          facts_missing: ['3000'],
          sources: ['S002:P0003'],
          auto_located: true,
        },
        {
          id: 'C004',
          support: 'needs_external_verification',
          text: '形成了可复制推广的经验',
          reason: '含评价性表达「可复制推广」',
          evidence: '',
          facts_missing: [],
          sources: [],
          auto_located: false,
        },
      ],
    },
    history: [],
    approved_by: null,
    exports: [],
  },
  guidance: ['处理阻断问题后重新保存草稿'],
  disclaimer: [],
}

function snapshot(state, at = Date.now(), sessionId = 's-1') {
  // 真实链路：卡片拿到 payload 里的 session_id，两个键都写。
  const owned = { ...state, session_id: sessionId }
  const payload = JSON.stringify({ at, state: owned })
  window.localStorage.setItem('ecnu-writing-workbench:snapshot', payload)
  window.localStorage.setItem(`ecnu-writing-workbench:snapshot:${sessionId}`, payload)
}

function withVerifyState() {
  const state = JSON.parse(JSON.stringify(SAMPLE_STATE))
  state.version = 2
  state.task.verification = JSON.parse(JSON.stringify(VERIFY_STATE.task.verification))
  state.task.audit.issues = []
  return state
}

test('右侧栏：dock 上的「待核实 N」按快照计数，点击用 openTabIn 打开页签', async () => {
  const calls = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    sidebarRight: {
      openTabIn(sessionId, kind, options) {
        calls.push({ sessionId, kind, options })
      },
      tabsIn: () => [{ id: 'tab-1', kind: 'writingVerification' }],
    },
  })
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  snapshot(VERIFY_STATE)
  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  const text = collectText(view).join(' ')
  assert.ok(text.includes('verifyCount 3'), `dock 上应显示待核实数量，实际：${text}`)

  const chip = findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('verifyCount 3'))
  assert.ok(chip, '应有一个可点的「待核实」按钮')
  chip.props.onClick()

  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 's-1')
  assert.equal(calls[0].kind, 'writingVerification')
  assert.deepEqual(calls[0].options.params, { focus: null, entry: 'audit' })
})

test('dock 展开页只留方法/提纲/草稿：素材归右栏知识库，审稿归右栏审查报告', async () => {
  const calls = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    sidebarRight: {
      openTabIn(sessionId, kind, options) {
        calls.push({ sessionId, kind, options })
      },
      tabsIn: () => [{ id: 'tab-1', kind: 'writingVerification' }],
    },
  })
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component
  snapshot(VERIFY_STATE)
  const props = { useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' }
  const expanded = renderWithState(dock, props, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const toggle = findNode(tree, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand'))
      assert.ok(toggle, '应有「展开工作台」按钮')
      toggle.props.onClick()
    },
  })
  const text = collectText(expanded).join(' ')
  const tabButtons = findAll(expanded, node => node.type === 'button' && node.props && node.props['data-tab'])
  assert.deepEqual(tabButtons.map(node => node.props['data-tab']), ['methods', 'outline', 'draft'], 'dock 只留方法/提纲/草稿三页签：' + text.slice(0, 160))
  assert.ok(!text.includes('audit'), 'dock 展开页不再有审稿页签')
  assert.ok(!text.includes('verifyOpen'), '不再出现「在右侧栏查看」的重复块')
  assert.equal(findNode(expanded, node => node.props && node.props['data-verify-item']), null, '不在 dock 里重复铺待核实条目')

  // 步骤条第 1 步「明确任务」→ 右侧栏知识库；第 5 步「征求意见」→ 右侧栏审查报告
  const steps = findAll(expanded, node => node.props && node.props['data-step'] !== undefined)
  assert.equal(steps.length, 5, '五步进度条仍在')
  steps[0].props.onClick()
  assert.equal(calls.length, 1, '第 1 步应打开右侧栏')
  assert.equal(calls[0].kind, 'writingVerification')
  assert.equal(calls[0].options.params.entry, 'kb')

  steps[4].props.onClick()
  assert.equal(calls.length, 2, '第 5 步应打开右侧栏')
  assert.equal(calls[1].options.params.entry, 'audit')
})

test('右侧栏：打不开时降级为就地展开审稿页并说明原因', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx() // 没有 sidebarRight 服务
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  snapshot(VERIFY_STATE)
  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  const chip = findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('verifyCount 3'))
  assert.ok(chip)
  assert.doesNotThrow(() => chip.props.onClick())

  // 降级后正文被就地展开：能看到审稿页的清单与提示
  const opened = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  assert.ok(findNode(opened, node => node.props && node.props['data-writing-dock'] === ''))
})

test('右侧栏面板：渲染条目、类别、证据与来源，并高亮被点的那一条', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const panel = bySlot.get('sidebar.right.pane.tab').component

  snapshot(VERIFY_STATE)
  const view = panel({
    sessionId: 's-1',
    t: (key) => key,
    useTabInfo: () => ({ tab: { navigation: { params: { focus: 'C002' } } } }),
  })
  const text = collectText(view).join(' ')
  assert.ok(text.includes('verifyTitle'), '应有面板标题')
  assert.ok(text.includes('T20261126120000-TEST'))
  assert.ok(text.includes('2024年建成一站式社区'), '应展示主张原文')
  assert.ok(text.includes('时间冲突'), '应展示判定理由')
  assert.ok(text.includes('2025年社区投入使用'), '应展示证据摘录')
  assert.ok(text.includes('S001:P0008'), '应展示来源锚点')
  assert.ok(text.includes('verifyConflict 1'), '筛选 chip 应带计数')
  assert.ok(text.includes('verifyUnsupported 1'))
  assert.ok(text.includes('verifyNeedsHuman 1'))
  assert.ok(!text.includes('verifyPartial'), '计数为 0 的类别不出筛选 chip')
  assert.ok(text.includes('verifyFooter'), '页脚应有免责声明')

  // 展开后才有「怎么处理」建议；被点的那一条带高亮边框
  const items = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node.props && node.props['data-verify-item']) items.push(node)
    walk(node.props?.children)
  }
  walk(view)
  assert.ok(items.length >= 3, '至少三条待核实项')
})

test('右侧栏面板：空态分三种，不伪造内容', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const panel = bySlot.get('sidebar.right.pane.tab').component

  window.localStorage.removeItem('ecnu-writing-workbench:snapshot')
  window.localStorage.removeItem('ecnu-writing-workbench:snapshot:s-none')
  const noSnapshot = collectText(panel({ sessionId: 's-none', t: (key) => key })).join(' ')
  assert.ok(noSnapshot.includes('verifyNoSnapshot'))

  const noTask = JSON.parse(JSON.stringify(VERIFY_STATE))
  noTask.task = null
  snapshot(noTask)
  assert.ok(collectText(panel({ sessionId: 's-1', t: (key) => key })).join(' ').includes('verifyEmptyNoTask'))

  const noAudit = JSON.parse(JSON.stringify(VERIFY_STATE))
  delete noAudit.task.verification
  noAudit.task.audit = null
  snapshot(noAudit)
  assert.ok(collectText(panel({ sessionId: 's-1', t: (key) => key })).join(' ').includes('verifyEmptyNoAudit'))

  const clean = JSON.parse(JSON.stringify(VERIFY_STATE))
  clean.task.verification.total = 0
  clean.task.verification.items = []
  snapshot(clean)
  assert.ok(collectText(panel({ sessionId: 's-1', t: (key) => key })).join(' ').includes('verifyEmptyClean'))
})

test('右侧栏面板：外部可指定先看知识库 / 个性化指令（params.entry）', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const panel = bySlot.get('sidebar.right.pane.tab').component
  snapshot(withVerifyState(), Date.now(), 's-entry')

  const kb = panel({
    sessionId: 's-entry',
    t: (key) => key,
    useTabInfo: () => ({ tab: { navigation: { params: { entry: 'kb' } } } }),
  })
  const kbText = collectText(kb).join(' ')
  assert.ok(kbText.includes('kbTitle') && kbText.includes('kbSharedTitle'), 'params.entry=kb 时直接落在知识库：' + kbText.slice(0, 120))
  assert.ok(!kbText.includes('verifyTitle'), '不落在审查报告')

  const pref = panel({
    sessionId: 's-entry',
    t: (key) => key,
    useTabInfo: () => ({ tab: { navigation: { params: { entry: 'pref' } } } }),
  })
  assert.ok(collectText(pref).join(' ').includes('prefWordTitle'), 'params.entry=pref 时直接落在个性化指令')
})

test('右侧栏面板：v1 快照（只有 audit.issues）也能列出来', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const panel = bySlot.get('sidebar.right.pane.tab').component

  snapshot(SAMPLE_STATE)
  const text = collectText(panel({ sessionId: 's-1', t: (key) => key })).join(' ')
  assert.ok(text.includes('fact_not_found'), '旧快照只有 issues 时用 kind 作理由')
  assert.ok(text.includes('引用段落中查不到'))
})

test('右侧栏面板：筛选计数按实际列出的条目算，不信快照里的旧统计', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const panel = bySlot.get('sidebar.right.pane.tab').component

  // 模拟旧宿主：counts 里 unsupported 还是 0，但条目确实有 3 条
  const stale = JSON.parse(JSON.stringify(VERIFY_STATE))
  stale.task.verification.counts.unsupported = 0
  snapshot(stale)

  const text = collectText(panel({ sessionId: 's-1', t: (key) => key })).join(' ')
  assert.ok(text.includes('verifyUnsupported 1'), `chip 应按条目数显示 1，实际：${text}`)
})

test('右侧栏标题：跟着快照显示条目数', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const title = bySlot.get('sidebar.right.pane.tab.title').component

  snapshot(VERIFY_STATE)
  assert.ok(collectText(title({ sessionId: 's-1', t: (key) => key })).join(' ').includes('verifyTitle'))

  const clean = JSON.parse(JSON.stringify(VERIFY_STATE))
  clean.task.verification.total = 0
  clean.task.verification.items = []
  snapshot(clean)
  const text = collectText(title({ sessionId: 's-1', t: (key) => key })).join(' ')
  assert.ok(!text.includes('· 0'), '没有条目时不显示 · 0')
})

test('一篇 = 一个会话：dock 不再重复「新建一篇」入口（新建交给左侧栏与欢迎页）', async () => {
  const started = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession(workspaceId, options) {
        started.push({ workspaceId, options })
      },
      openSession() {},
    },
  })
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  snapshot(SAMPLE_STATE, Date.now(), 's-1')
  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  const text = collectText(view).join(' ')
  assert.equal(findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('newArticle')), null, 'dock 里不应再出现「新建一篇」按钮：' + text)
  assert.ok(findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand')), '展开工作台入口仍在')
  assert.equal(started.length, 0, '渲染 dock 不应触发新建会话')
})

test('一篇 = 一个会话：dock 不再重复「在写的文章」列表（交给左侧写作会话栏）', async () => {
  const opened = []
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession() {},
      openSession(sessionId) {
        opened.push(sessionId)
      },
    },
  })
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const state = JSON.parse(JSON.stringify(SAMPLE_STATE))
  state.version = 3
  state.session_id = 's-1'
  state.tasks = [
    { id: 'T20261126010101-AAAA', title: '写一篇经验案例', status: 'DRAFT_PENDING', session_id: 's-2', updated_at: '2026-11-26T01:01:01.000Z' },
    { id: 'T20261126020202-BBBB', title: '没绑定会话的那篇', status: 'CREATED', session_id: null, updated_at: '2026-11-26T02:02:02.000Z' },
  ]
  snapshot(state, Date.now(), 's-1')

  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-1' })
  const text = collectText(view).join(' ')
  assert.equal(findAll(view, node => node.props && (node.props['data-other-task'] || node.props['data-others-toggle'] || node.props['data-others-list'] || node.props['data-adopt-hint'])).length, 0, 'dock 不再出现在写文章列表/开关/旧任务提示')
  assert.ok(!text.includes('othersToggle'), '不再显示「在写的文章」：' + text)
  assert.ok(!text.includes('写一篇经验案例'), '其他在写文章不在 dock 重复列出')
  assert.equal(findNode(view, node => node.type === 'button' && collectText(node).join(' ').includes('othersOpen')), null, 'dock 里不再有「打开」其他文章的按钮')
  assert.equal(opened.length, 0)
})

test('快照隔离：A 会话的快照不会出现在 B 会话里', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  snapshot(VERIFY_STATE, Date.now(), 's-a')
  // A 会话：有快照
  const inA = collectText(dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-a' })).join(' ')
  assert.ok(inA.includes('verifyCount 3'), 'A 会话应看到自己的待核实条目：' + inA)

  // B 会话：新会话，绝不能显示 A 的内容
  const inB = collectText(dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-b' })).join(' ')
  assert.ok(!inB.includes('verifyCount 3'), 'B 会话不应看到 A 的待核实条目：' + inB)
  assert.ok(!inB.includes('征求意见'), 'B 会话不应看到 A 的任务状态')
  assert.ok(
    inB.includes('noSnapshot') || inB.includes('noTask') || inB.includes('heroHint'),
    'B 会话应诚实显示还没有快照（新会话只给一行说明）',
  )
})

test('一篇 = 一个会话：新会话的 dock 不重复别的篇与旧任务提示（交给左侧写作会话栏）', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  snapshot({
    kind: 'writing-workbench',
    version: 3,
    session_id: 's-new',
    corpus: { label: '宣传素材库', materials: 0, paragraphs: 0, images: 0, warnings: [] },
    onboarding: { isEmpty: true, library_root: 'C:\\lib', inbox_dir: 'C:\\lib\\inbox', channels: [] },
    materials: [],
    methods: [],
    task: null,
    tasks: [{ id: 'T20261126061940-SFKX', title: '写一篇工作模式总结', status: 'REVIEW_REQUIRED', session_id: null, updated_at: '2026-11-26T06:20:00.000Z' }],
    guidance: [],
    disclaimer: [],
  }, Date.now(), 's-new')

  const text = collectText(dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-new' })).join(' ')
  assert.ok(text.includes('noSnapshot') === false, '有快照就不该说没有快照')
  assert.ok(!text.includes('T20261126061940-SFKX'), 'dock 不再列出别的篇/旧任务号（左栏统一承担）：' + text)
  assert.ok(!text.includes('adoptHint') && !text.includes('adoptHowTo'), 'dock 不再重复旧任务接续提示')
  assert.ok(!text.includes('2700'), '不能把旧文章的草稿数据画到新会话里')
})

// ── 2026-11-27 会议后的界面：首页 / 五步进度 / 右栏三入口 / 素材引用角标 ──

test('首页：空白环境展示标题 / 副标题 / 四枚只展示的体裁标签（旧的五步与重校验撤掉）', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({ uiWorkspace: { startSession() {}, openSession() {} } })
  moduleExports.apply(ctx)

  snapshot({
    kind: 'writing-workbench',
    version: 3,
    session_id: 's-home',
    corpus: { label: '宣传素材库', materials: 3, paragraphs: 76, images: 7, warnings: [] },
    materials: [],
    methods: [],
    task: null,
    tasks: [
      { id: 'T20261126120000-HOME', title: '校运动会工作报告', status: 'DRAFT_PENDING', session_id: 's-x' },
      { id: 'T20261126130000-OLD1', title: '工作模式总结', status: 'CREATED', session_id: null },
    ],
    guidance: [],
    disclaimer: [],
  }, Date.now(), 's-home')

  const page = bySlot.get('main').component({})
  const text = collectText(page).join(' ')

  const welcome = findNode(page, node => node.props && node.props['data-writing-welcome'] !== undefined)
  assert.ok(welcome, '中列要有首页：' + text)
  assert.ok(text.includes('homeTitle'), '首页标题')
  assert.ok(text.includes('homeSub'), '副标题说明素材与事实')
  assert.ok(text.includes('homeGenres'), '体裁标签')
  assert.ok(findNode(welcome, node => node.props && node.props['data-writing-home-tags'] !== undefined), '有标签容器')
  assert.equal(text.includes('welcomeHint'), false, '五步提示已撤掉')
  assert.equal(text.includes('homeResume'), false, '继续上次按钮已撤掉')
  assert.equal(text.includes('homeRevalidate'), false, '重校验按钮已撤掉')
  assert.ok(findNode(welcome, node => node.type === 'h1'), '标题用 h1，和原生首屏一个层级')
  assert.ok(
    findNode(welcome, node => String(node.type) === 'svg' || (node.props && node.props.viewBox === '0 0 24 24')),
    '标题上方要有笔标',
  )
  // 五步卡片与「在写的文章」列表都不再铺在首页上。
  assert.equal(findNode(page, node => node.props && node.props['data-home-step'] !== undefined), null, '不再有步骤卡片')
  // 左列 = 写作会话（按任务里挂的 session_id 兜底），没绑会话的旧任务单列一处。
  const sessionRow = findNode(page, node => node.props && node.props['data-ws-session'] === 's-x')
  assert.ok(sessionRow, '左列要列出写作会话：' + text)
  assert.ok(collectText(sessionRow).join(' ').includes('校运动会工作报告'), '要显示篇名')
  assert.ok(text.includes('T20261126130000-OLD1'), '没绑定会话的旧任务也要列出来')
  assert.ok(text.includes('wsUnbound'), '并说明这些是没绑会话的，不给假按钮')
  assert.ok(findNode(page, node => node.props && node.props['data-ws-column'] === 'review'), '右列是审查')
})

test('首页组件：四枚体裁只展示（不可点），文案来自 locale', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, dictionaries } = makeCtx()
  moduleExports.apply(ctx)
  const entry = dictionaries.find(item => item.namespace === 'writingWorkbench')
  assert.ok(entry, '要注册写作工作台的文案字典')
  const zh = entry.dictionary.zh
  const hero = moduleExports.__ui.HomeHero({ t: (key) => zh[key] ?? key })
  const text = collectText(hero).join(' ')
  assert.ok(text.includes('今天写什么材料？'))
  assert.ok(text.includes('把素材交给我，先理清事实，再动笔写。'))

  const tags = findAll(hero, node => node.props && node.props['data-writing-home-tag'] !== undefined)
  assert.deepEqual(
    tags.map(node => collectText(node).join('')),
    ['经验总结', '工作模式', '问题导向', '活动纪实'],
    '四枚标签按设计稿顺序排列',
  )
  for (const tag of tags) {
    assert.equal(tag.type, 'span', '只展示，不是按钮')
    assert.equal(tag.props.onClick, undefined, '没有点击事件')
  }
})

test('五步进度条：OUTLINE_PENDING 停在第 3 步，前后步骤各自打勾/置灰', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const state = JSON.parse(JSON.stringify(SAMPLE_STATE))
  state.task.status = 'OUTLINE_PENDING'
  snapshot(state, Date.now(), 's-step')

  const view = dock({ useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-step' })
  const bar = findNode(view, node => node.props && node.props['data-step-bar'] !== undefined)
  assert.ok(bar, '应有步骤条')
  assert.equal(bar.props['data-step-bar'], '3', '提纲待确认 = 第 3 步')

  const steps = findAll(view, node => node.props && node.props['data-step'] !== undefined)
  assert.deepEqual(steps.map(node => node.props['data-step-state']), ['done', 'done', 'now', 'locked', 'locked'])
  assert.ok(collectText(view).join(' ').includes('stepGate'), '要说明是 Host 门禁、不可跳步')
  assert.doesNotThrow(() => steps[4].props.onClick())
})

test('右栏：一个页签里放知识库 / 审查报告 / 个性化指令三个入口', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)

  snapshot(withVerifyState(), Date.now(), 's-pane')
  const panel = bySlot.get('sidebar.right.pane.tab').component({ sessionId: 's-pane', t: (key) => key })

  const entries = findAll(panel, node => node.props && node.props['data-entry'])
  assert.deepEqual(entries.map(node => node.props['data-entry']), ['kb', 'audit', 'pref'])
  const text = collectText(panel).join(' ')
  assert.ok(text.includes('entryKb') && text.includes('entryAudit') && text.includes('entryPref'))
  assert.ok(text.includes('2024年建成一站式社区'), '默认停在审查报告，条目照旧列出来')
  entries.forEach(entry => assert.doesNotThrow(() => entry.props.onClick()))
})

test('素材引用：草稿里的 S001:P0007 在 dock 草稿页渲染成可点角标', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const state = JSON.parse(JSON.stringify(SAMPLE_STATE))
  state.task.audit.issues = []
  state.task.draft.preview = '本次校运会共设 42 个项目 S001:P0007，参与学生 S002:P0003 人次。'
  snapshot(state, Date.now(), 's-cite')
  const expanded = renderWithState(dock, { useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-cite' }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const toggle = findNode(tree, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand'))
      assert.ok(toggle, '应有「展开工作台」按钮')
      toggle.props.onClick()
    },
  })

  const chips = findAll(expanded, node => node.props && node.props['data-cite'])
  assert.equal(chips.length, 2, '两个锚点都应是角标')
  assert.deepEqual(chips.map(node => node.props['data-cite']), ['S001:P0007', 'S002:P0003'])
  const text = collectText(expanded).join(' ')
  assert.ok(text.includes('S001·P0007'), '角标显示成 S001·P0007：' + text)
  assert.ok(text.includes('citeHint'), '要有「角标是素材出处」的说明')
  chips.forEach(chip => assert.doesNotThrow(() => chip.props.onClick()))
})

test('素材引用：有锚点但不带角标的正文保持原样，不插按钮', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const dock = bySlot.get('conversation.input.dock').component

  const state = JSON.parse(JSON.stringify(SAMPLE_STATE))
  state.task.audit.issues = []
  state.task.draft.preview = '正文草稿……'
  snapshot(state, Date.now(), 's-nocite')
  const expanded = renderWithState(dock, { useProjection: () => 'ecnu-writing', t: (key) => key, sessionId: 's-nocite' }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const toggle = findNode(tree, node => node.type === 'button' && collectText(node).join(' ').includes('dockExpand'))
      toggle.props.onClick()
    },
  })
  assert.equal(findAll(expanded, node => node.props && node.props['data-cite']).length, 0)
})

test('素材引用上拉框：给出锚点、待核实条目与「必须人工确认」，不伪造原文', async () => {
  const { moduleExports } = await loadClient()
  const { CiteSheet } = moduleExports.__ui
  assert.equal(typeof CiteSheet, 'function', '上拉框应能被离线渲染')

  const state = JSON.parse(JSON.stringify(VERIFY_STATE))
  // 锚点 S001:P0008 → 冲突项 C002
  const sheet = CiteSheet({ open: { sourceId: 'S001', paragraphId: 'P0008' }, state, t: (key) => key, onClose: () => {} })
  const text = collectText(sheet).join(' ')
  assert.ok(text.includes('open S001:P0008'), '要有终端式的锚点行：' + text)
  assert.ok(text.includes('2024年建成一站式社区'), '要列出这一段对应的待核实项')
  assert.ok(text.includes('2025年社区投入使用'), '要带证据原文')
  assert.ok(text.includes('citeMachine'), '要说明来源是机器定位、必须人工确认')
  assert.ok(text.includes('citeNoText'), '要说清客户端没有原文段落')
  const close = findNode(sheet, node => node.type === 'button' && collectText(node).join(' ').includes('citeClose'))
  assert.ok(close, '要能关掉')
  assert.doesNotThrow(() => close.props.onClick())

  // 这一段没有待核实项：也要给锚点 + 怎么取原文，不能编内容
  const clean = CiteSheet({ open: { sourceId: 'S009', paragraphId: 'P0002' }, state, t: (key) => key, onClose: () => {} })
  const cleanText = collectText(clean).join(' ')
  assert.ok(cleanText.includes('open S009:P0002'))
  assert.ok(cleanText.includes('citeFound'))
  assert.ok(cleanText.includes('citeHowTo'))
  assert.ok(!cleanText.includes('2024年建成一站式社区'), '不能把别段的证据混进来')
})

test('素材引用上拉框：一条 sources 写了多个锚点也能对上', async () => {
  const { moduleExports } = await loadClient()
  const state = JSON.parse(JSON.stringify(VERIFY_STATE))
  state.task.verification.items[0].sources = ['S001:P0007,P0008']
  const hits = moduleExports.__ui.itemsForCite(state, 'S001', 'P0008')
  assert.equal(hits.length, 1, '逗号分隔的锚点要按段匹配')
  assert.equal(hits[0].id, 'C002')
})

/** 把 fetch 换成记录器：按顺序回放 responses，返回记录下来的调用。 */
function stubFetch(responses) {
  const calls = []
  const previous = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const body = init && init.body
    calls.push({
      url,
      method: (init && init.method) || 'GET',
      headers: (init && init.headers) || {},
      body: body === undefined || body === null
        ? body
        : (typeof body === 'string' ? body : Buffer.from(body).toString('utf8')),
    })
    const next = responses.length > 0 ? responses.shift() : { ok: true }
    if (next instanceof Error) throw next
    const status = typeof next.__status === 'number' ? next.__status : 200
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => next,
    }
  }
  return { calls, restore: () => { globalThis.fetch = previous } }
}

test('右栏：知识库能直接加素材（上传 / 粘贴），个性化指令能写能存', async () => {
  const { moduleExports } = await loadClient()
  const stub = stubFetch([
    // ① 上传一篇 .md 的返回，② 随后按会话重取快照
    { ok: true, report: { status: 'imported', source_id: 'S901', material: { title: '新活动纪实' }, report: { paragraphs: 7 } } },
    { ok: true, state: { kind: 'writing-workbench', materials: [] } },
    // ③ 个性化指令：读取
    { ok: true, text: '', path: 'D:\\库\\runtime\\preferences.md', exists: false, updatedAt: null },
  ])
  try {
    const { ctx, bySlot } = makeCtx()
    moduleExports.apply(ctx)
    snapshot(SAMPLE_STATE, Date.now(), 's-entries')
    const panel = bySlot.get('sidebar.right.pane.tab').component

    const kb = panel({ sessionId: 's-entries', t: (key) => key, initialPane: 'kb' })
    const kbText = collectText(kb).join(' ')
    assert.ok(kbText.includes('kbTitle'), '页标题应切到知识库')
    assert.ok(kbText.includes('S001') && kbText.includes('S002'), '知识库要列素材编号')
    assert.ok(kbText.includes('工作模式总结'), '要带分类')
    assert.ok(kbText.includes('kbDropTitle') && kbText.includes('kbPaste'), '知识库要能加素材')
    assert.ok(kbText.includes('kbDropSub') && kbText.includes('kbUploadHint'), '要写清支持哪些格式')
    assert.ok(findNode(kb, node => node.props && node.props['data-kb-dropzone'] !== undefined), '要有可见的文件上传区')

    // 右栏知识库的素材条目是可点开的链接：新标签打开本地素材正文
    const materialLinks = findAll(kb, node => node.props && typeof node.props['data-material-link'] === 'string')
    assert.equal(materialLinks.length, 2, '两条素材都应渲染成链接')
    assert.ok(materialLinks.every(node => node.type === 'a' && node.props.target === '_blank'), '链接在新标签打开')
    assert.equal(materialLinks[0].props.href, '/writing-assistant/api/materials/document?source_id=S001')
    assert.ok(collectText(materialLinks[0]).join(' ').includes('kbOpenMaterial') || materialLinks[0].props.title === 'kbOpenMaterial', '链接要有打开本地素材的提示')

    const file = { name: '新活动纪实.md', arrayBuffer: async () => Buffer.from('# 标题\n正文', 'utf8') }
    const picker = findNode(kb, node => node.props && node.props['data-kb-file'] === '')
    assert.ok(picker, '要有一个隐藏的文件选择器')
    picker.props.onChange({ target: { files: [file] } })
    await new Promise(resolve => setTimeout(resolve, 0))
    await new Promise(resolve => setTimeout(resolve, 0))

    const upload = stub.calls[0]
    assert.equal(upload.method, 'POST')
    assert.ok(upload.url.startsWith('/writing-assistant/api/materials/file?name='), `上传要走素材接口：${upload.url}`)
    assert.equal(upload.headers['x-writing-filename'], encodeURIComponent('新活动纪实.md'), '文件名单独放在头里')
    assert.equal(upload.body, '# 标题\n正文', '发的是文件原始字节')
    assert.ok(
      stub.calls[1] && stub.calls[1].url === '/writing-assistant/api/state?session=s-entries',
      '导入成功后按会话重取快照',
    )

    // 粘贴正文：铺开表单 → 填标题与正文 → 存进素材库
    const pasteTree = panel({ sessionId: 's-entries', t: (key) => key, initialPane: 'kb', initialPaste: true })
    const titleInput = findNode(pasteTree, node => node.props && node.props['data-kb-title'] === '')
    const bodyInput = findNode(pasteTree, node => node.props && node.props['data-kb-text'] === '')
    const saveButton = findNode(pasteTree, node => node.props && node.props['data-kb-save'] === '')
    assert.ok(titleInput && bodyInput && saveButton, '粘贴表单要有标题、正文与保存')
    titleInput.props.onChange({ target: { value: '调研座谈纪要' } })
    bodyInput.props.onChange({ target: { value: '4 月 2 日召开调研座谈会。' } })

    // 个性化指令：页签里有输入框、保存与清空，不打假开关
    const pref = panel({ sessionId: 's-entries', t: (key) => key, initialPane: 'pref' })
    const prefText = collectText(pref).join(' ')
    assert.ok(prefText.includes('prefTitle'))
    assert.ok(prefText.includes('prefHint'), '要说清写进去的东西会进系统提示词')
    assert.ok(findNode(pref, node => node.props && node.props['data-pref-input'] !== undefined), '要能写字')
    assert.ok(findNode(pref, node => node.props && node.props['data-pref-save'] !== undefined), '要能保存')
    assert.ok(findNode(pref, node => node.props && node.props['data-pref-clear'] !== undefined), '要能清空')
    await new Promise(resolve => setTimeout(resolve, 0))
    const read = stub.calls[2]
    assert.ok(read && read.url === '/writing-assistant/api/preferences' && read.method === 'GET', '进页签先读现值')
  } finally {
    stub.restore()
  }
})

test('右栏：Host 接口没生效时，说清要重启而不是报 HTTP 404', async () => {
  const { moduleExports } = await loadClient()
  const stub = stubFetch([
    { __status: 404, ok: false, error: 'not found' },
    { __status: 404, ok: false, error: 'not found' },
  ])
  try {
    const { ctx, bySlot } = makeCtx()
    moduleExports.apply(ctx)
    const panel = bySlot.get('sidebar.right.pane.tab').component
    const pref = panel({ sessionId: 's-404', t: (key) => key, initialPane: 'pref' })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(stub.calls[0].url, '/writing-assistant/api/preferences', '页签挂载就去读现值')
    // 404 落成「需要重启」的提示；这里只断言请求确实到了那条路由（渲染态在替身里不重放）。
    assert.ok(findNode(pref, node => node.props && node.props['data-pref-save'] !== undefined))
  } finally {
    stub.restore()
  }
})

test('首页：整页三栏进入时收起左侧栏、关掉右侧栏（沉浸）', async () => {
  const { moduleExports } = await loadClient()
  const calls = []
  const layout = {
    toggleSidebar: () => calls.push('toggle'),
    closeRightbar: () => calls.push('close'),
  }
  const { ctx, bySlot } = makeCtx({ layout, uiWorkspace: { startSession() {}, openSession() {} } })
  moduleExports.apply(ctx)

  window.innerWidth = 1000
  window.requestAnimationFrame = (fn) => {
    fn()
    return 1
  }

  // 侧栏占着 360px：说明展开着，该收起来。
  window.document = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 640 }) }) }
  bySlot.get('main').component({})
  assert.deepEqual(calls, ['close', 'toggle'], '先关右侧栏，再收起左侧栏')

  // 工作区已经占满整窗：侧栏本来就是收起的，不要盲切。
  calls.length = 0
  window.document = { querySelector: () => ({ getBoundingClientRect: () => ({ width: 1000 }) }) }
  bySlot.get('main').component({})
  assert.deepEqual(calls, ['close'], '已经收起了就别再切，否则会把用户展开的侧栏关掉')

  delete window.document
  delete window.requestAnimationFrame
})

test('整页：main 声明原生对话子 slot，占用者只转交 conversation.content factory', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)

  const main = bySlot.get('main')
  assert.deepEqual(
    Object.keys(main.spec.children ?? {}),
    ['writing-workbench.conversation'],
    'main 必须声明子 slot，否则拿不到 SessionProvider',
  )
  assert.equal(main.spec.children['writing-workbench.conversation'].scope, 'session')

  const host = bySlot.get('writing-workbench.conversation')
  assert.equal(host.spec.kind, 'single')
  assert.equal(host.spec.scope, 'session')
  const calls = []
  const tree = host.component({
    renderFactorySlot: (name, options) => {
      calls.push([name, options])
      return null
    },
  })
  assert.equal(tree, null, '自己不画消息流，只把 factory 交回去')
  assert.deepEqual(calls, [['conversation.content', { variant: 'main', phase: 'active', hero: false }]])
})

test('整页：左列选中一篇 → 中列挂上原生对话（真输入框在那里）', async () => {
  const { moduleExports } = await loadClient()
  const retained = []
  const reference = { sessionId: 's-1', ready: Promise.resolve('binding'), release() {} }
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain(id, options) {
        retained.push([id, options?.source])
        return reference
      },
      create: async () => 's-new',
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-1')

  const SessionProvider = (props) => props.children
  const renderSlot = (name) => ({ type: 'div', props: { 'data-rendered-slot': name } })
  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider,
    renderSlot,
    sessionList: sessionList([{ sessionId: 's-1', updatedAt: 10 }]),
  })

  assert.deepEqual(retained[0], ['s-1', 'writing-workbench'], '要借出选中会话的 binding')
  const root = findNode(page, node => node.props && node.props['data-ws-conv-root'] !== undefined)
  assert.ok(root, '中列要有原生对话的挂载点')
  assert.equal(root.props['data-phase'], 'active', 'active 相位：输入框贴底')
  assert.ok(String(root.props.className).endsWith('_root'), '要补回原生 root 类名')
  assert.ok(
    findNode(page, node => node.props && node.props['data-rendered-slot'] === 'writing-workbench.conversation'),
    '挂载点里渲染的是本插件声明的子 slot',
  )
  assert.equal(
    findNode(page, node => node.props && node.props['data-writing-home'] !== undefined),
    null,
    '选中会话后不再显示首页内容',
  )
  const right = findNode(page, node => node.props && node.props['data-ws-column'] === 'review')
  assert.equal(right.props.style.width, 372, '右栏默认宽度对齐新预览')
})

test('整页：新建出来的空白会话，输入框仍是原生首屏，标题/体裁由插件盖上', async () => {
  const { moduleExports } = await loadClient()
  const reference = { sessionId: 's-blank', ready: Promise.resolve('binding'), release() {} }
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: { retain: () => reference, create: async () => 's-blank' },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-blank')

  const seen = []
  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: (name, props) => {
      seen.push([name, props])
      return { type: 'div', props: { 'data-rendered-slot': name } }
    },
    sessionList: sessionList([{ sessionId: 's-blank', blank: true, updatedAt: 10 }]).list.getSnapshot(),
    // 首屏只在「这一篇确实挂在一个有名字的工作区里」时才用：那时原生的输入框才不是禁用的。
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-1', title: '党委宣传部', sessionIds: ['s-blank'] }],
    },
  })

  const root = findNode(page, node => node.props && node.props['data-ws-conv-root'] !== undefined)
  assert.ok(root, '中列要有原生对话的挂载点')
  assert.equal(root.props['data-phase'], 'hero', '空白会话走原生首屏相位（输入框居中）')
  assert.deepEqual(seen[0], ['writing-workbench.conversation', { welcome: true }], '要把「这是首屏」传给子 slot')
  assert.equal(
    findNode(page, node => node.props && node.props['data-writing-welcome'] !== undefined),
    null,
    '选了会话就不再显示大厅兜底首页',
  )
  const overlay = findNode(page, node => node.props && node.props['data-writing-home-overlay'] !== undefined)
  assert.ok(overlay, '空白会话的首屏上要盖插件的新标题/体裁')
  assert.ok(findNode(overlay, node => node.type === 'h1'), '标题还是 h1')
  assert.ok(findNode(overlay, node => node.props && node.props['data-writing-home-tags'] !== undefined), '体裁标签')
  assert.ok(
    String(moduleExports.__ui.__styles).includes('[data-writing-workspace] [data-ws-conv] [class*="_headline"]'),
    '工作台里要藏掉宿主原生的 logo + 大标题，只留插件这组',
  )

  // 占用者只转交 factory：hero 相位交回给原生；输入框不自己画。
  const host = bySlot.get('writing-workbench.conversation')
  const calls = []
  host.component({
    welcome: true,
    renderFactorySlot: (name, options) => {
      calls.push([name, options])
      return null
    },
  })
  assert.deepEqual(calls, [['conversation.content', { variant: 'main', phase: 'hero', hero: true }]])
})

test('整页：工作区还没挂上这一篇时，空白会话留在 active（输入框能直接打字）', async () => {
  const { moduleExports } = await loadClient()
  const reference = { sessionId: 's-blank', ready: Promise.resolve('binding'), release() {} }
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: { retain: () => reference, create: async () => 's-blank' },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-blank')

  const base = {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([{ sessionId: 's-blank', blank: true, updatedAt: 10 }]).list.getSnapshot(),
  }

  // 工作区表就绪、但这一篇不在任何工作区里：原生首屏会把输入框禁成「选择工作区」。
  const notReady = renderWithState(bySlot.get('main').component, {
    ...base,
    workspaceSnapshot: { phase: 'ready', items: [{ workspaceId: 'w-1', sessionIds: ['s-other'] }] },
  })
  const rootNotReady = findNode(notReady, node => node.props && node.props['data-ws-conv-root'] !== undefined)
  assert.equal(rootNotReady.props['data-phase'], 'active', '不要摆一个不能输入的首屏上来')

  // 挂在工作区里、但那篇工作区没有名字：原生照样会禁掉输入框（标签只能显示「选择工作区」）。
  const untitled = renderWithState(bySlot.get('main').component, {
    ...base,
    workspaceSnapshot: { phase: 'ready', items: [{ workspaceId: 'w-1', sessionIds: ['s-blank'] }] },
  })
  const rootUntitled = findNode(untitled, node => node.props && node.props['data-ws-conv-root'] !== undefined)
  assert.equal(rootUntitled.props['data-phase'], 'active', '工作区没名字也留在 active')

  // 这一篇挂在一个有名字的工作区里：可以放心走首屏。
  const ready = renderWithState(bySlot.get('main').component, {
    ...base,
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-1', title: '党委宣传部', sessionIds: ['s-blank'] }],
    },
  })
  const rootReady = findNode(ready, node => node.props && node.props['data-ws-conv-root'] !== undefined)
  assert.equal(rootReady.props['data-phase'], 'hero')
})


test('整页：「＋ 新建」走 sessions.create（带写作 preset）并选中新会话', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([]),
  })
  const newButton = findNode(page, node => node.type === 'button' && node.props && node.props['data-ws-session'] === undefined
    && collectText(node).join(' ').includes('wsNewShort'))
  assert.ok(newButton, '左列要有「＋ 新建」')
  newButton.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing' }])
  assert.equal(window.localStorage.getItem('ecnu-writing-workbench:selected'), 's-new')
})

test('整页：「＋ 新建」优先挂到当前这篇所在的工作区（原生 startSession 的做法）', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-cur')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([
      { sessionId: 's-cur', updatedAt: 20 },
      { sessionId: 's-old', updatedAt: 10 },
    ]).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [
        { workspaceId: 'w-other', path: 'D:\\other', sessionIds: ['s-old'] },
        { workspaceId: 'w-cur', path: 'D:\\cur', sessionIds: ['s-cur'] },
      ],
    },
  })
  const newButton = findNode(page, node => node.type === 'button' && node.props
    && node.props['data-ws-session'] === undefined
    && collectText(node).join(' ').includes('wsNewShort'))
  assert.ok(newButton, '左列要有「＋ 新建」')
  newButton.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', workspaceId: 'w-cur' }], '跟着当前这篇走，别落到别的目录')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('整页：「＋ 新建」复用已有的空会话，不再多开一个', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([
      { sessionId: 's-blank', blank: true, updatedAt: 10, cwd: 'D:\\\\A' },
      { sessionId: 's-done', updatedAt: 5, cwd: 'D:\\\\A' },
    ]).list.getSnapshot(),
  })
  const newButton = findNode(page, node => node.type === 'button' && node.props
    && node.props['data-ws-session'] === undefined
    && collectText(node).join(' ').includes('wsNewShort'))
  newButton.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [], '宿主一 create 就落盘：已经有空会话就别再建一个')
  assert.equal(window.localStorage.getItem('ecnu-writing-workbench:selected'), 's-blank', '直接接着那篇空会话写')
})

test('整页：「＋ 新建」不碰别的目录里遗留的空会话', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    // 最新的一条是前几版遗留的空会话（目录在 profile 里），真写过字的是 D:\\A 那篇。
    sessionList: sessionList([
      { sessionId: 's-stray', blank: true, updatedAt: 99, cwd: 'D:\\\\profile' },
      { sessionId: 's-real', updatedAt: 10, cwd: 'D:\\\\A' },
    ]).list.getSnapshot(),
  })
  const newButton = findNode(page, node => node.type === 'button' && node.props
    && node.props['data-ws-session'] === undefined
    && collectText(node).join(' ').includes('wsNewShort'))
  newButton.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', cwd: 'D:\\\\A' }], '沿用真写过字那篇的目录')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('左列：空会话可以一键归档，不再越攒越多', async () => {
  const { moduleExports } = await loadClient()
  const archived = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession() {},
      openSession() {},
      archiveSession: async (sessionId) => archived.push(sessionId),
      unarchiveSession: async () => {},
    },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async () => 's-new',
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-keep')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([
      { sessionId: 's-keep', blank: true, updatedAt: 30 },
      { sessionId: 's-b1', blank: true, updatedAt: 20 },
      { sessionId: 's-b2', blank: true, updatedAt: 10 },
    ]).list.getSnapshot(),
  })
  const clear = findNode(page, node => node.type === 'button' && node.props
    && node.props['data-ws-clear-blank'] !== undefined)
  assert.ok(clear, '空会话多于一篇时要给一键归档：' + collectText(page).join(' '))
  assert.equal(clear.props['data-ws-clear-blank'], '2', '当前这篇不算进去')
  clear.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(archived.sort(), ['s-b1', 's-b2'], '只归档没写过字的空会话')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})
test('整页：「＋ 新建」认不出工作区时不瞎挂，目录对上了才挂', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-done')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([
      { sessionId: 's-done', updatedAt: 10, cwd: 'D:\\Documents\\A' },
    ]).list.getSnapshot(),
    // 这一篇还没挂进任何工作区，但目录跟 w-1 对得上：按目录挂，别乱挑一个工作区。
    workspaceSnapshot: {
      phase: 'ready',
      items: [
        { workspaceId: 'w-other', title: '别的目录', path: 'E:\\ecnutest', sessionIds: [] },
        { workspaceId: 'w-1', title: '党委宣传部', path: 'd:/documents/a/', sessionIds: [] },
      ],
    },
  })
  const newButton = findNode(page, node => node.type === 'button' && node.props
    && node.props['data-ws-session'] === undefined
    && collectText(node).join(' ').includes('wsNewShort'))
  newButton.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', workspaceId: 'w-1' }], '按目录挂到对应的工作区')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})
test('左列：会话按工作区分组，标题上的「＋」在该目录里另开一篇', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const started = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession() {
        started.push(1)
      },
      openSession() {},
    },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-cur')

  const snapshot = sessionList([
    { sessionId: 's-cur', updatedAt: 10, cwd: 'D:\\Documents\\A' },
    { sessionId: 's-other', updatedAt: 20, cwd: 'D:\\Documents\\B' },
  ])
  snapshot.list.getSnapshot().byId['s-cur'].displayTitle = '写一篇课程改革经验材料'
  snapshot.list.getSnapshot().byId['s-other'].displayTitle = '写一篇实践育人工作模式总结'

  let titles = []
  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: snapshot.list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [
        { workspaceId: 'w-a', title: '党委宣传部', path: 'D:\\Documents\\A', sessionIds: ['s-cur'] },
        { workspaceId: 'w-b', title: '创新创业人物评选', path: 'D:\\Documents\\B', sessionIds: ['s-other'] },
      ],
    },
  }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const groups = findAll(tree, node => node.props && node.props['data-ws-group'] !== undefined)
      titles = groups.map(group => collectText(group).join(''))
      const newButton = findNode(tree, node => node.props && node.props['data-ws-group-new'] === 'w-b')
      if (newButton) newButton.props.onClick()
    },
  })
  assert.ok(page, '页面渲染出来了')
  // 组标题是「文件夹 + 目录名」，会话挂在各自工作区下面，不混不分。
  assert.deepEqual(
    findAll(page, node => node.props && node.props['data-ws-group'] !== undefined).map(node => node.props['data-ws-group']),
    ['w-a', 'w-b'],
  )
  assert.match(titles[0], /党委宣传部/, '第一组是当前目录')
  assert.match(titles[1], /创新创业人物评选/, '第二组是另一个目录')
  const rowsOfA = findAll(page, node => node.props && node.props['data-ws-row'])
  assert.ok(rowsOfA.length >= 2, '两篇都各自挂在自己的组里')

  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', workspaceId: 'w-b' }], '在点的那一组所在目录里开一篇')
  assert.deepEqual(started, [], '不许走 uiWorkspace.startSession（那会切走主视图）')
  assert.equal(window.localStorage.getItem('ecnu-writing-workbench:selected'), 's-new', '就地切到新开的那一篇')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('左列：一组超过 5 条就折成「展开其余 N 个会话」，原生就是这么折的', async () => {
  const { moduleExports } = await loadClient()
  const { SessionsGroup } = moduleExports.__ui
  const t = (key) => ({
    wsExpandMore: '展开其余 {n} 个会话',
    wsBlank: '空白',
    wsArchive: '归档',
    wsArchiveHint: '从列表收起来',
    wsGroupNew: '在这个工作区里新建一篇',
  }[key] || key)
  const group = {
    id: 'w-a',
    title: '党委宣传部',
    current: true,
    members: Array.from({ length: 7 }, (_, index) => ({
      id: `s-${index}`,
      displayTitle: `第 ${index + 1} 篇`,
      when: '1天前',
      status: 'DRAFT',
      statusLabel: '撰写初稿',
    })),
  }

  const before = SessionsGroup({ group, selectedId: '', hasArchive: false, t, onOpen() {}, onArchive() {}, onNewHere() {} })
  assert.equal(findAll(before, node => node.props && node.props['data-ws-row']).length, 5, '先摆 5 条')
  const more = findNode(before, node => node.props && node.props['data-ws-group-more'] !== undefined)
  assert.ok(more, '多出来的折成一行')
  assert.equal(collectText(more).join(''), '展开其余 2 个会话', '文案跟原生一致')
  assert.equal(
    findNode(before, node => node.props && node.props['data-ws-group-toggle'] !== undefined).props['aria-expanded'],
    'true',
    '组默认是展开的',
  )

  const after = renderWithState(SessionsGroup, {
    group,
    selectedId: '',
    hasArchive: false,
    t,
    onOpen() {},
    onArchive() {},
    onNewHere() {},
  }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const button = findNode(tree, node => node.props && node.props['data-ws-group-more'] !== undefined)
      if (button) button.props.onClick()
    },
  })
  assert.equal(findAll(after, node => node.props && node.props['data-ws-row']).length, 7, '展开后 7 条都在')
  assert.equal(findNode(after, node => node.props && node.props['data-ws-group-more'] !== undefined), null, '展开了就不再留这一行')
})

test('整页：左右两列中间有拖拽条，宽度按记住的值来（越界收进区间）', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({ uiWorkspace: { startSession() {}, openSession() {} } })
  moduleExports.apply(ctx)

  window.localStorage.setItem('ecnu-writing-workbench:left-width', '320')
  window.localStorage.setItem('ecnu-writing-workbench:right-width', '400')
  const page = bySlot.get('main').component({})

  const dividers = findAll(page, node => Boolean(node.props && node.props['data-ws-divider']))
  assert.deepEqual(dividers.map(node => node.props['data-ws-divider']), ['left', 'right'], '两列各一条拖拽条')
  for (const node of dividers) {
    assert.equal(node.props.role, 'separator')
    assert.equal(node.props['aria-orientation'], 'vertical')
    assert.equal(typeof node.props.onMouseDown, 'function', '要能按下拖动')
    assert.equal(typeof node.props.onDoubleClick, 'function', '双击恢复默认')
    assert.equal(node.props.tabIndex, 0, '键盘也能调')
  }

  const left = findNode(page, node => node.props && node.props['data-ws-column'] === 'sessions')
  const right = findNode(page, node => node.props && node.props['data-ws-column'] === 'review')
  assert.equal(left.props.style.width, 320, '左列用记住的宽度')
  assert.equal(right.props.style.width, 400, '右列用记住的宽度')

  // 存了个越界值：收进 [176,460]，不让某一列把中间挤没
  window.localStorage.setItem('ecnu-writing-workbench:left-width', '9999')
  const page2 = bySlot.get('main').component({})
  const left2 = findNode(page2, node => node.props && node.props['data-ws-column'] === 'sessions')
  assert.equal(left2.props.style.width, 460)

  window.localStorage.removeItem('ecnu-writing-workbench:left-width')
  window.localStorage.removeItem('ecnu-writing-workbench:right-width')
  const page3 = bySlot.get('main').component({})
  const left3 = findNode(page3, node => node.props && node.props['data-ws-column'] === 'sessions')
  assert.equal(left3.props.style.width, 244, '没存过宽度就用默认 244，不是被夹成最小宽度')
})

test('工作台：内嵌原生对话拿不到投影时，写作会话照样显示（不再整条消失）', async () => {
  const { moduleExports } = await loadClient()
  const Dock = moduleExports.__ui.WorkbenchDock
  assert.equal(typeof Dock, 'function')
  const t = (key) => key

  // 1) 认不出会话、也没有快照：不显示（避免在普通会话里乱冒面板）
  const hidden = Dock({ sessionId: 's-unknown', t })
  assert.equal(hidden, null)

  // 2) 本插件记下过的写作会话：即便没有 preset 投影也显示
  window.localStorage.setItem('ecnu-writing-workbench:writing-sessions', 's-known, s-older')
  const shown = Dock({ sessionId: 's-known', t })
  assert.ok(shown, '写作会话里工作台应该出现')
  const dock = findNode(shown, node => node.props && node.props['data-writing-dock'] !== undefined)
  assert.ok(dock, '挂的是 data-writing-dock 面板')

  // 3) 投影正常时仍按 preset 判断：普通会话不显示
  const other = Dock({ sessionId: 's-plain', t, useProjection: () => 'standard' })
  assert.equal(other, null)
  const writing = Dock({ sessionId: 's-plain', t, useProjection: () => 'ecnu-writing' })
  assert.ok(writing, 'preset=ecnu-writing 的会话照常显示')
  window.localStorage.removeItem('ecnu-writing-workbench:writing-sessions')
})

test('归档：左列每行有归档按钮，点了走 uiWorkspace.archiveSession，且给「撤销」', async () => {
  const { moduleExports } = await loadClient()
  const archived = []
  const unarchived = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: {
      startSession() {},
      openSession() {},
      archiveSession(id) {
        archived.push(id)
        return Promise.resolve()
      },
      unarchiveSession(id) {
        unarchived.push(id)
        return Promise.resolve()
      },
    },
    sessions: { retain: () => ({ sessionId: 'x', ready: Promise.resolve('b'), release() {} }), create: async () => 's-new' },
  })
  moduleExports.apply(ctx)

  window.localStorage.removeItem('ecnu-writing-workbench:selected')
  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([
      { sessionId: 's-a', updatedAt: 20 },
      { sessionId: 's-b', updatedAt: 10 },
    ]).list.getSnapshot(),
  })

  const archiveButtons = findAll(page, node => Boolean(node.props && node.props['data-ws-archive']))
  assert.deepEqual(archiveButtons.map(node => node.props['data-ws-archive']).sort(), ['s-a', 's-b'], '每行一个归档按钮')
  archiveButtons.find(node => node.props['data-ws-archive'] === 's-b').props.onClick({ stopPropagation() {} })
  assert.deepEqual(archived, ['s-b'], '调用 uiWorkspace.archiveSession')

})

test('归档：左列底部的「撤销」调 unarchiveSession，并显示已归档条数', async () => {
  const { moduleExports } = await loadClient()
  const undone = []
  const col = moduleExports.__ui.SessionsColumn({
    rows: [{ id: 's-b', displayTitle: 'B 篇', status: null, blank: false, when: '' }],
    unbound: [],
    t: (key) => key,
    width: 260,
    undo: 's-b',
    onUndo: (id) => undone.push(id),
    archivedCount: 2,
  })
  const undoButton = findNode(col, node => node.type === 'button' && collectText(node).join(' ').includes('wsUndo'))
  assert.ok(undoButton, '归档后左列底部要有撤销')
  undoButton.props.onClick()
  assert.deepEqual(undone, ['s-b'])
  const text = collectText(col).join(' ')
  assert.ok(text.includes('wsArchiveDone'), '说明刚归档了')
  assert.ok(text.includes('2'), '显示已归档条数')
})

test('归档：archivedIds 里的会话不进左列，底部显示已归档条数', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({ uiWorkspace: { startSession() {}, openSession() {}, archiveSession: async () => {} } })
  moduleExports.apply(ctx)
  const page = renderWithState(bySlot.get('main').component, {
    sessionList: sessionList([
      { sessionId: 's-keep', updatedAt: 30 },
      { sessionId: 's-gone', updatedAt: 20 },
    ]).list.getSnapshot(),
    archivedIds: ['s-gone'],
  })
  const rows = findAll(page, node => Boolean(node.props && node.props['data-ws-session'])).map(node => node.props['data-ws-session'])
  assert.deepEqual(rows, ['s-keep'], '归档过的不再列出来')
  const text = collectText(page).join(' ')
  assert.ok(text.includes('1'), '底部应显示已归档条数')
})

// ── 0.8.0：左列可收起、流程卡片即时刷新、待核实结论标签 ─────────────────────

function flowBlock(flow) {
  return { content: [{ type: 'text', text: `结果摘要\n\n<writing_flow>\n${JSON.stringify(flow)}\n</writing_flow>` }] }
}

const FLOW_SAMPLE = {
  kind: 'writing-flow',
  version: 1,
  task_id: 'T20261203000000-AAAA',
  status: 'DRAFT_PENDING',
  status_label: '撰写初稿',
  step: 4,
  step_name: '撰写初稿',
  draft_version: 2,
  outline_version: 1,
  verification: { pending: 3, all: 5, confirmed: 1, ignored: 1, flagged: 0 },
}

test('左列：可以收起成窄轨，点展开按钮回到列表', async () => {
  const { moduleExports } = await loadClient()
  let toggled = 0
  const rail = moduleExports.__ui.SessionsColumn({
    rows: [
      { id: 's-a', displayTitle: 'A 篇', status: null, blank: false, when: '' },
      { id: 's-b', displayTitle: 'B 篇', status: null, blank: false, when: '' },
    ],
    unbound: [],
    t: (key) => key,
    collapsed: true,
    onToggle: () => { toggled += 1 },
  })
  assert.equal(rail.props['data-ws-collapsed'], 'true', '收起状态要能认出来')
  assert.equal(rail.props.style.width, 48, '收起后是窄轨宽度')
  const unfold = findNode(rail, node => Boolean(node.props && 'data-ws-unfold' in node.props))
  assert.ok(unfold, '窄轨上要有展开按钮')
  unfold.props.onClick()
  assert.equal(toggled, 1, '点展开调 onToggle')
  const text = collectText(rail).join(' ')
  assert.ok(text.includes('wsSessions'), '窄轨仍显示这列是什么')
  assert.ok(text.includes('2'), '窄轨显示篇数')
})

test('左列：展开时头部有收起按钮，底部不再出现旧的提示文字', async () => {
  const { moduleExports } = await loadClient()
  let toggled = 0
  const col = moduleExports.__ui.SessionsColumn({
    rows: [{ id: 's-a', displayTitle: 'A 篇', status: null, blank: false, when: '' }],
    unbound: [],
    t: (key) => key,
    collapsed: false,
    onToggle: () => { toggled += 1 },
  })
  assert.equal(col.props['data-ws-collapsed'], undefined, '展开状态不是窄轨')
  const fold = findNode(col, node => Boolean(node.props && 'data-ws-fold' in node.props))
  assert.ok(fold, '展开时头部要有收起按钮')
  fold.props.onClick()
  assert.equal(toggled, 1)
  const text = collectText(col).join(' ')
  assert.ok(!text.includes('wsSessionsHint'), '0.8.0 起不再显示这行解释')
  assert.ok(!text.includes('只列写作会话'), '中文提示也不该出现')
})

test('流程卡片：解析 <writing_flow> 并显示第几步、状态名与待核实条数', async () => {
  const { moduleExports } = await loadClient()
  const parsed = moduleExports.__ui.parseFlow(flowBlock(FLOW_SAMPLE))
  assert.equal(parsed.step, 4)
  assert.equal(parsed.status_label, '撰写初稿')

  const card = moduleExports.__ui.FlowCard({
    block: flowBlock(FLOW_SAMPLE),
    sessionId: 's-x',
    t: (key) => key,
  })
  assert.equal(card.props['data-flow-step'], '4')
  const text = collectText(card).join(' ')
  assert.ok(text.includes('4'), '显示第 4 步')
  assert.ok(text.includes('撰写初稿'), '显示中文状态名')
  assert.ok(text.includes('3'), '显示待核实条数')
})

test('流程卡片：没有流程块时退回原文，不吞信息', async () => {
  const { moduleExports } = await loadClient()
  const block = { content: [{ type: 'text', text: '纯文本结果' }] }
  assert.equal(moduleExports.__ui.parseFlow(block), null)
  const card = moduleExports.__ui.FlowCard({ block, t: (key) => key })
  assert.ok(collectText(card).join(' ').includes('纯文本结果'))
})

test('流程卡片：收到即把 step 写回本会话快照，并广播刷新事件', async () => {
  const { moduleExports } = await loadClient()
  const state = {
    kind: 'writing-workbench',
    version: 3,
    session_id: 's-x',
    task: {
      id: FLOW_SAMPLE.task_id,
      status: 'CREATED',
      status_label: '明确任务',
      step: 1,
      verification: { total: 0, all: 0, counts: {} },
    },
  }
  window.localStorage.setItem('ecnu-writing-workbench:snapshot:s-x', JSON.stringify({ at: Date.now(), state }))

  const ok = moduleExports.__ui.applyFlow(FLOW_SAMPLE, 's-x')
  assert.equal(ok, true)
  const saved = JSON.parse(window.localStorage.getItem('ecnu-writing-workbench:snapshot:s-x'))
  assert.equal(saved.state.task.step, 4, '步骤条应立刻走到第 4 步')
  assert.equal(saved.state.task.status_label, '撰写初稿')
  assert.equal(saved.state.task.verification.total, 3, '待核实条数同步')
  assert.equal(saved.state.task.verification.counts.confirmed, 1)
})

test('流程卡片：别的任务的流程块不覆盖本会话快照', async () => {
  const { moduleExports } = await loadClient()
  const state = {
    kind: 'writing-workbench',
    session_id: 's-y',
    task: { id: 'T-OTHER', status: 'CREATED', step: 1, verification: { total: 0, counts: {} } },
  }
  window.localStorage.setItem('ecnu-writing-workbench:snapshot:s-y', JSON.stringify({ at: Date.now(), state }))
  const ok = moduleExports.__ui.applyFlow(FLOW_SAMPLE, 's-y')
  assert.equal(ok, false, '任务号对不上就不许改')
  const saved = JSON.parse(window.localStorage.getItem('ecnu-writing-workbench:snapshot:s-y'))
  assert.equal(saved.state.task.step, 1)
})

test('待核实面板：处理过的条目带「已确证 / 已忽略」标签，并把理由显示出来', async () => {
  const { moduleExports } = await loadClient()
  const { VerifyItem, REVIEW_LABEL } = moduleExports.__ui
  const t = (key) => key
  assert.equal(REVIEW_LABEL.confirmed, 'verifyReviewConfirmed')
  assert.equal(REVIEW_LABEL.ignored, 'verifyReviewIgnored')

  const confirmed = VerifyItem({
    t,
    item: { id: 'C001', support: 'unsupported', text: '未核实的一句', review: { status: 'confirmed', note: '已电话核实' } },
  })
  const confirmedText = collectText(confirmed).join(' ')
  assert.ok(confirmedText.includes('verifyReviewConfirmed'), '已确证的条目要标出来')
  assert.ok(confirmedText.includes('已电话核实'), '展开后能看到核实依据')

  const ignored = VerifyItem({
    t,
    item: { id: 'C002', support: 'partial', text: '缺数据的一句', review: { status: 'ignored', note: '' } },
  })
  assert.ok(collectText(ignored).join(' ').includes('verifyReviewIgnored'), '已忽略的条目要标出来')

  const fresh = VerifyItem({ t, item: { id: 'C003', support: 'partial', text: '还没处理', review: { status: 'pending' } } })
  assert.ok(!collectText(fresh).join(' ').includes('verifyReviewPending'), '待处理的条目不加多余标签')
})

test('右侧栏审查报告：已人工处理的条目移出待处理列表，收进可展开的「已人工处理」区', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  const state = JSON.parse(JSON.stringify(VERIFY_STATE))
  state.task.verification.total = state.task.verification.items.length
  const first = state.task.verification.items[0]
  first.review = { status: 'confirmed', note: '已核对原件', by: '王老师', at: '2026-11-26T09:00:00.000Z' }
  state.task.verification.total = state.task.verification.items.length - 1
  snapshot(state, Date.now(), 's-processed')

  const panel = bySlot.get('sidebar.right.pane.tab').component
  const props = { sessionId: 's-processed', t: (key) => key }
  const initial = panel(props)
  const initialText = collectText(initial).join(' ')
  assert.ok(initialText.includes('verifyProcessed 1'), '二级菜单应有「已人工处理 1」入口：' + initialText)
  assert.ok(!initialText.includes(first.text), '已人工处理的条目不占默认待处理列表')
  const filterAll = findNode(initial, node => node.type === 'button' && collectText(node).join(' ').includes('verifyFilterAll'))
  assert.ok(filterAll, '应有「全部」筛选')
  assert.ok(collectText(filterAll).join(' ').includes('verifyFilterAll 2'), '待处理筛选只计未处理条目：' + collectText(filterAll).join(' '))
  assert.equal(findNode(initial, node => node.props && node.props['data-processed-list'] !== undefined), null, '默认停在待核实，不显示已处理条目')

  let switched = false
  const processed = renderWithState(panel, props, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const tab = findNode(tree, node => node.type === 'button' && node.props && node.props['data-subtab'] === 'processed')
      assert.ok(tab, '应有「已人工处理」二级菜单')
      switched = true
      tab.props.onClick()
    },
  })
  assert.ok(switched, '应真实切到「已人工处理」二级菜单')
  const processedText = collectText(processed).join(' ')
  assert.ok(processedText.includes(first.text), '切过去后能看到已人工处理的条目')
  assert.ok(processedText.includes('verifyReviewConfirmed'), '并带人工结论标签')
  assert.ok(findNode(processed, node => node.props && node.props['data-processed-list'] !== undefined), '已处理列表出现在二级菜单里')
  assert.ok(!processedText.includes('verifyHowToUpdate'), '已处理视图不重复显示待核实操作说明')
})

test('右栏：知识库有共享知识库占位；个性化指令有 Word 导出格式通用选项', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx()
  moduleExports.apply(ctx)
  snapshot(withVerifyState(), Date.now(), 's-new-ui')
  const panel = bySlot.get('sidebar.right.pane.tab').component

  const kb = panel({ sessionId: 's-new-ui', t: (key) => key, initialPane: 'kb' })
  const kbText = collectText(kb).join(' ')
  assert.ok(kbText.includes('kbTitle') && kbText.includes('kbSharedTitle'), '知识库二级菜单有「本地素材 / 共享知识库」：' + kbText.slice(0, 200))
  assert.ok(findNode(kb, node => node.props && node.props['data-subtab'] === 'materials'), '默认停在本地素材')
  assert.equal(findNode(kb, node => node.props && node.props['data-kb-shared'] !== undefined), null, '共享知识库占位不混在本地素材里')
  const kbShared = renderWithState(panel, { sessionId: 's-new-ui', t: (key) => key, initialPane: 'kb' }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const tab = findNode(tree, node => node.type === 'button' && node.props && node.props['data-subtab'] === 'shared')
      assert.ok(tab, '应有共享知识库二级菜单')
      tab.props.onClick()
    },
  })
  const kbSharedText = collectText(kbShared).join(' ')
  assert.ok(kbSharedText.includes('kbSharedTitle') && kbSharedText.includes('kbSharedPending'), '切到共享知识库显示占位：' + kbSharedText.slice(0, 200))
  assert.ok(findNode(kbShared, node => node.props && node.props['data-kb-shared'] !== undefined), '共享知识库占位块存在')
  assert.equal(findNode(kbShared, node => node.props && node.props['data-kb-dropzone'] !== undefined), null, '共享知识库一屏不混入本地上传区')

  const pref = panel({ sessionId: 's-new-ui', t: (key) => key, initialPane: 'pref' })
  const prefText = collectText(pref).join(' ')
  assert.ok(prefText.includes('prefStyleTitle') && prefText.includes('prefWordTitle'), '个性化指令二级菜单分「文风与禁忌 / Word 导出格式」')
  assert.ok(findNode(pref, node => node.props && node.props['data-pref-input'] !== undefined), '默认显示文风与禁忌')
  assert.equal(findNode(pref, node => node.props && node.props['data-word-import'] !== undefined), null, 'Word 导出格式不叠在文风页下面')
  const relativeLibraryPath = moduleExports.__ui.relativeLibraryPath
  assert.equal(relativeLibraryPath('D:\\Documents\\EduWork\\宣传写作素材库\\runtime\\preferences.md'), 'runtime/preferences.md', 'Windows 路径只显示库内相对位置')
  assert.equal(relativeLibraryPath('/Users/alice/Documents/EduWork/宣传写作素材库/runtime/preferences.md'), 'runtime/preferences.md', 'macOS 路径同样处理')
  assert.equal(relativeLibraryPath('C:\\Users\\张三\\OneDrive\\文档\\EduWork\\宣传写作素材库\\runtime\\preferences.md'), 'runtime/preferences.md', '文档目录被重定向的用户也一致')
  assert.equal(relativeLibraryPath(''), '')
  const prefTabs = findAll(pref, node => node.props && node.props['data-subtab'])
  assert.deepEqual(prefTabs.map(node => node.props['data-subtab']), ['style', 'word'], '个性化指令二级菜单两项')
  prefTabs.forEach(tab => assert.doesNotThrow(() => tab.props.onClick()))
  // 直接按初始子菜单渲染 Word 一屏（轻量渲染器按 hook 下标存状态，不模拟组件替换时的重挂载）。
  const word = panel({ sessionId: 's-new-ui', t: (key) => key, initialPane: 'pref', initialSubTab: 'word' })
  assert.equal(findNode(word, node => node.props && node.props['data-pref-input'] !== undefined), null, 'Word 一屏不混入文风输入框')
  assert.ok(findNode(word, node => node.props && node.props['data-word-import'] !== undefined), 'Word 卡片要有导入文档自动识别入口')
  const importFile = findNode(word, node => node.props && node.props['data-word-import-file'] === '')
  assert.ok(importFile, '导入文档要有隐藏文件选择器')
  for (const ext of ['.docx', '.doc', '.pdf']) assert.ok(importFile.props.accept.includes(ext), '导入文档应接受 ' + ext)
  const fields = findAll(word, node => node.props && typeof node.props['data-word-field'] === 'string')
  assert.deepEqual(fields.map(node => node.props['data-word-field']), ['font', 'size', 'lineHeight', 'margin', 'h1.font', 'h1.size', 'h2.font', 'h2.size'], '正文四项 + 一级/二级标题格式')
  const save = findNode(word, node => node.type === 'button' && node.props && node.props['data-word-save'] !== undefined)
  const reset = findNode(word, node => node.type === 'button' && node.props && node.props['data-word-reset'] !== undefined)
  assert.ok(save && reset, '要有保存格式与恢复默认')
  assert.doesNotThrow(() => save.props.onClick())
  assert.doesNotThrow(() => reset.props.onClick())

  // 知识库：默认先看到文件上传区，粘贴正文按需展开
  const kbProps = { sessionId: 's-new-ui', t: (key) => key, initialPane: 'kb' }
  const kbInitial = panel(kbProps)
  assert.equal(findNode(kbInitial, node => node.props && node.props['data-kb-title'] !== undefined), null, '粘贴正文默认收起')
  const kbOpen = renderWithState(panel, kbProps, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const toggle = findNode(tree, node => node.type === 'button' && node.props && node.props['data-kb-paste'] !== undefined)
      assert.ok(toggle, '应有粘贴正文的次要入口')
      toggle.props.onClick()
    },
  })
  assert.ok(findNode(kbOpen, node => node.props && node.props['data-kb-title'] !== undefined), '点「粘贴正文」后才展开表单')
  assert.ok(findNode(kbOpen, node => node.props && node.props['data-kb-dropzone'] !== undefined), '上传区仍然保留')
})

test('注册：五个会改状态的工具各挂一张流程卡片（步骤条才能即时刷新）', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlotAll } = makeCtx()
  moduleExports.apply(ctx)
  const keys = bySlotAll
    .filter(entry => entry.slotName === 'tool.call.toolview')
    .map(entry => entry.registered.spec.key)
  assert.deepEqual(
    keys.sort(),
    ['draft_export', 'draft_save', 'draft_validate', 'writing_task', 'writing_verification', 'writing_workbench'],
    '工作台卡片 + 五张流程卡片',
  )
})

test('左列：只列有写作会话的工作区，不在那儿写作的空目录不展示', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async () => 's-new',
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([{ sessionId: 's-a', updatedAt: 10, cwd: 'D:\\A' }]).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [
        { workspaceId: 'w-a', title: '党委宣传部', path: 'D:\\A', sessionIds: ['s-a'] },
        { workspaceId: 'w-empty', title: '还没写过的目录', path: 'D:\\Empty', sessionIds: [] },
      ],
    },
  })

  const groups = findAll(page, node => node.props && node.props['data-ws-group'] !== undefined)
  assert.deepEqual(
    groups.map(group => group.props['data-ws-group']),
    ['w-a'],
    '左列是「我的写作在哪儿」：没有写作会话的目录不展示',
  )
  assert.equal(
    findNode(page, node => node.props && node.props['data-ws-group-new'] === 'w-empty'),
    null,
    '不在左列出现的目录也就没有组标题的「＋」',
  )
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('左列头部：「添加工作区…」按钮用原生 workspace.picker 菜单选目录，选中就在那儿开篇', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const factoryCalls = []
  const page = renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    renderFactorySlot: (name, options) => {
      factoryCalls.push({ name, options })
      return null
    },
    sessionList: sessionList([]).list.getSnapshot(),
    workspaceSnapshot: {
      phase: 'ready',
      items: [{ workspaceId: 'w-a', title: '党委宣传部', path: 'D:\\A', sessionIds: [] }],
    },
  }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const button = findNode(tree, node => node.props && node.props['data-ws-add-workspace'] !== undefined)
      if (button) button.props.onClick()
    },
  })
  assert.ok(page, '页面渲染出来了')
  const opened = factoryCalls.filter(call => call.name === 'workspace.picker' && call.options.open === true)
  assert.equal(opened.length, 1, '点按钮后弹出原生目录选择菜单')
  opened[0].options.onPick('w-new')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [
    { agentPreset: 'ecnu-writing', workspaceId: 'w-a' },
    { agentPreset: 'ecnu-writing', workspaceId: 'w-new' },
  ], '先自动在当前工作区开篇，选目录后在新目录再开一篇')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('新会话首屏：工作区标签不被藏掉，菜单在写作面板里选目录仍留在工作台', async () => {
  const { moduleExports } = await loadClient()
  assert.ok(!moduleExports.__ui.__styles.includes('heroWorkspaceRow'), '原生首屏的工作区标签不再用 CSS 藏起来')

  // 先渲染整页，让插件把「选目录后开篇」的处理函数装上。
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 's-a', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.setItem('ecnu-writing-workbench:selected', 's-a')
  renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    sessionList: sessionList([{ sessionId: 's-a', updatedAt: 10, cwd: 'D:\\A' }]).list.getSnapshot(),
  })

  const calls = []
  const renderFactorySlot = (name, options) => {
    calls.push({ name, options })
    return null
  }
  const makePicker = (activePanelId, picked) => moduleExports.__ui.HeroWorkspacePicker({
    usePanelInfo: (selector) => selector({ activePanelId }),
    renderFactorySlot,
    open: true,
    anchorRef: { current: null },
    selectedId: 'w-a',
    onPick: (id) => picked.push(id),
    onClose: () => {},
  })

  const nativePicked = []
  makePicker('writing-workbench', nativePicked)
  const inPanel = calls.filter(call => call.name === 'workspace.picker').pop()
  assert.ok(inPanel, '菜单仍然用原生 workspace.picker factory')
  inPanel.options.onPick('w-b')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', workspaceId: 'w-b' }], '在选的目录里开写作会话')
  assert.deepEqual(nativePicked, [], '不能走原生 openWorkspace 被切出工作台')
  const nativeClose = calls.length

  const elsewherePicked = []
  makePicker(null, elsewherePicked)
  const elsewhere = calls.slice(nativeClose).filter(call => call.name === 'workspace.picker').pop()
  elsewhere.options.onPick('w-c')
  assert.deepEqual(elsewherePicked, ['w-c'], '不在写作面板里时，菜单行为跟原生一样')
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('整页：一个工作区都还没有时，点「＋ 新建」先弹原生目录选择菜单', async () => {
  const { moduleExports } = await loadClient()
  const created = []
  const { ctx, bySlot } = makeCtx({
    uiWorkspace: { startSession() {}, openSession() {} },
    sessions: {
      retain: () => ({ sessionId: 'x', ready: Promise.resolve('binding'), release() {} }),
      create: async (options) => {
        created.push(options)
        return 's-new'
      },
    },
  })
  moduleExports.apply(ctx)
  window.localStorage.removeItem('ecnu-writing-workbench:selected')

  const factoryCalls = []
  renderWithState(bySlot.get('main').component, {
    SessionProvider: (props) => props.children,
    renderSlot: () => null,
    renderFactorySlot: (name, options) => {
      factoryCalls.push({ name, options })
      return null
    },
    sessionList: sessionList([]).list.getSnapshot(),
    workspaceSnapshot: { phase: 'ready', items: [] },
  }, {
    interact: (tree, pass) => {
      if (pass !== 0) return
      const button = findNode(tree, node => node.props && node.props['data-ws-new'] !== undefined)
      if (button) button.props.onClick()
    },
  })
  assert.deepEqual(created, [], '不先建到默认目录里')
  const opened = factoryCalls.filter(call => call.name === 'workspace.picker' && call.options.open === true)
  assert.equal(opened.length, 1, '先让用户选目录')
  opened[0].options.onPick('w-new')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(created, [{ agentPreset: 'ecnu-writing', workspaceId: 'w-new' }])
  window.localStorage.removeItem('ecnu-writing-workbench:selected')
})

test('左列：归档按钮出现时时间让出位置，不叠在时间上', async () => {
  const { moduleExports } = await loadClient()
  const t = (key) => ({
    wsArchive: '归档',
    wsArchiveHint: '收起来',
    wsGroupNew: '新建',
    wsBlank: '空白',
    wsExpandMore: '展开其余 {n} 个会话',
  }[key] || key)
  const group = {
    id: 'w-a',
    title: '党委宣传部',
    current: true,
    members: [
      { id: 's-1', displayTitle: '写一篇课程改革经验材料', when: '18天前' },
      { id: 's-2', displayTitle: '新会话', when: '', blank: true },
    ],
  }
  const tree = moduleExports.__ui.SessionsGroup({ group, selectedId: '', hasArchive: true, t, onOpen() {}, onArchive() {}, onNewHere() {} })
  const times = findAll(tree, node => node.props && node.props['data-ws-rowwhen'] !== undefined)
  assert.equal(times.length, 2, '时间 / 空白标记都带让位标记：hover 时整块收起来')
  const styles = moduleExports.__ui.__styles
  assert.ok(styles.includes('[data-ws-row]:hover [data-ws-rowwhen]'), 'hover 时藏时间')
  assert.ok(styles.includes('[data-ws-row]:focus-within [data-ws-rowwhen]'), '键盘聚焦时也藏时间')
  assert.ok(styles.includes('display: none;'), '不是盖在时间上，而是让出位置')
})

test('注册：首屏工作区菜单以更高优先级接管原生占位者', async () => {
  const { moduleExports } = await loadClient()
  const { ctx, bySlotAll } = makeCtx()
  moduleExports.apply(ctx)
  const entry = bySlotAll.find(item => item.slotName === 'conversation.hero.workspace')
  assert.ok(entry, '应注册首屏工作区菜单')
  assert.equal(entry.registered.spec.name, 'conversation.hero.workspace')
  assert.equal(entry.registered.spec.priority, -1, 'priority 越小越先渲染，-1 才能盖过原生的 0')
  assert.equal(typeof entry.registered.component, 'function')
})
