/**
 * 浏览器端流程控制（React 组件 + 小型状态仓库）。
 * 这不是插件 UI：它是预览壳，用来驱动服务端真实 core 模拟。
 */
import { FLOW_SESSION, FIVE_STEPS, SNAPSHOT_EVENT, SNAPSHOT_KEY } from './constants.js'
import type { FlowActionRequest, FlowPlanStep, FlowStatePayload, StaticFlowData } from './flow-types.js'
import type { Component, TabParams, WorkbenchState } from './types.js'

const React = window.React
const h = React.createElement

export function publishSnapshot(sessionId: string, state: WorkbenchState): void {
  const payload = JSON.stringify({ at: Date.now(), state })
  try {
    localStorage.setItem(SNAPSHOT_KEY, payload)
    localStorage.setItem(`${SNAPSHOT_KEY}:${sessionId}`, payload)
  } catch {
    /* 无存储权限时只影响跨刷新保留快照。 */
  }
  try {
    window.dispatchEvent(new Event(SNAPSHOT_EVENT))
  } catch {
    /* 老环境没有 Event 时忽略。 */
  }
}

export interface FlowUiSnapshot {
  data: FlowStatePayload | null
  loading: boolean
  busy: boolean
  error: string
  tabParams: TabParams
  tabSeq: number
}

export class FlowStore {
  private snapshot: FlowUiSnapshot = {
    data: null,
    loading: false,
    busy: false,
    error: '',
    tabParams: { focus: 'C005' },
    tabSeq: 0,
  }
  private listeners = new Set<() => void>()
  private staticData: StaticFlowData | null = null
  private staticIndex = 0
  readonly sessionId: string

  constructor(sessionId: string = FLOW_SESSION) {
    this.sessionId = sessionId
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): FlowUiSnapshot {
    return this.snapshot
  }

  private emit(patch: Partial<FlowUiSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  private adopt(payload: FlowStatePayload): void {
    if (payload && payload.state) publishSnapshot(this.sessionId, payload.state)
    this.emit({
      data: payload,
      loading: false,
      error: payload && payload.ok === false && payload.error ? payload.error : '',
    })
  }

  /** 静态部署版：挂载内嵌的 15 步快照（不依赖后端）。 */
  attachStatic(data: StaticFlowData): void {
    this.staticData = data
    this.staticIndex = 0
    const first = data.steps[0]
    if (first) this.adopt(first)
  }

  getStaticData(): StaticFlowData | null {
    return this.staticData
  }

  private advanceStatic(index: number): FlowStatePayload | null {
    if (!this.staticData) return null
    const bounded = Math.max(0, Math.min(this.staticData.steps.length - 1, index))
    this.staticIndex = bounded
    const payload = this.staticData.steps[bounded] ?? null
    if (payload) this.adopt(payload)
    return payload
  }

  private async staticAction(request: FlowActionRequest): Promise<FlowStatePayload | null> {
    if (this.snapshot.busy) return null
    this.emit({ busy: true, error: '' })
    try {
      if (request.action === 'reset') return this.advanceStatic(0)
      if (request.action === 'step') return this.advanceStatic(this.staticIndex + 1)
      if (request.action === 'run') return this.advanceStatic((this.staticData ? this.staticData.steps.length : 1) - 1)
      this.emit({ error: '在线演示为静态流程快照，不支持手动标记核实项。', busy: false })
      return null
    } finally {
      if (this.snapshot.busy) this.emit({ busy: false })
    }
  }

  async refresh(): Promise<void> {
    if (this.staticData) {
      this.emit({ loading: false })
      return
    }
    this.emit({ loading: true })
    try {
      const response = await fetch('/__flow/state?session=' + encodeURIComponent(this.sessionId))
      const payload = await response.json() as FlowStatePayload
      this.adopt(payload)
    } catch (error) {
      this.emit({ loading: false, error: '无法连接流程模拟后端：' + (error instanceof Error ? error.message : String(error)) })
    }
  }

  async action(request: FlowActionRequest): Promise<FlowStatePayload | null> {
    if (this.staticData) return this.staticAction(request)
    if (this.snapshot.busy) return null
    this.emit({ busy: true, error: '' })
    try {
      const response = await fetch('/__flow/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...request, sessionId: this.sessionId }),
      })
      let payload: FlowStatePayload
      try {
        payload = await response.json() as FlowStatePayload
      } catch {
        throw new Error('服务器没有返回 JSON（HTTP ' + response.status + '）')
      }
      if (!response.ok && !payload.state) {
        this.emit({ error: payload.error || '请求失败（HTTP ' + response.status + '）', busy: false })
        return null
      }
      this.adopt(payload)
      return payload
    } catch (error) {
      this.emit({ error: error instanceof Error ? error.message : String(error), busy: false })
      return null
    } finally {
      if (this.snapshot.busy) this.emit({ busy: false })
    }
  }

  step(): Promise<FlowStatePayload | null> {
    return this.action({ action: 'step', sessionId: this.sessionId })
  }

