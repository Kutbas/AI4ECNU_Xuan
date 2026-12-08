# DeepSeek Harness 兼容性检查（实测结果）

> 检查时间：2026-11-02。检查对象：EduWork 桌面版内置 DSH 运行时。
> 本文所有结论均来自对**已安装发行包** `node_modules` 中实际代码的读取，不是根据上游网页文档推断。

## 版本与运行形态

| 项 | 实测值 |
| --- | --- |
| 发行产品 | EduWork（ChatECNU-Work 0.2.0-dev.20260909.3） |
| Runtime 包 | `eduwork-product-runtime` 0.2.1-rc.3 |
| DSH 版本 | `0.2.1-rc.3` |
| dshCommit | `1f81c047fc48fa190a683e469daa699857e9afe8`（见 `.chatecnu-dsh-runtime.json`） |
| 安装方式 | **pinned npm 运行时**，非源码仓库；`App/resources/product/d/node_modules` 下为已编译 ESM 产物 |
| 入口 | `node_modules/@deepseek-ai/dsh/lib/bin.js` |
| Cordis | `@deepseek-ai/cordis` 4.0.5（schemastery 3.18.5） |
| Node | v24.9.0（本机 `node --version`）；包声明 `engines.node >= 24.18.0`（以产品内置运行时为准） |
| 编译工具 | **不可用**。发行包只有 `lib/*.js` 构建产物，无 `src/`、无 tsdown/tsc 配置；因此本项目**不引入构建步骤**，直接交付手写 ESM |

**重要结论：没有可修改的上游源码树，也就不存在「改 Agent loop」的诱惑。
所有扩展只能通过 profile 的 `cordis.patch.yml` + 独立 npm/本地包完成，与方案第 11 节要求一致。**

## 插件装载机制（实测）

Profile 位于 `%USERPROFILE%\.dsh\profiles\desktop\`：

```text
profiles/desktop/
├── package.json          # dsh.profile.bundles: [@deepseek-ai/dsh-base, @deepseek-ai/dsh-web-app]
├── cordis.yml            # 空树 `[]`，由 patch 层组合而成
├── cordis.patch.yml      # ← 用户/插件层：id 定向覆盖、disabled、insert 列表
├── pnpm-workspace.yaml   # nodeLinker: hoisted
├── pnpm-lock.yaml
└── .plugin-manager/logs/ # 证明 install/uninstall 走 pnpm
```

- 装载顺序：`dsh.profile.bundles` → `cordis.patch.yml` → `--patch` overlay。
- 条目形态：`- id: <entry-id>`、`name: <npm 包名>`、`config: {...}`；新增插件写 `- insert: [{id, name, config}]`。
- 第三方插件实例：`@eduwork/dsh-mail`、`@eduwork/dsh-knowledge-studio`、`@chatecnu-work/dsh-tool-ecnu-campus-search` 均以该形态接入。
- **本机曾成功以 `link:` 方式安装本地目录插件**（`.plugin-manager/logs/operation-cIKOBe/pnpm.log` 记录 `+ @local/dsh-annotate 1.0.0 <- E:\DSH\plugin-annotate`），因此本地开发包可被 GUI 直接安装，不必须发布到 registry。
- `plugin_manager` 工具 / 侧边栏「插件」页的 `inspect(spec)` 支持绝对路径读取 `package.json`；**一个包必须声明 `dsh.bundle.patch` 才被识别为 bundle**（否则报 `not-a-bundle`）。
- 安装后默认启用；有 HMR 时立即生效，否则需重启。

## Host 侧：工具注册（实测源码证据）

`@chatecnu-work/dsh-tool-ecnu-campus-search/lib/index.js` 是一个完整的、已在本机运行的最小 Host 工具插件，其形态即本项目采用的形态：

```js
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'tool-ecnu-campus-search'
export const inject = ['tools']

