/**
 * 完整应用界面外壳（模拟宿主窗口 + 三栏布局）：
 *   顶部栏 / 左侧写作会话（真实 SessionsColumn） / 中间对话+输入框（真实 dock 与摘要卡） / 右侧工具面板（真实 VerificationPanel 图标轨）。
 * 除宿主外壳与模拟对话流外，界面组件都直接来自真实 client.js。
 */
import { FLOW_SESSION } from './constants.js'
import { useFlowStore, type FlowStore } from './flow-ui.js'
import type { Component, PreviewBlock, PreviewHost, TaskState, WorkbenchState } from './types.js'

const React = window.React
const h = React.createElement

function blockOf(state: WorkbenchState): PreviewBlock {
  return {
    kind: 'tool-result',
    callId: 'preview-flow',
    content: [{
      type: 'text',
      text: `工作台\n\n<writing_workbench>\n${JSON.stringify(state)}\n</writing_workbench>`,
    }],
  }
}

function rowsOf(task: TaskState | null): Array<Record<string, unknown>> {
  if (!task) {
    return [{ id: FLOW_SESSION, displayTitle: '新会话', blank: true, when: '刚刚' }]
  }
  return [{
    id: FLOW_SESSION,
    displayTitle: String(task.request || '未命名写作').slice(0, 32),
    blank: false,
    status: task.status,
    statusLabel: task.status_label ?? task.status,
    step: typeof task.step === 'number' ? task.step : null,
    when: '刚刚',
  }]
}

const WORKSPACES = [{
  id: 'w-flow',
  title: '示例目录',
  path: '',
  sessionIds: [FLOW_SESSION],
}]

export interface AppShellProps {
  store: FlowStore
  host: PreviewHost
}