  reset(): Promise<FlowStatePayload | null> {
    return this.action({ action: 'reset', sessionId: this.sessionId })
  }

  autoRun(): Promise<FlowStatePayload | null> {
    return this.action({ action: 'run', sessionId: this.sessionId })
  }

  setTabParams(params: TabParams): void {
    this.emit({ tabParams: params, tabSeq: this.snapshot.tabSeq + 1 })
  }
}

export function useFlowStore(store: FlowStore): FlowUiSnapshot {
  const [snap, setSnap] = React.useState<FlowUiSnapshot>(() => store.getSnapshot())
  React.useEffect(() => {
    const update = (): void => setSnap(store.getSnapshot())
    update()
    return store.subscribe(update)
  }, [store])
  return snap
}

export interface FlowBarProps {
  store: FlowStore
}

export const FlowBar: Component<FlowBarProps> = ({ store }) => {
  const snap = useFlowStore(store)
  const data = snap.data
  const task = data && data.state ? data.state.task ?? null : null
  const stepNow = task && typeof task.step === 'number' ? task.step : 0
  const done = Boolean(data && data.done)
  const next: FlowPlanStep | null = data && !done ? data.plan[data.stepIndex] ?? null : null
  const logs = data ? data.logs : []
  const last = logs.length > 0 ? logs[logs.length - 1] : null
  const disabled = !data || snap.busy
  const stepList = FIVE_STEPS.map((name, index) => {
    const n = index + 1
    let state = 'todo'
    if (task) {
      if (stepNow >= 6 || stepNow > n) state = 'done'
      else if (stepNow === n) state = 'now'
    }
    return h('li', {
      key: name,
      className: 'flow-step flow-step-' + state,
      'data-flow-step': String(n),
      'data-flow-step-state': state,
    }, [
      h('span', { key: 'n', className: 'flow-step-no' }, state === 'done' ? '✓' : String(n)),
      h('span', { key: 't' }, name),
    ])
  })
  let message = ''
  let messageTone = ''
  if (snap.error) {
    message = '出错：' + snap.error
    messageTone = 'error'
  } else if (!data) {
    message = snap.loading ? '正在连接流程模拟后端…' : '等待流程模拟后端…'
  } else if (last) {
    message = last.ok ? last.message : '失败：' + last.message
    messageTone = last.ok ? '' : 'error'
  } else if (next) {
    message = '待执行：' + next.tool + ' · ' + next.hint
  } else {
    message = '整套流程：建任务→选素材→选写法→提纲→确认→初稿→审计→核实→修订复审→批准→导出'
  }
  return h('div', { className: 'flow-box', 'data-flow-bar': '' }, [
    h('div', { key: 'main', className: 'flow-row' }, [
      h('span', { key: 'brand', className: 'flow-brand' }, '流程模拟'),
      h('span', {
        key: 'status',
        className: 'flow-status',
        'data-flow-status': task ? task.status : '',
        'data-flow-current-step': String(stepNow),
      }, task ? `${task.status_label ?? task.status} · ${task.id}` : (snap.loading ? '读取中…' : '尚未开始')),
      h('ol', { key: 'steps', className: 'flow-steps', 'aria-label': '五步流程' }, stepList),
      h('span', { key: 'g', className: 'flow-spacer' }),
      h('button', {
        key: 'next',
        type: 'button',
        className: 'flow-btn flow-btn-primary',
        'data-flow-action': 'next',
        disabled: disabled || !next || done,
        title: next ? next.hint : '流程已完成',
        onClick: () => { void store.step() },
      }, next ? `下一步：${next.title}` : (done ? '流程已完成' : '下一步')),
      h('button', {
        key: 'auto',
        type: 'button',
        className: 'flow-btn',
        'data-flow-action': 'auto',
        disabled: disabled || done,
        onClick: () => { void store.autoRun() },
      }, snap.busy ? '运行中…' : '一键跑完'),
      h('button', {
        key: 'reset',
        type: 'button',
        className: 'flow-btn',
        'data-flow-action': 'reset',
        disabled: snap.busy,
        onClick: () => { void store.reset() },
      }, '重置流程'),
    ]),
    h('div', { key: 'sub', className: 'flow-row flow-row-sub' }, [
      h('span', {
        key: 'msg',
        className: 'flow-msg' + (messageTone === 'error' ? ' is-error' : ''),
        'data-flow-message': messageTone === 'error' ? 'error' : (last ? last.stepId : ''),
      }, message),
      h('details', { key: 'log', className: 'flow-log' }, [
        h('summary', { key: 's' }, `动作日志 ${logs.length}`),
        h('ol', { key: 'ol', className: 'flow-log-list', 'data-flow-log': '' }, logs.map((entry, index) => h('li', {
          key: `${index}-${entry.stepId}`,
          className: entry.ok ? '' : 'is-error',
        }, [
          h('span', { key: 't', className: 'flow-log-title' }, `${entry.tool} · ${entry.title}`),
          h('span', { key: 'm' }, entry.message),
        ]))),
      ]),
    ]),
  ])
}
