# 架构与代码导读

> 面向接手的开发者：读完这一份，应该能回答四个问题——**插件在系统里处在哪一层、数据存在哪、一次调用怎么走、我要加功能该改哪几个文件**。
> 产品或使用视角看 [README](../README.md) 与 [docs/USER_GUIDE.md](USER_GUIDE.md)；与上游 API 的实测细节看 [docs/COMPATIBILITY.md](COMPATIBILITY.md)。

## 目录

- [0. 五分钟速览](#0-五分钟速览)
- [1. 运行时位置](#1-运行时位置)
- [2. 三个半边：Host / Client / Preset](#2-三个半边host--client--preset)
- [3. Host 侧架构](#3-host-侧架构)
- [4. 数据在磁盘上长什么样](#4-数据在磁盘上长什么样)
- [5. 任务状态机](#5-任务状态机)
- [6. 审计：五档判定怎么来的](#6-审计五档判定怎么来的)
- [7. 检索与证据探针](#7-检索与证据探针)
- [8. Client 侧架构](#8-client-侧架构)
- [9. 三条典型时序](#9-三条典型时序)
- [10. 扩展点：想加东西改哪里](#10-扩展点想加东西改哪里)
- [11. 测试地图](#11-测试地图)
- [12. 约定与禁区](#12-约定与禁区)
- [13. 已知技术债](#13-已知技术债)

## 0. 五分钟速览

一句话：**模型负责写，插件负责「拿得住证据」和「不许跳步」。** 插件不改 Agent loop，也不调用模型——它注册 13 个确定性工具、一套界面、一个预设，把写作约束成「取证 → 选写法 → 提纲人工确认 → 起草 → 逐条核对 → 导出」。

三条不变量（改代码时不能破坏）：

1. **状态只能由 `core/tasks.js` 转移**：工具不能直接把 `status` 写成 `APPROVED`；
2. **提纲未 `approve_outline` 不得产生正文**：`TaskStore.saveDraft` 会拒绝；
3. **审计 `supported` 只代表「找到了能对上的素材段落」**，不代表已核实、更不代表可对外发布。

代码地图：

| 路径 | 是什么 | 大小 |
| --- | --- | --- |
| `lib/index.js` | 工具层：13 个工具的 schema/文案/编排 | ~1.1k 行 |
| `lib/client.js` | 客户端：卡片、侧栏、进入页、会话内工作台、右侧栏面板 | ~4.5k 行 |
| `lib/core/*.js` | 领域层：纯函数 + 文件读写，**不认识 Cordis** | 12 个模块 |
| `lib/assets/methods.default.json` | 内置方法库（只有方法论，不含素材） | 1.8 KB |
| `cordis.patch.yml` | 插件插入声明 + 「宣传写作专家」预设 | — |
| `package.json` | `dsh.bundle.patch`（安装入口）+ `dsh.client`（界面注入） | — |

## 1. 运行时位置

```
EduWork 桌面端
└─ DSH 内核：Agent loop · 工具调度 · slots 渲染 · webServer · locale
   ├─ profile（每台机器一份）
   │   ├─ package.json        依赖：@ecnu/dsh-writing-assistant
   │   └─ cordis.patch.yml    本插件的两条 insert ↓
   │        ├─ [Host]  dsh-writing-assistant   → lib/index.js
   │        └─ [Preset] ecnu-writing「宣传写作专家」→ 会话级组合的插件清单
   ├─ [Client] lib/client.js   （同一包的 ./client 导出，注入 web 界面）
   └─ 磁盘：<素材库>/{catalog, corpus, runtime, inbox}
```

要点：

- **Host 与 Client 是同一个 npm 包的两侧**，靠 `package.json` 的 `exports` 分开：`"."` → `lib/index.js`，`"./client"` → `lib/client.js`；`dsh.client.inject` 声明客户端注入时机；
- 插件跑在宿主进程里，**不联网、不调模型、不读凭据**；
- 「宣传写作专家」预设只是**会话级插件组合 + persona**，它负责让首轮自动调 `writing_workbench`，不参与任何业务判定。

## 2. 三个半边：Host / Client / Preset

| | Host | Client | Preset |
| --- | --- | --- | --- |
| 入口 | `lib/index.js` 的 `apply(ctx, config)` | `lib/client.js` 的 `apply(ctx)` | `cordis.patch.yml` 第二条 insert |
| 注册的东西 | 13 个工具、1 节系统提示词、4 条 HTTP 路由 | 5 类 slot（卡片/侧栏/进入页/输入框上方/右侧栏页签） | persona + 一组工具/命令 |
| 数据从哪来 | 素材库文件系统 | 对话里的工具结果 + 同源 HTTP + localStorage | — |
| 不该做 | 不做措辞、不判文风、不自动发布 | 不自己算业务结论（判定一律用 Host 给的） | 不写业务规则 |

**分工的硬边界**：所有「事实判断」在 Host（`core/audit.js` 等纯函数），所有「长相」在 Client。Client 里出现的数字、锚点、状态名，都必须来自 Host 的 JSON，不由前端重算——这样界面和工具输出永远一致。

## 3. Host 侧架构

### 3.1 启动链路

```
apply(ctx, rawConfig)
 ├─ normalizeConfig            # corpusRoot / libraryHome / maxEvidenceChunks / maxExcerptChars，带范围夹取
 ├─ ctx.effect(clearCache)     # 卸载时清索引缓存
 ├─ registerPreferencesSection # 把 <库>/runtime/preferences.md 挂成 systemPrompt 一节（order 450）
 ├─ registerWritingApi({...})  # 4 条同源路由，等 ctx.inject('webServer') 之后注册
 └─ 13 × ctx.tools.register(defineTool({ name, parameters, output, execute, ... }))
```

**启动时不读盘**：素材库在第一次工具调用时由 `getContext()` 才解析。

### 3.2 getContext：全插件唯一的入口

```js
const root = resolveCorpusRoot(config, process.cwd())   // 环境变量 → corpusRoot → libraryHome → 探测 → 默认用户目录
await ensureLibrary(root)                               // 首启建空库（幂等）
const info = await stat(join(root, 'catalog', 'materials.json'))
// contextCache: 命中条件 = root 相同 且 materials.json 的 mtime 未变 且 距上次构建 < 30s
//   → 否则 loadCorpus(root) + buildIndex(corpus)
return { root, corpus, index, store: new TaskStore(root) }
```

改了素材以后要让缓存失效：导入类工具与 HTTP 路由都会调 `invalidateContext(root)`；`draft_*` 这类只写 `runtime/` 的工具不需要。

### 3.3 分层与依赖方向

```
lib/index.js（工具层：参数语义校验、中文文案、result()）
      │  只用下面这些，不自己拼路径
      ├─ core/paths.js     路径解析与越界校验
      ├─ core/bootstrap.js 建库与库内固定位置
      ├─ core/corpus.js    目录/检索稿加载
      ├─ core/search.js    索引与 BM25
      ├─ core/methods.js   方法库与推荐打分
      ├─ core/audit.js     证据审计（纯函数）
      ├─ core/tasks.js     任务状态机与草稿版本
      ├─ core/import.js    导入（DOCX/MD/TXT 解析、去重、锚点、抽图）
      ├─ core/workbench.js 工作台快照 v3 与流程块
      ├─ core/api.js       4 条 HTTP 路由 + 个性化指令
      └─ core/text.js      分词、硬事实抽取、句子切分
```

模块表：

| 模块 | 职责 | 关键导出 |
| --- | --- | --- |
| `text.js` | 中文归一化、分词、短语、硬事实/评价性表达识别、句子切分、摘录 | `normalizeText` `tokenize` `queryPhrases` `hardFacts` `evaluativeSpans` `splitSentences` `excerptAround` |
| `paths.js` | 库根解析、读写边界（`realpath` 逃逸检查）、可写路径限定 | `resolveCorpusRoot` `resolveReadablePath` `resolveImportSource` `resolveWritablePath` |
| `bootstrap.js` | 首启建库（只建目录 + 空 `materials.json` + 内置方法库） | `ensureLibrary` `ensureLayout` `libraryPaths` |
| `corpus.js` | 读 `materials.json` 与检索稿，解析 `<!-- S001:P0007 -->` 锚点 | `loadCorpus` `loadMaterials` `parseNormalizedMarkdown` `filterMaterials` |
| `search.js` | 建索引、BM25 检索、证据探针 | `buildIndex` `searchIndex` `probeEvidence` |
| `methods.js` | 方法库加载（库内 `catalog/methods.json` 优先，包内兜底）、规则打分 | `loadMethods` `recommendMethods` `ruleOf` `methodSource` |
| `audit.js` | 主张逐条判定、问题清单、统计 | `auditDraft` `SUPPORT_VALUES` |
| `tasks.js` | 任务状态机、草稿多版本、导出落盘 | `TaskStore` `STATES` `TaskError` |
| `import.js` | DOCX（自写 ZIP/DOCX 解析，无三方依赖）、Markdown、粘贴、导入箱 | `importDocument` `importText` `importInbox` `readZipEntries` |
| `workbench.js` | 快照 v3、流程块、步骤/状态中文名、下一步建议、待核实条目 | `buildWorkbenchState` `buildFlow` `buildVerification` `STATUS_LABELS` `STEPS` |
| `api.js` | 4 条同源路由、个性化指令读写与提示词分节 | `registerWritingApi` `registerPreferencesSection` |

`core/` 里除了 `api.js` 以外都不碰 Cordis 服务；`api.js` 也只碰 `webServer` / `connection` / `systemPrompt` 三样，拿不到就整块跳过。

### 3.4 一次工具调用的完整链路

```
Agent 决定调用 material_search({query, source_ids})
  ↓ dsh-tools：编译 parameters（友好 DSL，不是 JSON Schema）→ 校验必填/enum（在 execute 之前）
  ↓ index.js: execute(args, exec)
      ├─ getContext(config)                     # 库根 + 语料 + 索引（带缓存）
      ├─ 语义校验                                # 如「素材不存在」「段落不存在」在这里抛
      ├─ core/*.js 干活                          # 纯函数 + 受边界保护的文件读写
      └─ return result(text, data, flow)         # { text, dataJSON, flowText? }
  ↓ dsh-tools：按 output.schema 规范化 → output.render() 生成展示用 parts
  ↓ 客户端 tool.call.toolview 拿到结果渲染卡片；FLOW_TOOLS 的结果还带 <writing_flow>
```

约定：**模型看 `text`（中文、可读）；界面看 `dataJSON`（结构）；步骤条看 `flowText`（`<writing_flow>`）**。三者同源，避免「界面显示的」和「模型看到的」不一致。

### 3.5 与 DSH 解耦

```js
const toolsModule = await import('@deepseek-ai/dsh-tools').catch(() => null)
const defineTool = toolsModule?.defineTool ?? (definition => definition)
```

发行版 DSH 只有 dist、没有 `src/`，所以工具定义按官方 DSL 手写；缺模块时退化为恒等函数，**纯逻辑单测不需要装依赖**。`dshToolsAvailable` 导出给契约测试判真货在不在。

## 4. 数据在磁盘上长什么样

```
<库根>/
├── catalog/
│   ├── materials.json          # 素材目录（数组，一篇一条）
│   ├── methods.json            # 可自行扩充的方法库（首启从 lib/assets/methods.default.json 复制）
│   └── S001.paragraphs.json    # 段落映射：[{ paragraph_id, text, image_count }]
├── corpus/
│   ├── originals/S001.docx     # 原件，只读，永不修改
│   ├── normalized/S001.md      # 检索稿：frontmatter + 锚点标记 + 正文
│   └── assets/S001-<hash>.jpeg # 从 DOCX 抽出的图片
├── runtime/
│   ├── tasks/T2026...-XXXX.json# 一个任务一个文件
│   ├── exports/                # 导出的审查稿/清洁稿
│   ├── uploads/                # 右栏上传的临时件（按需创建，导入完即删）
│   └── preferences.md          # 个性化指令原文
└── inbox/                      # 导入箱
```

### 4.1 素材目录（`catalog/materials.json` 一条）

| 字段 | 说明 |
| --- | --- |
| `source_id` | `S001` 形态，全库唯一，锚点前缀 |
| `title` `original_filename` | 展示名 / 原始文件名 |
| `raw_path` `normalized_path` `paragraph_map_path` | 三个相对路径（原件 / 检索稿 / 段落映射） |
| `sha256` | 去重键；**同内容不同文件名判为重复，同名不同哈希保留为新版本** |
| `category` `topics[]` `preferred_method` | 分类、主题、写的参考写法 |
| `source_kind` | `document` / `paste` / `upload` 等来源形态 |
| `approval_status` | `user_provided`（用户自传）/ `example_only`（仅写法参考）——**不参与事实真假判断** |
| `paragraph_count` `image_asset_count` `table_count` | 统计，供工作台摘要 |
| `source_version` `conversion_status` `notes` | 版本与转换状态 |

### 4.2 检索稿（`corpus/normalized/S001.md`）

```markdown
---
source_id: S001
sha256: <64 位>
---
> 此文件由原始文件自动转换，仅用于检索与写作参考。机器生成的锚点并非原文；有歧义时请以 ../originals/S001.docx 为准。

<!-- S001:P0000 -->
# 一、建设思路

<!-- S001:P0001 -->
正文……
```

锚点是**回链的唯一凭据**：`material_read` 按它读、审计按它核对、界面按它显示 `S001:P0008`。

### 4.3 任务（`runtime/tasks/<task_id>.json`）

| 字段 | 说明 |
| --- | --- |
| `task_id` | `T` + 时间戳 + `-` + 4 位随机，正则校验过才认 |
| `user_request` `constraints` | 写作需求与硬约束（文体/读者/篇幅） |
| `source_ids[]` `no_sources` | 选中的素材；留空时 `no_sources=true` 且必须有 `note` 说明 |
| `method_id` `method_reason[]` | 选定的写法与理由 |
| `outline_md` `outline_version` | 提纲与版本 |
| `draft_version` `drafts[]` | 草稿版本数；`drafts` 每条含 `version` `text_md` `claims` `audit_summary` `note` `created_at` |
| `status` `history[]` | 状态；`history` 记 `{at, action, from, to, note}`，最近 6 条进快照 |
| `review_issues[]` | 人工/自动提出的阻断项与提醒 |
| `verification_reviews{}` | 待核实条目的**人工结论**：`claim_id → {status, note, by, at}` |
| `approved_by` `exports[]` `exported_at` | 批准人与导出记录 |

`draft_validate` 会把逐条判定写回**最新一版草稿**的 `audit_claims` / `audit_summary`，`writing_workbench` 再据此算出 `task.verification`（上限 25 条、文本截断）——右侧栏面板读的就是它，前端不重算。

### 4.4 个性化指令（`runtime/preferences.md`）

纯文本。Host 每次装配系统提示词都重新读盘，所以「保存 → 下一个模型步骤」就生效，不需要重启；这一节自带限定语「只约束怎么写，不提供事实」。

## 5. 任务状态机

```
CREATED ──select_sources──► SOURCES_SELECTED ──select_method──► METHOD_SELECTED
   │                             ▲  (允许重复选)                     │
   │                                                              save_outline
   │                                                                 ▼
   │                                                         OUTLINE_PENDING
   │                                                                 │ approve_outline
   │                                                                 ▼
   │                                                         OUTLINE_APPROVED
   │                                                                 │ draft_save（门禁）
   │                                                                 ▼
   │                                                          DRAFT_PENDING
   │                                                                 │ review
   │                                                                 ▼
   │ ◄────────────── review ─────────────────────────────────  REVIEW_REQUIRED
   │                                                          │            ▲
   │                                                       approve      draft_save
   │                                                          ▼            │
   └──────────────────────────────────────────────────────  APPROVED ──────┘
                                                              │ draft_export
                                                              ▼
                                                          EXPORTED（终态）
任何非终态 ──cancel──► CANCELLED（终态）
```

- 转移表与动作映射都在 `core/tasks.js` 的 `TRANSITIONS` / `ACTION_TARGETS`：**状态只能被 `store.apply()` 推一格**，非法转移抛 `TaskError('invalid_transition')`；
- 自环（`SOURCES_SELECTED → SOURCES_SELECTED` 等）是有意保留的：重复选素材、重复存提纲要允许；
- **两个硬门禁**：`saveDraft` 要求 `OUTLINE_APPROVED`；`writeExport` 的清洁稿要求 `APPROVED`（`force=true` 才能越过阻断项，且必须留 `approved_by`）；
- 终态 `EXPORTED` 不可回退、不可再取消；`CANCELLED` 之后任何变更都拒绝。

## 6. 审计：五档判定怎么来的

`auditDraft({ draft, claims, corpus, index })` → 下面这一份结果，`SUPPORT_VALUES = supported / partial / unsupported / conflict / needs_external_verification`：

```js
{
  summary: { claims, supported, partial, unsupported, conflict, needs_external_verification,
             coverage_ratio, blocking_issues, warning_issues, uncovered_facts, auto_located_claims },
  claims: [...],              // 逐条：原文片段、引用来源、判定、理由、查到的/没查到的硬事实
  review_issues: [...],       // { claim_id, kind, severity: 'blocking' | 'warning', message }
  draft_with_markers,         // 标记稿：待核实处就地打标（draft_export stage=review 用它）
  safe_clean_draft,           // 清洁稿：删掉被阻断的主张（stage=clean 用它）
  statement,                  // 固定结语：审核通过 ≠ 对外发布批准
}
```

判定顺序（每条主张）：

1. **没有来源** → `unsupported`，`blocking`（这是「不许编」的主门禁）；
2. **引用不存在的素材/段落** → 直接报错，不当依据；
3. **来源是机器自动定位的**（`auto_located=true`）→ 结论保留，但加 `warning`「须人工确认」；
4. **主张里的年份与引用段落冲突** → `conflict`，`blocking`，note 里写明「须人工裁定，不得自行取舍」——**代码不替人取舍**；
5. **硬事实（数字/日期/机构/荣誉/引文）在引用段落里查不到** → `partial` 或 `unsupported`；
6. **没有任何硬事实的评价性表达** → `needs_external_verification`（机验不了，不假装已核实）。

`summary` 是被三处共用的唯一口径：`draft_validate` 的中文汇报、工作台「审稿 N」、右侧栏筛选计数都只读它，前端不重算。

硬事实识别在 `text.js` 的 `hardFacts()`（正则 + 规则，覆盖年份、数字、机构后缀、引号引文等），`evaluativeSpans()` 负责「纯评价句」的识别。**要加一类硬事实，只改 text.js 这一处**，审计与探针会一起受益。

## 7. 检索与证据探针

- 分词 `tokenize()`：中文同时产出**一元**（`u:核`）与**二元**（`b:一核`），ASCII/数字单独成词（`w:3`），避免中文被当成英文词；
- 打分 `searchIndex()`：标准 BM25（`K1=1.2`、`B=0.75`）+ 标题/分类命中的额外 `bonus`，`minScore` 默认 `0.01`，返回 `{ source_id, paragraph_id, score, excerpt }`；
- `probeEvidence()`：给方法推荐算「这套写法需要的证据，库里能对上几条」，输出 `covered / missing`；
- 分数只表示相关性，**不是可信度**——这条在工具输出里写明，别在前端解释成「质量分」。

## 8. Client 侧架构

### 8.1 注册表

| slot | key / id | 组件 | 作用 |
| --- | --- | --- | --- |
| `tool.call.toolview` | `writing_workbench` | `WorkbenchCard` | 对话内工作台卡片（素材/方法/提纲/草稿/审稿） |
| `tool.call.toolview` | `writing_task` `draft_save` `draft_validate` `writing_verification` `draft_export` | `FlowCard` | 会改状态的工具各挂一行「流程」卡片，收到即刷步骤条 |
| `sidebar.panellist` | `writing-workbench`（`PANEL_ID`） | `PanelIcon` | 侧栏图标，指向 `main` 的同一个 key |
| `conversation.input.dock` | `writing-workbench-dock` | `WorkbenchDock` | 输入框上方常驻工作台（收起=一行摘要，展开=五页签） |
| `main` | `writing-workbench` | `WorkspacePage` | 整页工作区（左「写作会话」/ 中「原生对话」/ 右「审查」） |
| `writing-workbench.conversation` | `kind: 'single', scope: 'session'` | `ConversationHost` | 挂在 `main` 下的 session 作用域子 slot，用来拿 `SessionProvider` 渲染**真对话** |
| `sidebarRightTabs` + `sidebar.right.pane.tab` / `.title` | `@ecnu/dsh-writing-assistant/verification`（`kind: writingVerification`） | `VerificationPane` | 右侧栏「待核实条目」页签 |

> `main` 那处用 try/catch 两段式注册：宿主不认子 slot 声明时退回「不带 children 的 main」，页面照在，中列退回跳转——**任何一处界面增强都不允许把整个插件带下来**。

### 8.2 数据从哪来（三条，别混用）

| 通道 | 用途 | 细节 |
| --- | --- | --- |
| 对话里的工具结果 | 主数据源 | `writing_workbench` 结果是快照（`version: 3`）；`FLOW_TOOLS` 的结果尾部带 `<writing_flow>`，客户端就地合并，**不需要额外再调一次工具** |
| 同源 HTTP（`/writing-assistant/api`） | 页面主动发起的动作 | `GET /state?session=`、`GET/POST /preferences`、`POST /materials/text`、`POST /materials/file?name=`，全部要过 `connection.requestRejection`（同源 + 已认证 Peer） |
| localStorage | 缓存与偏好 | 见下表 |

| 键 | 用途 |
| --- | --- |
| `ecnu-writing-workbench:snapshot`（及 `:<sessionId>`） | 按会话缓存的最近一份快照，严格校验 `session_id` 对得上才用，防止两篇串台 |
| `ecnu-writing-workbench:last-session` | 上次待过的写作会话，点图标先回它 |
| `ecnu-writing-workbench:selected` | 整页工作区左列当前选中的一篇 |
| `ecnu-writing-workbench:writing-sessions` | 本地记的写作会话清单（判断「哪些是写作会话」） |
| `ecnu-writing-workbench:left-collapsed` | 左列是否收成窄轨 |

### 8.3 会话模型：一篇 = 一个会话

Host 用 `exec.agent.session.id` 把任务锚到会话上（`writing_task create` 与之后每次写操作都记 `session_id`，最近操作它的会话就是它的家）。客户端找会话的顺序是固定五步：

1. 当前正打开的就是写作会话 → 什么都不做；
2. `last-session` 还在 → 回它；
3. 最近更新的非空写作会话 → 那就是「你那篇文章」；
4. 只有空白写作会话 → 复用它，不制造空会话；
5. 都没有 → `startSession(undefined, { agentPreset: 'ecnu-writing' })` 新建。

### 8.4 组件树（简化）

```
apply(ctx)
├─ WorkbenchCard ── 快照 v3 → 五页签
├─ FlowCard ────── <writing_flow> → applyFlow(snapshot, flow)
├─ PanelIcon ───── 点击 → WorkspacePage / 回会话
├─ WorkbenchDock ─ 摘要行 + 待核实 N + ＋新建一篇 + 展开五页签
├─ WorkspacePage ─ 左：写作会话列表（可收成 48px 窄轨）｜中：ConversationHost（原生对话）｜右：审查
└─ VerificationPane ─ 待核实条目逐条：主张/理由/证据摘录/锚点/处理建议/人工结论
```

## 9. 三条典型时序

**A. 模型调一个会改状态的工具**

```
模型 → writing_task(approve_outline) → TaskStore.apply() 推状态
     → result(text, data, flow) → 客户端 FlowCard 解析 <writing_flow>
     → applyFlow() 写回本会话快照 → 步骤条与「待核实 N」即时更新
```

**B. 右栏上传一篇素材（不经模型）**

```
页面 → POST /writing-assistant/api/materials/file?name=X.docx
     → 同源检查 → 原始字节落 runtime/uploads/ → importDocument()（与工具同一份实现）
     → 写 catalog/ + corpus/，invalidateContext()
     → 页面自己重取 GET /state → 素材列表与页签数字当场更新 → 删临时文件
```

**C. 点侧栏那支笔**

```
PanelIcon → 已在写作会话？→ 是：不动
                         → 否：last-session / 最近非空 / 可复用空白 / 新建
         → WorkspacePage 里渲染原生对话（ConversationHost）+ 输入框上方 dock
```

## 10. 扩展点：想加东西改哪里

| 目标 | 改动点 | 注意 |
| --- | --- | --- |
| 加一个工具 | `lib/index.js` 里 `ctx.tools.register(defineTool({...}))`；客户端要卡片就再加一条 `tool.call.toolview` | `parameters` 是官方**友好 DSL**（`{type, required, description}`），不是 JSON Schema；`output.schema` 每个字段都要 `required: true` |
| 加一种写法 | 优先改 `<库>/catalog/methods.json`（无需改代码、无需重装）；要让全校都带上就改 `lib/assets/methods.default.json`，并补 `core/methods.js` 的 `METHOD_RULES` 证据探针 | 每条必须有 `method_id`；`source_examples` 不能写素材编号（发布检查项） |
| 加一个页签/面板 | `lib/client.js` 的 `apply()`：注册 slot + 组件；数据一律从快照或 `/state` 取 | 用 try/catch 兜住，宿主要素缺失时降级，不白屏 |
| 加一步流程 | `core/tasks.js` 的 `STATES`/`TRANSITIONS`/`ACTION_TARGETS` + `core/workbench.js` 的 `STEPS`/`STATUS_LABELS`/`stepOfStatus` | 两处必须同步，否则步骤条与状态机打架；`tests/tasks.test.mjs` + `verification.test.mjs` 会拦 |
| 换检索实现 | `core/search.js` 的 `buildIndex` / `searchIndex` / `probeEvidence` | 返回结构保持 `{source_id, paragraph_id, score, excerpt}`，别引入原生依赖（零依赖是设计约束） |
| 换库位置 | 不改代码：`ECNU_WRITING_CORPUS` 环境变量或 profile 的 `corpusRoot` / `libraryHome` | 优先级由 `core/paths.js` 固定，`tests/paths.test.mjs` 锁着 |
| 加一条 HTTP 路由 | `core/api.js` 的 `routes` + `table` + 页面侧 `apiCall()` | 必须进 `guarded()`；写入只允许 `runtime/` 或用 `import.js` 的导入函数 |

## 11. 测试地图

`node tests/run-all.mjs` 在**单进程内**依次 import 全部用例（受限环境下 `node --test` 派生进程会 `spawn EPERM`）。

| 文件 | 锁住的行为 |
| --- | --- |
| `text.test.mjs` | 分词、短语、硬事实、摘录 |
| `paths.test.mjs` | 库根解析优先级、越界拒绝 |
| `bootstrap.test.mjs` | 首启建库幂等、只建结构不带材料 |
| `corpus-search.test.mjs` | 检索稿解析、加载、BM25 命中、证据探针 |
| `audit.test.mjs` | 五档判定、冲突不取舍、标记稿与清洁稿差异 |
| `tasks.test.mjs` | 状态机转移、门禁、版本、阻断项与 `force` |
| `import.test.mjs` / `inbox.test.mjs` / `paste.test.mjs` | DOCX 解析与抽图、去重、导入箱、粘贴、路径逃逸 |
| `methods.test.mjs` | 三类方法、规则降分、方法库可扩充 |
| `workflow.test.mjs` | 从建任务到导出清洁稿的端到端闭环 |
| `verification.test.mjs` | 待核实条目、`<writing_flow>` 与快照口径一致 |
| `host-contract.test.mjs` | 用**真实** `dsh-tools` 验参数编译、必填/enum、`output.schema` |
| `client.test.mjs` | 62 例：卡片渲染、快照按会话隔离、步骤条、五页签、右侧栏面板 |
| `nosource.test.mjs` / `verify.test.mjs` | 无素材也能写、待核实统计 |

依赖真实素材的用例在**没有素材库时会明确 skip**（`tests/helpers.mjs` 的 `hasLibrary` / `libraryTest`），不会假绿。三种运行口径见 [README](../README.md#本地开发与测试)。

## 12. 约定与禁区

- **不改 Agent loop**：不接管模型调用、不改消息流；插件只是工具 + 界面 + 提示词分节；
- **不联网、不调模型、不碰凭据**：需要外部事实时交给 Agent 用宿主能力去查，插件不自己发请求；
- **一切路径过 `paths.js`**：读要 `resolveReadablePath`（含 `realpath` 逃逸检查），写只允许 `runtime/` 或走 `import.js`；
- **原件只读**：`corpus/originals/` 永不修改，同名不同哈希按新版本追加；
- **审计结论不得自动升级**：`supported` 不是「已核实」，`approve` 不是「可发布」；界面上出现「审核通过 ≠ 对外发布批准」这句话是有意的；
- **前端不重算**：界面上的数字与判定都来自 Host 的 JSON，缺失就降级显示，不猜。

## 13. 已知技术债

| 债务 | 影响 | 现状与打算 |
| --- | --- | --- |
| 无 TypeScript、无构建链 | 类型靠 JSDoc 注释与测试兜 | 发行版 DSH 只有 dist，直接写 ESM 更省事；改结构时先补测试 |
| `client.js` 约 4.5k 行单文件 | 新人定位慢、易冲突 | 已按「卡片/工作台/整页/右侧栏」分段注释；真要拆得先有前端构建 |
| 索引缓存 30s TTL | 大库首调稍慢 | 命中条件是 mtime + TTL，导入后主动 `invalidateContext` |
| 依赖真实语料的用例 56 项 | 空库克隆只跑 124 项 | 用 `skip` 明示而非假绿；要全跑就本地导入材料 |
| 右侧栏与子 slot 依赖宿主版本 | 旧宿主上降级 | 全部 try/catch，降级到就地展开/跳转 |
| 版本号：本次对外发布为 0.10.0（接续试装包 0.9.0；开发期曾重置到 0.1.0） | 与历史试装包编号接上 | 见 README「版本与发布」 |
