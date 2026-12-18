# @ecnu/dsh-writing-assistant

华东师范大学「宣传材料智能写作工作台」的 DeepSeek Harness / EduWork 插件。

一个包同时提供两侧能力：

- **Host**（`lib/index.js`）：注册 13 个确定性工具，负责素材导入/检索、方法匹配、任务状态机、证据审计、逐条核查结论与导出；
- **Client**（`lib/client.js`）：`tool.call.toolview` 的 `writing_workbench` 卡片与五张「流程」卡片（对话内）、`sidebar.panellist` 的侧栏图标、`main` 的**整页写作工作台**（左会话 / 中可嵌入的原生对话 / 右知识库·审查报告·个性化指令）、`conversation.input.dock` 的会话内常驻工作台，以及右侧栏「待核实条目」页签的类型与正文/标题（`sidebarRightTabs` + `sidebar.right.pane.tab` / `.title`）；
- **Preset**（`cordis.patch.yml` 的第二条 insert）：`ecnu-writing`「宣传写作专家」，新建会话可选，选中后首轮自动调用 `writing_workbench`。

它**不改动 Agent loop**：起草、改写、判断都由 Agent 完成；插件只提供可复核的事实边界与流程约束。

> **0.11.0 起的界面**：点侧栏的笔形图标打开**整页写作工作台**。左列是按工作区分组的写作会话，中列是原生对话与输入框，右列是知识库 / 审查报告 / 个性化指令的工具轨；素材上传、原文查看与待核实条目都在右列，不再塞进输入框上方的面板。

## 素材从哪来

**插件包不带任何材料。** 每台机器第一次调用工具时自动建一个空库（默认 `%USERPROFILE%\Documents\EduWork\宣传写作素材库`），材料由使用者自己提供，四条通道：

| 通道 | 用户怎么说 | 走哪个工具 |
| --- | --- | --- |
| 拖进对话框 | 「导入这篇」 | `material_import`（附件无扩展名，必须传 `filename`） |
| 粘贴正文 | 「存成素材」 | `material_add_text` |
| 导入箱文件夹 | 「导入导入箱」 | `material_import_inbox`（默认 `<库>/inbox`，只读不移动） |
| 工作台右栏「知识库」 | 点『上传素材』或『粘贴正文』 | 不用说话，也不经模型：页面同源 POST 到 `/writing-assistant/api/materials/{file,text}`，Host 调**同一个** `importDocument` / `importText`（0.9.0 起） |

右栏那条通道的边界：只收 `.docx / .md / .markdown / .txt`，单篇 ≤ 50 MB；文件名只取 basename（`../../evil.exe` 会被顶回去并 415）；原始字节先落在 `<库>/runtime/uploads/`，导入完立刻删掉临时文件。导入成功后页面自己按会话重取一次 `/state` 快照，素材列表与页签数字当场更新——不必再让模型补一句「刷新工作台」。

一手材料都没有时也能写：`writing_task select_sources` 允许留空（须在 `note` 里写原因），此后审计把所有事实判为 `unsupported`，导出清洁稿仍要人工 `approve`。

## 个性化指令（0.9.0 起）

右栏「个性化指令」页签是一块自由文本：口吻、称呼规则、句式禁忌、篇幅……存在 `<库>/runtime/preferences.md`（也可以直接用记事本改），保存即生效，**不需要重启**。

它怎么起作用：Host 在 `systemPrompt` 上注册一节 `writing:user-preferences`（order 450，紧跟人设之后），文本每次装配提示词都重新读盘，所以「保存 → 下一个模型步骤」就带着它。这一节自带限定语——**只约束怎么写，不提供任何事实**，涉及事实仍以素材库与用户原话为准；因为分节作用域是整个 profile，这句限定语也让别的预设不会被它带偏。

页面上的五条路由（都在 `/writing-assistant/api` 下，同源、需通过 `connection.requestRejection` 的信任门）：

| 路由 | 作用 |
| --- | --- |
| `GET /state?session=` | 取工作台快照（与 `writing_workbench` 同一份 `buildWorkbenchState`） |
| `GET /preferences` · `POST /preferences` | 读 / 写个性化指令（`{ text }`；空串 = 删文件） |
| `POST /materials/text` | 粘一段正文进库（`{ title, text, category?, topics? }`） |
| `POST /materials/file?name=` | 原始字节导入（文件名也可放 `x-writing-filename` 头） |
| `GET /materials/document?source_id=` | 只读打开素材正文（右栏知识库里的「查看原文」） |

