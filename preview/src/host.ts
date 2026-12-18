/**
 * 浏览器端宿主替身：加载真实的 packages/writing-assistant/lib/client.js，
 * 提供 __ModuleLoader__ 与 apply(ctx) 所需的 slots / locale / inject / get。
 * 这里不复制任何 UI 代码——预览看到的组件与样式都来自插件本体。
 */
import type { Component, ModuleLoaderSpec, PluginApi, PreviewHost, TabParams } from './types.js'

export interface BootHostOptions {
  /** 打开右侧栏页签时回调（流程演练场景据此切换真实 VerificationPanel 的入口）。 */
  onOpenTab?: (sessionId: string, kind: string, options?: { params?: TabParams }) => void
  /** 记录宿主调用，便于调试与自动化断言。 */
  onCall?: (entry: { method: string; args: unknown[] }) => void
}

export async function bootHost(options: BootHostOptions = {}): Promise<PreviewHost> {
  let spec: ModuleLoaderSpec | null = null
  window.__ModuleLoader__ = {
    load(loaded) {
      spec = loaded
    },
  }
  const clientUrl = (window.__PREVIEW_STATIC__ === true ? './client.js' : '/client.js') + '?t=' + Date.now()
  await import(clientUrl)
  if (!spec) throw new Error('client.js 未调用 __ModuleLoader__.load')
  const loadedSpec = spec as ModuleLoaderSpec

  const React = window.React
  const dictionaries: Record<string, unknown> = {}
  const components: Record<string, Component<any>> = {}
  const tabTypes: unknown[] = []
  const calls: Array<{ method: string; args: unknown[] }> = []
  const recordCall = (method: string, args: unknown[]): void => {
    const entry = { method, args }
    calls.push(entry)
    options.onCall?.(entry)
  }

  const api: PluginApi = loadedSpec.factory((name: string) => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return window.ReactJsxRuntime || undefined
    throw new Error('预览宿主未提供模块：' + name)
  })

  const ctx = {
    effect(fn: () => void | (() => void)) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    locale: {
      register(namespace: string, dictionary: unknown) {
        dictionaries[namespace] = dictionary
        return () => {}
      },
      bind(namespace: string) {
        const entry = dictionaries[namespace] as { zh?: Record<string, string>; en?: Record<string, string> } | undefined
        const table = entry?.zh ?? entry?.en ?? {}
        return (key: string) => table[key] ?? key
      },
    },
    inject(_deps: string[], callback: (scope: any) => void) {
      callback({
        effect(fn: () => void | (() => void)) {
          const dispose = fn()
          return typeof dispose === 'function' ? dispose : () => {}
        },
        sidebarRightTabs: {
          register(definition: unknown) {
            tabTypes.push(definition)
            return () => {}
          },
        },
      })
    },
    get(name: string) {
      if (name === 'uiWorkspace') {
        return {
          startSession(...args: unknown[]) {
            recordCall('startSession', args)
            return true
          },
          openSession(sessionId: string) {
            recordCall('openSession', [sessionId])
            return true
          },
        }
      }
      if (name === 'sessions') {
        return {
          create(...args: unknown[]) {
            recordCall('sessions.create', args)
            return true
          },
        }
      }
      if (name === 'sidebarRight') {
        return {
          openTabIn(sessionId: string, kind: string, openOptions?: { params?: TabParams }) {
            recordCall('openTabIn', [sessionId, kind, openOptions])
            options.onOpenTab?.(sessionId, kind, openOptions)
          },
          tabsIn() {
            return [{ id: 'preview-tab', kind: 'writingVerification' }]
          },
        }
      }
      return undefined
    },
    slots: {
      inject(slot: string, register: () => { registered?: { key?: string; id?: string }; component: Component<any> }) {
        const { registered, component } = register()
        components[slot] = component
        const key = registered && (registered.key ?? registered.id)
        if (key) components[slot + '#' + key] = component
      },
      register(registered: unknown, component: Component<any>) {
        return { registered, component }
      },
    },
  }

  api.apply(ctx)

  // 与真实宿主一样，把插件内嵌样式表注入页面（只注入一次）。
  let styleEl = document.getElementById('writing-workbench-plugin-styles')
  if (!styleEl) {
    styleEl = document.createElement('style')
    styleEl.id = 'writing-workbench-plugin-styles'
    document.head.appendChild(styleEl)
  }
  styleEl.textContent = api.__ui.__styles

  const registeredDict = (dictionaries.writingWorkbench ?? Object.values(dictionaries)[0] ?? {}) as { zh?: Record<string, string>; en?: Record<string, string> }
  const dict = registeredDict.zh ?? registeredDict.en ?? {}
  const t = (key: string): string => dict[key] ?? key

  return { api, components, t, dictionaries, tabTypes, calls, spec: loadedSpec }
}