export function apply(ctx, rawConfig = {}) {
  ctx.tools.register(defineTool({
    name: 'ecnu_campus_search',
    description: '...',
    parameters: { keyword: { type: 'string', required: true, description: '...' } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { /* 每字段 required: true */ } },
      render: (_args, value) => [{ type: 'text', text: '...' }],
    },
    timeoutMs: 120_000,
    async execute(args, exec) { /* exec.signal 支持中止 */ },
    presentCall: args => ({ card: 'generic', title: '...', kind: 'execute' }),
    presentResult: (_args, result) => result.isError ? undefined : ({ card: 'generic', title: '...' }),
  }))
}
```

`@deepseek-ai/dsh-tools` README 确认：`defineTool` 声明「模型可见名称 + 描述 + 参数 schema + 规范输出声明 + execute」；
模型参数在执行前校验，非法输入变成普通错误结果；注册即自动进入系统提示的工具 schema 装配；
`output.schema` 支持精简 DSL（`string/number/integer/boolean/null/array/object/json/oneOf`），`output.render` 把规范值渲染为会话内容。

其它可用能力（实测存在，本项目按需取用）：

| 能力 | API | 本项目用法 |
| --- | --- | --- |
| 工具注册表 | `ctx.tools.register` | 全部 12 个工具 |
| 生命周期清理 | `ctx.effect(fn)` | 索引缓存随插件卸载释放 |
| 依赖声明 | `export const inject = ['tools']` | 只依赖 tools，不硬绑 LLM/存储 |
| 权限审批 | 原生 `tools/pre-execute` 通路 | 只读工具不触达；无自动发布/外发动作 |

**未使用**：`ctx.settings`、`ctx.credentials`、`ctx.llm`、`ctx.remote.*`、Typert RPC、`ctx.storage`。
理由：本插件不保存密钥、不调用模型（推理由 Agent loop 完成）、不做后台任务，避开版本敏感面。

## Skills 侧：发现机制（实测已生效）

- 位置：**会话工作目录下的 `.dsh/skills/<name>/SKILL.md`**。
- 实测：把工作目录切到 `Code/ecnu-writing-harness-starter` 后，本会话可用技能列表立即出现
  `ecnu-writing-router`、`ecnu-pattern-case`、`ecnu-problem-driven`、`ecnu-experience-summary`、`ecnu-evidence-audit` 五个技能，
  说明 `.dsh/skills` **无需任何注册配置即可被发现**，且随目录变化动态刷新。
- frontmatter 字段实测有效：`name`、`description`（进入系统提示的技能目录，按需再加载正文）。
- 结论：方案 P1「为五个 Skill 完成 DeepSeek 的发现配置」**不需要额外配置**，已达成；
  本项目只补齐它们引用的 Host 工具名（`material_list`/`material_search`/`material_read`），使指引可执行。

## Client 侧：UI 插件与 Slots（实测）

### 客户端产物格式

客户端插件不是普通 ESM，而是由产物装载器包装的模块（`@eduwork/dsh-mail/lib/client.js` 头部实测）：

```js
window.__ModuleLoader__.load({
  id: '@eduwork/dsh-mail',        // = 包名
  factory: (require) => {
    const react = require('react')
    const jsx = require('react/jsx-runtime')
    function apply(ctx) { /* ... */ }
    exports.apply = apply
    exports.inject = [...]
    return module.exports
  },
})
```

```json
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },
  "client": {
    "inject": ["@deepseek-ai/dsh-api-remotes", "@deepseek-ai/dsh-client-ui-renderer", "..."],
    "platform": "web",
    "immediately": true
  }
}
```

### 实测可注入的 Slot 键（从已安装客户端产物中枚举，共 100+）

与「写作工作台」相关的候选：

| Slot | kind | 声明方 | 适用性 |
| --- | --- | --- | --- |
| `tool.call.toolview` | keyed（按工具名分发） | `dsh-client-ui-tool` | ✅ **本插件采用**：把工作台渲染成自家工具调用的专属卡片，数据天然来自工具结果，无需 RPC |
| `sidebar.right.pane.tab` | keyed | `dsh-client-ui-sidebar-right` | ✅ **0.3.0 起本插件采用**：承载「待核实条目」面板；数据仍走工具结果快照，不新增 RPC（见下节） |
| `sidebar.panellist` | list | `dsh-client-ui-sidebar` | 侧栏入口，同上 |
| `settings.section` | keyed | `dsh-client-ui-settings` | 设置页（`dsh-mail` 用法） |
| `settings.plugins.tab` | list | `dsh-client-ui-settings-plugin-inventory` | 插件详情页 |
| `conversation.session.header.utilities` | list | 会话头工具位 | 可放「新建写作任务」按钮 |
| `conversation.composer.bar` / `.dock` | list | 输入区 | 可放写作快捷入口 |

### Slots 编程接口（实测形态）

```js
ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
  name: 'tool.call.toolview',
  key: 'writing_workbench',   // keyed slot：key = 工具名
  locale: 'writingWorkbench', // 需先 ctx.locale.register(NS, { zh, en })
  inject: () => ({}),
}, WorkbenchCard))
```

- `ctx.slots.inject(slotKey, register)` 等待父级声明该 slot；未声明的 slot 注册会在装载期**抛错**（这是硬约束，不可假设任意插槽存在）。
- keyed slot 的组件 props 实测包含：`block`（工具调用块）、`t`（本地化函数）、`inspect`，以及运行中态 `phase === 'preparing'`。
- `block.content` 是 `{type:'text', text}[]`；运行中为 `{argsRaw, callId}`，结算后为 `{kind, call:{argsRaw}, content, isError, error, callId}`。
  → **结论：客户端拿到的数据是渲染后的文本，不是结构化 value**；因此本插件在工具输出的文本中嵌入受标记包裹的紧凑 JSON，由卡片解析渲染。

### 右侧栏页签（0.3.0 实测，`@deepseek-ai/dsh-client-ui-sidebar-right@0.2.2-rc.3`）

注册一个页签类型 + 两个 keyed slot，**三者用同一个 `id`**：

```js
ctx.inject(['sidebarRightTabs'], (scope) => {
  scope.effect(() => scope.sidebarRightTabs.register({
    id: '@ecnu/dsh-writing-assistant/verification', // 同时是 slot key
    kind: 'writingVerification',                    // 一个 builtin + 一个 extension 共用一个 kind
    title: () => t('verifyTitle'),
  }))
})

ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
  name: 'sidebar.right.pane.tab',
  key: '@ecnu/dsh-writing-assistant/verification',
  locale: 'writingWorkbench',
  inject: () => ({}),
}, VerificationPanel))

