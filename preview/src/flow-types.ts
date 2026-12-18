import type { WorkbenchState } from './types.js'

/** 流程计划里的一步（由服务端从真实 core 动作生成，前端只负责展示与触发）。 */
export interface FlowPlanStep {
  id: string
  stage: number
  title: string
  hint: string
  tool: string
}

export interface FlowLogEntry {
  at: string
  stepId: string
  title: string
  message: string
  tool?: string
  ok: boolean
}

export interface FlowStatePayload {
  ok: boolean
  sessionId: string
  state: WorkbenchState
  plan: FlowPlanStep[]
  stepIndex: number
  done: boolean
  logs: FlowLogEntry[]
  error?: string
}

export type FlowActionRequest =
  | { action: 'step'; sessionId?: string }
  | { action: 'run'; sessionId?: string }
  | { action: 'reset'; sessionId?: string }
  | { action: 'mark'; claimId: string; status: 'confirmed' | 'flagged' | 'ignored' | 'pending'; note?: string; by?: string }
  | { action: 'cancel'; note?: string }

export type FlowActionResponse = FlowStatePayload

export interface ApiStateResponse {
  ok: boolean
  state?: WorkbenchState
  error?: string
}

/** 静态部署版内嵌的数据：15 步真实 core 快照 + 个性化指令 + 素材正文。 */
export interface StaticPreferences {
  text: string
  path: string
  updatedAt: number | null
}

export interface StaticFlowData {
  generatedAt: string
  steps: FlowStatePayload[]
  preferences: StaticPreferences
  documents: Record<string, string>
}