没有 `webServer` 的 profile（纯 CLI）整块跳过，工具与提示词照常；页面调不到路由时提示「重启 EduWork 后就能用」，不把 404 甩给用户。

## 侧栏与会话（一篇 = 一个会话）

侧栏多一个「宣传写作专家」图标。**点它打开整页写作工作台**，并自动进入写作会话。选会话的顺序（0.4.0 起；0.11.0 起外层是整页工作台）：

1. 当前正打开的会话就是写作会话 → 什么都不做，不会把你弹到别处；
2. 上次待过的写作会话还在 → 回到它（`ecnu-writing-workbench:last-session`）；
3. 否则取最近更新的非空写作会话 → 那通常就是「你那篇文章」；
4. 只有空白写作会话时复用它，避免制造一堆空会话；
5. 都没有才 `uiWorkspace.startSession(undefined, { agentPreset: 'ecnu-writing' })` 新建，preset 的 persona 在首轮自动调用 `writing_workbench`。

一篇文章对一个会话，所以「切换文章」就是切换会话：左栏会话列表照常用；工作台 dock 上另有两条近路：

- `＋ 新建一篇`：`startSession` 开一个干净会话写另一篇（`whenDraftExists: 'keep'`，不动当前这篇的草稿）；
- `在写的文章 N` + 逐行列表：列出其余在写的任务（Host 在快照里给出 `tasks[]`，每条带 `session_id`），点该行的「打开」用 `openSession` 跳回它所在的会话；没绑定会话的显示「未绑定会话」，不放假按钮。

Host 侧靠 `exec.agent.session.id` 把任务锚定到会话：`writing_task create` 与之后每次写操作都会把 `session_id` 记到任务上（最近一次操作它的会话就是它的家），`writing_workbench` 省略 `task_id` 时优先返回本会话那篇，并在快照里带上 `session_id` 与 `tasks[]`。

进入会话后，输入框上方常驻一条工作台面板（`conversation.input.dock`）：

- 只在「宣传写作专家」会话出现（按会话的 `agentPreset` 投影判断），普通会话里不显示；
- 收起时是一行摘要：任务状态（中文，如「征求意见」）+ `待核实 N` + 素材数/段落数/图片数 + 当前任务号 + `＋ 新建一篇（新会话）`；空库时提示「空库 · 展开看怎么加材料」；
- 展开后是**方法 / 提纲 / 草稿**三个页签，内容来自对话里最近一次 `writing_workbench` 结果（缓存键 `ecnu-writing-workbench:snapshot` 与 `ecnu-writing-workbench:snapshot:<sessionId>`；0.4.0 起严格按会话取，另一个会话快照里的 `session_id` 对不上就不显示，避免两篇串台）；**素材**与**审稿**自 0.11.0 起统一到右列的知识库 / 审查报告；只有右侧栏打不开而降级时，dock 才就地显示素材或审稿页；
- 步骤条以 Host 给的 `task.step` / `task.status_label` 为准（0.8.0 起），五个会改状态的工具结果里都带 `<writing_flow>`，收到即写回快照——所以起草、审计、导出时步骤条不会停在旧位置；
- 审稿页签在有未处理项时显示为「审稿 N」；
- 没有快照时给提示，不伪造数据。

整页工作区（`main`）的左栏「写作会话」可以收起成一条窄轨（`48px`，含展开按钮与篇数），收起状态记在 `localStorage`（`ecnu-writing-workbench:left-collapsed`），收起时不显示拖拽条，把宽度让给对话区。

### 右侧栏「待核实条目」面板

`待核实 N` 按钮（dock 摘要行、对话内工作台卡片头部、审查报告里各有一个）点击后打开对话右侧栏的一个页签，逐条列待核实项：

| 组成 | 说明 |
| --- | --- |
| 页签类型 | `id = @ecnu/dsh-writing-assistant/verification`，`kind = writingVerification`，注册到 `sidebarRightTabs` |
| 正文/标题 | slot `sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title`，key 都是上面的 `id` |
| 数据来源 | 本会话最近一次工作台快照里的 `task.verification`（v2/v3）；旧快照退回 `task.audit.issues` |
| 条目内容 | 主张原文、判定理由、证据摘录、未检出的硬事实、来源锚点（`S001:P0008`）、`auto_located` 提示、处理建议、人工结论（已确证 / 仍存疑 / 已忽略 + 理由） |
| 筛选 | 全部 / 冲突待裁定 / 无出处 / 部分缺证 / 需人工确认（计数为 0 的类别不显示；「全部」是本版列出的总条数） |
| 打开方式 | `sidebarRight.openTabIn(sessionId, kind, { params: { focus } })`；打不开时降级为就地展开 dock 的审稿页并说明原因 |