// 标题：同 key 的 `sidebar.right.pane.tab.title`
```

- 正文组件用 `useTabInfo()` 拿 `{ sidebar, panel, tab }`；`tab.navigation.params` 就是打开时传的参数，`tab.actions.close()` 可关页签；
- 打开：`sidebarRight.openTabIn(sessionId, kind, { params })`；**没有挂载中的会话面板时它静默无效**，而 `openTab(kind, …)` 会抛 `sidebarRight: no session surface is mounted`；`tabsIn(sessionId)` 可同步读到已打开页签；
- 因此本插件把「打不开」当正常分支：`openVerify()` 返回 `false` 时，会话内工作台就地展开审稿页并提示原因，绝不把异常抛给用户；
- 页签服务**不是必装依赖**：注册整体放在 `ctx.inject([...])` 里，`ctx.get('sidebarRight')` 缺失时只是没有独立面板，卡片与工作台照常工作。

### 会话列表与「一篇 = 一个会话」（0.4.0 实测）

首页（原进入页）与 dock 需要知道「哪篇在哪个会话」，用到两组运行时事实：

| 用途 | 读取 | 缺失时 |
| --- | --- | --- |
| 判断会话是不是写作会话 | `sessions.list.getSnapshot()` 行的 `projectionValues.agentPreset === 'ecnu-writing'` | 不认作写作会话，退到新建 |
| 回到「最近写的那篇」 | 行的 `blank` 与 `updatedAt`（取最近更新的非空行） | 无 `blank`/`updatedAt` 时按下标顺序，最坏情况走新建 |
| 判断「当前就在这篇里」 | 行的 `retainedBy.mainView > 0` | 读不到就当作不在，仍会打开最近那篇（不会丢内容） |
| 把任务锚定到会话（Host） | `exec.agent.session.id`（与第一方 `dsh-tool-session-query` 同一读法） | 返回 `null`，任务照常建，只是不绑定会话 |

- 会话行是**扁平列表 + lineage**（`SessionListEntry`：`sessionId`/`title`/`updatedAt`/`running`/`blank`/`projectionValues`/`depth`），行可能不带 `sessionId`（测试替身或旧版本），因此代码里统一用 `row.sessionId ?? key`；
- `uiWorkspace.openSession(id)` 用于跳回既有会话；`startSession(undefined, { agentPreset, whenDraftExists: 'keep' })` 用于新建，`whenDraftExists: 'keep'` 保证不动当前会话正在写的草稿；
- 快照按会话隔离：卡片把 `state.session_id`（Host 在 payload 里给）作为键之一写入 `localStorage`，读时若另一会话的快照 `session_id` 不匹配则不显示——这是「两篇串台」的根治点。
### Client ↔ Host 数据请求方式
- 官方通道是 **Typert 生成的 `/remote` 产物** + `ctx.remote.$mount()`（`@deepseek-ai/dsh-api-remotes`），
  需要 Host 侧 typert 定义与构建期代码生成；`@eduwork/dsh-knowledge-studio` 即用 `lib/typert.host.js` + `lib/typert.remote-client.js` 实现。
- 该通道在**无构建工具链**的发行环境里无法由第三方离线包复现（需要 `dsh-typert-generator` 与 `.d.ts` 声明合并）。
- 因此本项目**不引入自定义 Remote**：UI 只消费工具结果，所有状态变更都由模型经工具完成，并由工具写盘持久化。
  这既符合方案「不把数据库句柄/任意文件路径泄露给浏览器」，也避免了版本脆弱面。

## 安全与审批

| 项 | 实测 |
| --- | --- |
| 文件策略 | 会话级 `workspace-write`，写入限制在 workspace 内 |
| 审批 | `approval policy: ask`；工具可经原生 `tools/pre-execute` 请求一次性审批 |
| 网络 | 本插件**零网络请求**，不加载远程资源，不上传素材 |
| 凭据 | 不读写任何凭据；EduWork/学校账号体系不经本插件 |

本插件的路径边界：所有读操作解析到配置的 `corpusRoot` 内并校验真实路径不逃逸；所有写操作限定在 `<corpusRoot>/runtime/`。

## 与 `TECHNICAL_PLAN.md` 的差异

| 方案假设 | 实测情况 | 本项目处置 |
| --- | --- | --- |
| 可检出上游 git commit 并读 `docs/architecture.md`、`.d.ts` | 只有已编译 `lib/*.js`，无 `docs/`、无 `.d.ts`、无源码 | 以产物代码与 `README*.md` 为证据；记录 `dshCommit` |
| `ctx.slots.inject(...)` 与 `ctx.slots.register(...)` 如文档 | 形态正确，但**必须有父级声明**；`register` 需 `key`/`locale` 等字段 | 只用实测已声明的 `tool.call.toolview`，不假设自定义侧栏插槽 |
| Client 直接调用 Host 服务 | 官方 Remote 需 Typert 代码生成 | 改用「工具结果驱动 UI」，无 RPC |
| `packages/writing-host` + `packages/writing-client` 两个包 | 单包可同时含 Host 入口与 `dsh.client` 入口（`dsh-mail` 即如此） | 合并为 **一个包 `@ecnu/dsh-writing-assistant`**，只装一次、只留一条 cordis 记录，卸载即无残留 |
| SQLite/FTS5 + jieba 中文分词 | 本机无 jieba、无 SQLite 绑定可用；且 3 篇样本时 FTS 收益低 | 纯 JS **BM25 + 中文二元组/一元组索引**（无依赖、可回归测试），规模扩大后再换 FTS+jieba |
| 需要 `docs/AGENT_TASKS.md` P0「跑通官方 Web profile」 | Web GUI 已在 `http://127.0.0.1:2807` 运行 | 直接在该实例内验证，不再另起服务 |

## 实现侧实测（插件写完后用真实 `dsh-tools` 反向验证）

插件源码：`packages/writing-assistant/`。以下结论来自 `tests/host-contract.test.mjs`——它 import **真实的** `@deepseek-ai/dsh-tools@0.2.1-rc.3`，把 12 个工具真正 `defineTool` 一遍后断言：

| 观测点 | 实测结果 |
| --- | --- |
| friendly `parameters` 是否被编译 | 是。`{ query: { type:'string', required:true, description } }` → `{ type:'object', properties:{...}, required:['query'] }` |
| 嵌套 `items` | 支持。`{ type:'array', items:{type:'string'} }` 原样保留 |
| `enum` | 支持且强制。`action: 'publish_directly'` → `ToolArgsError: "action" must be one of [...]` |
| 必填校验 | 执行前拦截。缺 `query` → `ToolArgsError: invalid arguments: missing required property "query"` |
| `output.schema` | 原样保留，包括 `additionalProperties:false` 与逐字段 `required` |
| `output.render` | 原样保留；返回 `[{type:'text', text}]` |
| `execute` 返回值 | 直接返回插件构造的对象（不额外包壳），与 `output.schema` 一致 |
| `timeoutMs` | 透传为数值 |
| 工具对象字段 | `name, description, parameters, output, timeoutMs, execute`（与实测样例一致） |

补充结论（对开发有直接影响）：

- **`defineTool` 的 `parameters` 是"友好 DSL"而非 JSON Schema**：写成标准 JSON Schema 反而会因缺少 `type` 等约束而报错。本项目统一用 `{ type, required: true, description }` 形态。
- **参数校验发生在 execute 之前**，因此工具内部不需要重复校验必填项；但语义校验（如素材是否存在）仍必须在 execute 内做。
- `output.schema` 的每个字段都要显式 `required: true`，否则渲染前的规范化会允许缺字段。本项目统一返回 `{ text, dataJSON }` 两个字符串字段。
- 发行包**没有 `src/`、没有 `.d.ts`**，所以契约只能这样"装上真货跑一遍"来确认；离开真模块时 `lib/index.js` 会退化为恒等 `defineTool`，保证纯逻辑单测可在无依赖环境运行。

## P0 冒烟结果

- [x] 定位运行时与 profile，确认版本/commit（见上表）
- [x] 确认 Host 工具注册 API 与真实示例代码
- [x] 确认客户端产物格式、slot 枚举与 slott 注册契约
- [x] 确认 Skills 发现路径且实测已生效（本会话技能列表）
- [x] 确认插件安装/卸载走 pnpm + `dsh.bundle.patch`，支持 `link:` 本地包
- [x] 用真实 `dsh-tools` 验证参数编译/必填/enum/output 契约（`tests/host-contract.test.mjs`，9 例全通过）
- [x] 客户端产物格式与 keyed slot 注册在替身装载器下验证（`tests/client.test.mjs`，6 例全通过）
- [ ] 在 GUI 中实际完成「安装 → 见到工作台卡片 → 卸载」三步（需用户在本机 GUI 操作，见 `docs/USER_GUIDE.md` §二）

## 复现检查命令

```powershell
# 版本与提交
Get-Content "$env:USERPROFILE\.dsh\profiles\desktop\package.json"
Get-Content "E:\ChatECNU-Work-0.2.0-dev.20260909.3-windows-x64-offline\App\resources\product\d\.chatecnu-dsh-runtime.json"

# Host 工具注册真实样例
Get-Content "E:\...\product\d\node_modules\@chatecnu-work\dsh-tool-ecnu-campus-search\lib\index.js"

# 客户端产物格式
Get-Content "E:\...\product\d\node_modules\@eduwork\dsh-mail\lib\client.js" -TotalCount 5

# 已声明的 slot 键
Select-String -Path "E:\...\product\d\node_modules\@deepseek-ai\dsh-client-ui-*\lib\client.js" -Pattern 'name:\s*"[a-zA-Z.]+"'
```