export const AppShell: Component<AppShellProps> = ({ store, host }) => {
  const snap = useFlowStore(store)
  const [leftOpen, setLeftOpen] = React.useState(true)
  const [rightOpen, setRightOpen] = React.useState(true)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)

  const data = snap.data
  const state = data ? data.state : null
  const task = state ? state.task ?? null : null
  const logs = data ? data.logs : []
  const logCount = logs.length
  const taskId = task ? task.id : ''

  React.useEffect(() => {
    const node = scrollRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [logCount, taskId])

  const handleNew = (): void => {
    void store.reset().then(() => {
      store.setTabParams({ focus: 'C005' })
    })
  }

  if (!state) {
    return h('div', { className: 'app-shell app-shell-loading', 'data-app-shell': '', 'data-app-ready': 'false' }, [
      h('div', { key: 'l', className: 'app-loading-card' }, [
        h('div', { key: 't', className: 'app-loading-title' }, snap.error ? '预览模拟后端不可用' : '正在连接工作台…'),
        snap.error ? h('div', { key: 'e', className: 'app-loading-error' }, snap.error) : null,
      ]),
    ])
  }

  const SessionsColumn = host.api.__ui.SessionsColumn as Component<any> | undefined
  const HomeHero = host.api.__ui.HomeHero as Component<any> | undefined
  const Card = host.components['tool.call.toolview#writing_workbench']
  const Dock = host.components['conversation.input.dock']
  const Panel = host.components['sidebar.right.pane.tab']

  const tabParams = snap.tabParams
  const useTabInfo = () => ({
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-main', isFloating: false },
    tab: { navigation: { params: tabParams } },
  })

  const topbar = h('header', { key: 'topbar', className: 'app-topbar', 'data-app-topbar': '' }, [
    h('div', { key: 'l', className: 'app-topbar-left' }, [
      h('button', {
        key: 'menu',
        type: 'button',
        className: 'app-icon-btn',
        title: leftOpen ? '收起会话栏' : '展开会话栏',
        'aria-label': leftOpen ? '收起会话栏' : '展开会话栏',
        'data-app-toggle-left': '',
        onClick: () => setLeftOpen((value) => !value),
      }, '☰'),
      h('span', { key: 'logo', className: 'app-logo', 'aria-hidden': 'true' }, '✎'),
      h('span', { key: 'brand', className: 'app-brand' }, '写作工作台'),
    ]),
    h('div', { key: 'c', className: 'app-topbar-center' }, [
      h('div', { key: 'addr', className: 'app-address', 'data-app-address': '', title: task ? (task.request ?? '') : '示例目录 · 新会话' }, [
        h('span', { key: 'i', className: 'app-address-icon', 'aria-hidden': 'true' }, '▤'),
        h('span', { key: 't', className: 'app-address-text' }, task ? (task.request || task.id) : '示例目录 · 新会话'),
      ]),
    ]),
    h('div', { key: 'r', className: 'app-topbar-right' }, [
      task ? h('span', { key: 'pill', className: 'app-status-pill', 'data-app-status': task.status }, task.status_label ?? task.status) : null,
      h('button', {
        key: 'panel',
        type: 'button',
        className: 'app-icon-btn',
        title: rightOpen ? '收起右侧工具' : '展开右侧工具',
        'aria-label': rightOpen ? '收起右侧工具' : '展开右侧工具',
        'data-app-toggle-right': '',
        onClick: () => setRightOpen((value) => !value),
      }, '◫'),
      h('span', { key: 'win', className: 'app-window-controls', 'aria-hidden': 'true' }, [
        h('span', { key: 'min' }, '─'),
        h('span', { key: 'max' }, '□'),
        h('span', { key: 'close' }, '×'),
      ]),
    ]),
  ])

  const left = leftOpen ? h('aside', { key: 'left', className: 'app-left', 'data-app-left': '' }, [
    SessionsColumn ? h(SessionsColumn, {
      key: 'sessions',
      rows: rowsOf(task),
      unbound: [],
      t: host.t,
      onNew: handleNew,
      onOpen: () => {},
      selectedId: FLOW_SESSION,
      width: '100%',
      undo: null,
      onUndo: () => {},
      archivedCount: 0,
      blankCount: 0,
      workspaces: WORKSPACES,
      currentWorkspaceId: 'w-flow',
      onPickWorkspace: () => {},
      renderFactorySlot: () => null,
      collapsed: false,
      onToggle: () => setLeftOpen(false),
    }) : h('div', { key: 'empty', className: 'app-left-fallback' }, '写作会话'),
  ]) : null

  const messages = []
  if (task) {
    messages.push(h('div', { key: 'user', className: 'app-msg app-msg-user' }, [
      h('div', { key: 'role', className: 'app-msg-role' }, '我'),
      h('div', { key: 'bubble', className: 'bubble app-bubble' }, task.request ?? ''),
    ]))
    if (Card) {
      messages.push(h('div', { key: 'workbench', className: 'app-msg app-msg-assistant' }, [
        h('div', { key: 'role', className: 'app-msg-role' }, '助手 · 调用 ', h('code', null, 'writing_workbench')),
        h('div', { key: 'card', className: 'tool-card app-card' }, h(Card, {
          sessionId: FLOW_SESSION,
          block: blockOf(state),
          t: host.t,
        })),
      ]))
    }
    logs.forEach((entry, index) => {
      messages.push(h('div', {
        key: `log-${index}-${entry.stepId}`,
        className: 'app-msg app-msg-assistant' + (entry.ok ? '' : ' is-error'),
      }, [
        h('div', { key: 'role', className: 'app-msg-role' }, '助手 · ' + (entry.tool ?? '')),
        h('div', { key: 'bubble', className: 'bubble app-bubble' }, entry.message),
      ]))
    })
  }

  const center = h('main', { key: 'center', className: 'app-center', 'data-app-center': '' }, [
    h('div', { key: 'scroll', className: 'app-chat-scroll', 'data-app-chat': '', ref: scrollRef }, task
      ? h('div', { key: 'msgs', className: 'app-messages' }, messages)
      : h('div', { key: 'hero', className: 'app-hero', 'data-app-hero': '' },
        HomeHero ? h(HomeHero, { key: 'home', t: host.t }) : '首页组件未加载')),
    h('div', { key: 'composer-wrap', className: 'app-composer-wrap' }, [
      Dock ? h('div', { key: 'dock', className: 'app-dock' }, h(Dock, {
        sessionId: FLOW_SESSION,
        useProjection: () => 'ecnu-writing',
        t: host.t,
        onNew: handleNew,
        onOpenSession: () => true,
      })) : null,
      h('div', { key: 'composer', className: 'app-composer', 'data-app-composer': '' }, [
        h('textarea', {
          key: 'input',
          className: 'app-composer-input',
          rows: 2,
          placeholder: '说说要写什么材料……',
          'aria-label': '写作需求输入框（预览占位，流程由顶部流程模拟驱动）',
          title: '预览占位：真实输入框由宿主提供',
        }),
        h('div', { key: 'bar', className: 'app-composer-bar' }, [
          h('span', { key: 'plus', className: 'app-composer-chip', title: '添加素材（预览占位）' }, '＋'),
          h('span', { key: 'src', className: 'app-composer-chip', title: '选择素材（预览占位）' }, '▤'),
          h('span', { key: 'grow', className: 'app-composer-grow' }),
          h('span', { key: 'hint', className: 'app-composer-hint' }, task ? (task.status_label ?? '') : '点击顶部「下一步」开始整套流程'),
          h('span', { key: 'send', className: 'app-composer-send', 'aria-hidden': 'true' }, '↑'),
        ]),
      ]),
    ]),
  ])

  const right = rightOpen ? h('aside', { key: 'right', className: 'app-right', 'data-app-right': '' }, [
    Panel ? h(Panel, {
      key: 'panel-' + snap.tabSeq,
      sessionId: FLOW_SESSION,
      t: host.t,
      useTabInfo,
    }) : null,
  ]) : null

  return h('div', {
    className: 'app-shell',
    'data-app-shell': '',
    'data-app-ready': snap.busy ? 'busy' : 'true',
    'data-app-time': String(logCount),
  }, [
    topbar,
    h('div', { key: 'body', className: 'app-body' }, [left, center, right]),
  ])
}