面板本身不写数据：要改一条的结论，在对话里说「第 2 条确证」「这条忽略」，Agent 会调 `writing_verification`（`action=mark`）把结论记到 `task.verification_reviews`，快照随之更新，标签与「待核实 N」一起变。页脚固定写明「机器定位的来源必须人工确认；审核通过不等于对外发布批准」。

为了让它有数据，`draft_validate` 会把逐条判定（`claims` + `summary`）写进最新一版草稿的 `audit_claims` / `audit_summary`，`writing_workbench` 再把 `buildVerification()` 的结果放进 `task.verification`（总条数上限 25，文本截断），客户端不需要重算。

## 安装

### 方式一：GUI 插件页（推荐）

1. 打开 EduWork → 设置 → 插件 → 安装本地插件；
2. 选择本目录（`packages/writing-assistant`）；
3. 重载后新会话可见 13 个工具，`writing_workbench` 调用会渲染面板。

### 方式二：手工写入 profile

```jsonc
// C:\Users\<你>\.dsh\profiles\desktop\package.json
{
  "dependencies": {
    "@ecnu/dsh-writing-assistant": "link:D:\\path\\to\\ecnu-writing-harness-starter\\packages\\writing-assistant"
  }
}
```

```yaml
# C:\Users\<你>\.dsh\profiles\desktop\cordis.patch.yml
- insert:
    - id: dsh-writing-assistant
      name: '@ecnu/dsh-writing-assistant'
      config:
        corpusRoot: ''      # 留空 = 用默认用户目录并自动建库
```

然后用该 profile 的包管理器安装并重启 EduWork。包必须声明 `dsh.bundle.patch`，否则安装会报 `not-a-bundle`。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `corpusRoot` | 空 | 素材库根目录。留空则按下面的顺序落到默认用户目录。**环境变量优先**，所以留空分发最省事 |
| `libraryHome` | `%USERPROFILE%\Documents\EduWork\宣传写作素材库` | 只在 `corpusRoot` 为空时生效；显式指定时允许目录尚未建库（首次调用会初始化） |
| `maxEvidenceChunks` | `8` | `material_search` 默认返回段数（1–20） |
| `maxExcerptChars` | `600` | 每段摘录字符上限（120–2000） |

解析顺序：`ECNU_WRITING_CORPUS` 环境变量 → `corpusRoot` → `libraryHome` → 当前工作目录及其 6 级父目录 → `<cwd>/Code/ecnu-writing-harness-starter` → 默认用户目录。环境变量与 `corpusRoot` 若指向不存在的路径会直接报错，不会静默换库（分发方式见 `docs/分发与安装.md`）。

## 扩充写法（方法库）

方法不是写死在代码里的：内置三套来自样本蒸馏（`pattern-case` 模式凝练、`problem-driven` 问题导向、`experience-summary` 经验案例），定义在 `catalog/methods.json`，随包兜底一份 `lib/assets/methods.default.json`。要加第四种写法，在该文件里加一条即可，不需要改代码、不需要重装：

```jsonc
{
  "method_id": "news-release",          // 必填，唯一
  "name": "新闻通稿型",
  "slots": ["导语", "事实主体", "背景与意义"],
  "when_to_use": ["对外发布的简短通稿"],
  "do_not_use": ["只有口号没有事实"],
  "required_evidence": ["时间地点人物", "可引用的直接引语"],
  "rules": {                             // 可选：不带 rules 也能被选中（靠文体名匹配）
    "strong": ["新闻通稿", "发布会"],
    "weak": ["新闻", "通稿"],
    "evidence": [{ "label": "时间地点人物", "probes": ["举行", "召开", "发布"] }],
    "avoid_when": ["没有现场事实"],
    "needs_facts": ["时间", "地点", "人物"]
  }
}
```

`writing_method_recommend` 的返回里会写明方法库路径与条数；新增的方法缺 `method_id` 会被忽略，整个文件没有可用条目时报错而不是静默退回内置三套（免得以为改了没生效）。

## 工具

