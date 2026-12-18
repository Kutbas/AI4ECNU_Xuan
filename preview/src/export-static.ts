/**
 * 生成可公开分享的纯静态部署包（preview/site/）：
 * 用真实 core 在独立临时库里跑完 15 步流程，把每一步快照、素材正文与默认个性化指令内嵌成
 * assets/flow-data.json；浏览器端用静态模式回放，不依赖 Node 服务器。
 * 临时库只含合成示例，打包前会清理本机绝对路径。
 */
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FLOW_SESSION } from './constants.js'
import type { FlowStatePayload, StaticFlowData } from './flow-types.js'
import { Simulation } from './sim.js'
import type { WorkbenchState } from './types.js'

const PREVIEW_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = resolve(PREVIEW_DIR, '..')
const OUT_DIR = join(PREVIEW_DIR, 'site')
const TMP_SIM_DIR = join(PREVIEW_DIR, '.export-tmp', 'sim')
const PUBLIC_LIBRARY = '~/Documents/EduWork/宣传写作素材库'

function replaceDeep(value: unknown, pairs: Array<[string, string]>): unknown {
  if (typeof value === 'string') {
    let out = value
    for (const [from, to] of pairs) {
      if (from !== '') out = out.split(from).join(to)
    }
    return out
  }
  if (Array.isArray(value)) return value.map((entry) => replaceDeep(entry, pairs))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) out[key] = replaceDeep(entry, pairs)
    return out
  }
  return value
}

async function main(): Promise<void> {
  const sim = new Simulation(PREVIEW_DIR, TMP_SIM_DIR)
  const initial = await sim.reset()
  let payload: FlowStatePayload = await sim.getFlowPayload(FLOW_SESSION)
  const steps: FlowStatePayload[] = [initial ?? payload]
  // 从初始状态（reset 已回到第 0 步）重新逐步跑完整流程，确保每一步快照与日志一致。
  steps.length = 0
  steps.push(payload)
  while (!payload.done) {
    const next = await sim.runStep(FLOW_SESSION)
    if (next.ok === false) throw new Error('生成流程快照失败：' + (next.error || '未知错误'))
    payload = next
    steps.push(payload)
  }

  const core = await sim.getCore()
  const materials = await core.loadMaterials(sim.simRoot)
  const documents: Record<string, string> = {}
  for (const material of materials) {
    const rel = String(material.normalized_path || '').trim()
    if (rel === '') continue
    documents[material.source_id] = await readFile(join(sim.simRoot, rel), 'utf8')
  }
  const prefs = await core.inspectPreferences(sim.simRoot)

  const replacements: Array<[string, string]> = []
  for (const raw of [sim.simRoot, sim.simDir, PREVIEW_DIR, REPO_ROOT]) {
    if (!raw) continue
    replacements.push([raw, PUBLIC_LIBRARY])
    replacements.push([raw.replace(/\\/g, '/'), PUBLIC_LIBRARY])
    replacements.push([raw.replace(/\//g, '\\'), PUBLIC_LIBRARY])
  }
  replacements.sort((a, b) => b[0].length - a[0].length)

  const sanitizedSteps: FlowStatePayload[] = steps.map((step) => {
    const copy = replaceDeep(step, replacements) as FlowStatePayload
    const state: WorkbenchState = copy.state
    if (state.onboarding) {
      state.onboarding.library_root = PUBLIC_LIBRARY
      state.onboarding.inbox_dir = PUBLIC_LIBRARY + '/inbox'
    }
    return copy
  })

  const data: StaticFlowData = {
    generatedAt: new Date().toISOString(),
    steps: sanitizedSteps,
    preferences: {
      text: prefs.text,
      path: PUBLIC_LIBRARY + '/runtime/preferences.md',
      updatedAt: Date.now(),
    },
    documents,
  }

  await rm(OUT_DIR, { recursive: true, force: true }).catch(() => {})
  await mkdir(join(OUT_DIR, 'assets'), { recursive: true })

  const distDir = join(PREVIEW_DIR, 'dist')
  const browserFiles = ['app.js', 'constants.js', 'flow-types.js', 'flow-ui.js', 'host.js', 'shell.js', 'types.js']
  for (const name of browserFiles) {
    await copyFile(join(distDir, name), join(OUT_DIR, 'assets', name))
  }
  const packageRoot = join(REPO_ROOT, 'packages', 'writing-assistant')
  await copyFile(join(packageRoot, 'lib', 'client.js'), join(OUT_DIR, 'assets', 'client.js'))
  const nm = join(packageRoot, 'node_modules')
  await copyFile(join(nm, 'react', 'umd', 'react.development.js'), join(OUT_DIR, 'assets', 'react.development.js'))
  await copyFile(join(nm, 'react-dom', 'umd', 'react-dom.development.js'), join(OUT_DIR, 'assets', 'react-dom.development.js'))
  await writeFile(join(OUT_DIR, 'assets', 'flow-data.json'), JSON.stringify(data), 'utf8')
  await mkdir(join(OUT_DIR, 'assets', 'docs'), { recursive: true })
  for (const [id, text] of Object.entries(documents)) {
    await writeFile(join(OUT_DIR, 'assets', 'docs', id + '.md'), text, 'utf8')
  }

  let html = await readFile(join(PREVIEW_DIR, 'index.html'), 'utf8')
  html = html
    .replace('src="/vendor/react.development.js"', 'src="./assets/react.development.js"')
    .replace('src="/vendor/react-dom.development.js"', 'src="./assets/react-dom.development.js"')
    .replace(
      '<script type="module" src="/preview/dist/app.js"></script>',
      '<script>window.__PREVIEW_STATIC__ = true;</script>\n  <script type="module" src="./assets/app.js"></script>',
    )
    .replaceAll('完整界面 · 真实 client.js · 真实 core 模拟', '在线演示 · 真实界面组件 · 流程快照')
  await writeFile(join(OUT_DIR, 'index.html'), html, 'utf8')

  await rm(join(PREVIEW_DIR, '.export-tmp'), { recursive: true, force: true }).catch(() => {})
  console.log('静态部署包已生成：' + OUT_DIR + '（' + sanitizedSteps.length + ' 步流程快照，' + materials.length + ' 篇合成素材）')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
