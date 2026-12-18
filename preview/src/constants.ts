/** 与插件 client.js 约定的本地存储键与窗口事件名（必须保持一致）。 */
export const SNAPSHOT_KEY = 'ecnu-writing-workbench:snapshot'
export const SNAPSHOT_EVENT = 'ecnu-writing-workbench:snapshot'
export const DOCK_FOCUS_EVENT = 'ecnu-writing-workbench:focus-dock'
export const WORD_FORMAT_KEY = 'ecnu-writing-workbench:word-format'

/** 「整套流程演练」场景固定的会话号；服务端模拟库按它保存当前流程任务。 */
export const FLOW_SESSION = 'preview-flow'

export const FIVE_STEPS = ['明确任务', '收集素材', '拟定提纲', '撰写初稿', '征求意见'] as const