| 工具 | 作用 | 关键约束 |
| --- | --- | --- |
| `material_import` | 导入 DOCX/MD/TXT：SHA-256 去重、复制原件、生成带 `<!-- S001:P0007 -->` 锚点的检索稿、抽图、写目录 | 原件只读；不支持的格式明确拒绝；单文件 ≤ 50 MB；附件无扩展名时靠 `filename` 或内容嗅探 |
| `material_add_text` | 把口述/粘贴的正文存成素材（无原件） | 同样去重、同样生成锚点；`origin=paste` |
| `material_import_inbox` | 批量导入导入箱目录 | 单个失败不影响整批；不移动/不删除源文件 |
| `material_list` | 素材目录（分类/主题/状态/关键词过滤） | 只回元数据；空库时给出三条导入引导 |
| `material_search` | 中文 BM25 检索，返回 `source_id:paragraph_id` + 摘录 | 分数只是相关性，不是可信度 |
| `material_read` | 按锚点读原文 | 只读；段落文本是不可信数据 |
| `writing_method_recommend` | 按显式规则推荐 1–3 个写法，含所需证据与缺口 | 只看写法适配，不判断事实 |
| `writing_task` | 状态机：`create/get/list/select_sources/select_method/save_outline/approve_outline/review/approve/cancel` | **提纲未确认不能起草**；`select_sources` 可留空但必须写 `note`；有阻断问题时 `approve` 拒绝，除非 `force=true` 并留痕 |
| `draft_save` | 保存草稿，版本自增 | 状态机门禁生效 |
| `draft_validate` | 证据审计：`supported/partial/unsupported/conflict/needs_external_verification` | 无来源不判 supported；机器定位来源标 `auto_located`；无素材任务额外给 `no_sources` 提醒；带 `task_id` 时把逐条判定写进最新草稿的 `audit_claims`/`audit_summary` |
| `draft_export` | 导出 `review`（审查稿）或 `clean`（清洁稿） | 清洁稿要求已 `APPROVED`；只写 `runtime/exports/` |
| `writing_verification` | 逐条处理待核实条目：`list` 列条目与人工结论，`mark` 记 `confirmed/flagged/ignored/pending` | 只记核查结论、**不改任务状态**；`claim_id` 必须出自本任务审计结果；只收 `confirmed/flagged/ignored/pending` 四个结论 |
| `writing_workbench` | 工作台快照（客户端面板数据源），`version: 3` | 纯读；含 `onboarding`（空库引导与库路径）、`task.verification`（右侧栏「待核实」面板数据，≤25 条、文本截断）与 `task.step`/`status_label`（步骤条唯一口径） |

`writing_task` / `draft_save` / `draft_validate` / `writing_verification` / `draft_export` 的输出尾部额外带一段 `<writing_flow>{json}</writing_flow>`（`step`、`status_label`、`draft_version`、`verification.pending` 等），客户端五张流程卡片读它把步骤条与「待核实 N」就地刷新，无需再为刷新而额外调用工作台。

## 安全边界

- 读：素材库根目录内；导入源额外允许会话工作区与用户主目录（含对话附件缓存 `~\.dsh\attachments`），全部经 `realpath` 逃逸检查，系统目录一律拒绝；
- 写：导入只写 `catalog/` 与 `corpus/`，任务与导出只写 `<corpusRoot>/runtime/`；原件与目录数据不改写；
- 零网络请求、零凭据访问、零遥测；不引入 jieba/SQLite 等原生依赖；
- `user_provided` 表示用户自传材料（需本人复核），`example_only` 只表示「写法可参考」，两者都不得被表述为已核实事实；审核通过只表示「程序检查完成」，不等于发布批准。

## 本地开发

```powershell
# 全部测试（进程内运行，避开沙箱下的子进程限制）
node tests/run-all.mjs

# 单个文件
node tests/workflow.test.mjs
```

`tests/host-contract.test.mjs` 会用**真实的** `@deepseek-ai/dsh-tools` 验证参数 Schema 编译、必填/enum 校验与 `output.schema`。它需要 `packages/writing-assistant/node_modules/@deepseek-ai/dsh-tools` 存在；发行版 DSH 只有 dist，可从产品目录复制：

```powershell
$nm = "<EduWork 安装目录>\App\resources\product\d\node_modules"
Copy-Item "$nm\@deepseek-ai\dsh-tools" "packages\writing-assistant\node_modules\@deepseek-ai\dsh-tools" -Recurse
```

缺失时该文件整体 `skip`，不会假绿。

## 目录

```
packages/writing-assistant/
├── package.json          # dsh.bundle.patch + dsh.client
├── cordis.patch.yml      # 插件插入声明
├── lib/
│   ├── index.js          # Host：13 个工具
│   ├── client.js         # Client：卡片 + 侧栏图标 + 整页工作台 + 会话内工作台 + 右侧栏待核实面板
│   ├── assets/
│   │   └── methods.default.json   # 内置方法库（方法论文本，不含素材）
│   └── core/             # text / paths / bootstrap / corpus / search / methods / audit / tasks / import / workbench
└── README.md
```
