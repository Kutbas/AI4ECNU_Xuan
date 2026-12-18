/**
 * 预览用到的插件数据结构与最小 React/DOM 类型声明。
 * 插件本体是零构建的 client.js，没有类型导出；这里按它实际消费的快照形状声明，
 * 方便预览、模拟流程与场景共享同一套类型。
 */

export interface MaterialBrief {
  id: string
  title: string
  category?: string
  topics?: string[]
  method?: string | null
  status?: string
  access?: string
  origin?: unknown
  paragraphs?: number
  images?: number
  conversion?: string | null
}

export interface MethodBrief {
  id: string
  name: string
  skill?: string | null
  slots?: string[]
  when?: string[]
  avoid?: string[]
  evidence?: string[]
  samples?: unknown[]
  custom?: boolean
}

export interface VerificationReview {
  status: string
  note?: string
  by?: string
  at?: string | null
}

export interface VerificationItem {
  id?: string
  support: string
  text: string
  reason?: string
  evidence?: string
  facts_missing?: string[]
  sources?: string[]
  auto_located?: boolean
  review?: VerificationReview
}

export interface VerificationState {
  total: number
  all?: number
  counts?: Record<string, number>
  summary?: Record<string, number> | null
  audited_at?: string | null
  items: VerificationItem[]
  truncated?: boolean
  legacy?: boolean
  claims?: number
}

export interface OutlineInfo {
  version: number
  preview: string
  approved: boolean
}

export interface DraftInfo {
  version: number
  chars: number
  preview: string
  claims: number
  created_at?: string
}

export interface TaskAuditState {
  summary?: Record<string, number> | null
  issues?: Array<Record<string, unknown>>
}

export interface TaskState {
  id: string
  status: string
  status_label?: string
  step?: number
  step_name?: string
  request?: string
  constraints?: Record<string, unknown>
  sources?: string[]
  no_sources?: boolean
  sources_note?: string | null
  method?: string | null
  method_reason?: string[]
  outline?: OutlineInfo
  draft?: DraftInfo | null
  audit?: TaskAuditState | null
  verification?: VerificationState | null
  history?: unknown[]
  approved_by?: string | null
  exports?: string[]
}

export interface TaskBrief {
  id: string
  title: string
  status: string
  status_label?: string
  step?: number
  step_name?: string
  updated_at?: string | null
  session_id?: string | null
}

export interface CorpusState {
  label: string
  materials: number
  paragraphs: number
  images: number
  warnings: string[]
}

export interface OnboardingChannel {
  id: string
  title: string
  hint: string
}

export interface OnboardingState {
  isEmpty: boolean
  library_root: string
  inbox_dir: string
  channels: OnboardingChannel[]
}

export interface WorkbenchState {
  kind: string
  version?: number
  generated_at?: string
  session_id?: string | null
  corpus?: CorpusState
  onboarding?: OnboardingState | null
  materials?: MaterialBrief[]
  methods?: MethodBrief[]
  task?: TaskState | null
  tasks?: TaskBrief[]
  guidance?: string[]
  disclaimer?: string[]
  focus_sources?: string[]
}

export interface PreviewBlock {
  kind: string
  callId?: string
  content?: Array<{ type?: string; text?: string }>
  [key: string]: unknown
}

export interface PreferencesPayload {
  ok: boolean
  text?: string
  path?: string
  exists?: boolean
  updatedAt?: number | null
  error?: string
}

export interface SessionListRow {
  displayTitle: string
  blank?: boolean
  updatedAt?: number
  projectionValues?: { agentPreset?: string }
}

export interface SessionListSnapshot {
  ids: string[]
  byId: Record<string, SessionListRow>
}

export interface WorkspaceSnapshot {
  phase: string
  items: Array<{
    workspaceId: string
    title: string
    path: string
    sessionIds: string[]
  }>
  archivedSessionIds: string[]
}

export interface TabParams {
  entry?: string | null
  focus?: string | null
  [key: string]: unknown
}

export interface TabInfo {
  sidebar?: { expanded: boolean; fullscreen: boolean }
  panel?: { id: string; isFloating: boolean }
  tab?: { navigation?: { params?: TabParams } }
}

/** 浏览器里 React / ReactDOM UMD 的最小类型面。 */
export type ReactNode = unknown
export type Component<P = any> = (props: P) => ReactNode

export interface ReactLike {
  createElement(type: any, props?: Record<string, any> | null, ...children: any[]): any
  useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void]
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
  useRef<T>(initial: T): { current: T }
  useMemo<T>(factory: () => T, deps?: readonly unknown[]): T
}

export interface ReactRoot {
  render(node: unknown): void
  unmount(): void
}

export interface ReactDomLike {
  createRoot(container: Element): ReactRoot
}

export interface PluginUi {
  CiteSheet?: Component<any>
  StepBar?: Component<any>
  HomeHero?: Component<any>
  WorkbenchDock?: Component<any>
  __styles: string
  recognizeWordDocument?: (file: File) => Promise<unknown>
  relativeLibraryPath?: (fullPath: string) => string
  [key: string]: unknown
}

export interface PluginApi {
  apply(ctx: unknown): void
  inject?: unknown
  __ui: PluginUi
}

export interface ModuleLoaderSpec {
  factory(require: (name: string) => unknown): PluginApi
  [key: string]: unknown
}

export interface PreviewHost {
  api: PluginApi
  components: Record<string, Component<any>>
  t: (key: string) => string
  dictionaries: Record<string, unknown>
  tabTypes: unknown[]
  calls: Array<{ method: string; args: unknown[] }>
  spec: ModuleLoaderSpec | null
}

declare global {
  interface Window {
    React: ReactLike
    ReactDOM: ReactDomLike
    ReactJsxRuntime?: unknown
    __ModuleLoader__?: { load(spec: ModuleLoaderSpec): void }
    __workbenchPreview?: PreviewHost
    __PREVIEW_STATE__?: WorkbenchState
    __PREVIEW_STATIC__?: boolean
  }
}
