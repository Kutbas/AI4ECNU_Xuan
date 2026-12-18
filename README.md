# 宣传材料智能写作工作台

华东师范大学党委宣传部「宣传材料智能写作工作台」——一个 **DeepSeek Harness / EduWork 插件**。

它把学校宣传材料的写作固定成一条**可以核对**的流程：先确认素材，再选写法、定提纲，**提纲由人确认后**才起草，写完逐条核对每个数字、日期、机构名、引文的出处，最后导出「只留可核实内容」的清洁稿。插件本身不写一个字：起草、改写、判断都由会话里的 Agent 完成，它只提供**可复核的事实边界与流程门禁**。

![工作台进入页（空白默认界面，还没有任何写作会话）](docs/screenshots/workbench-home.png)

| 项 | 值 |
| --- | --- |
| 当前版本 | **0.11.0**（对外发布版，见[版本与发布](#版本与发布)） |
| 形态 | DSH 插件：Host 工具 + Client 界面 + Agent 预设，零运行时依赖、零网络请求 |
| 运行环境 | EduWork / DSH 0.2.x、Node 24.x、Windows（其他平台未验证） |
| 测试 | `node tests/run-all.mjs` → 195 项 |
| 素材 | **仓库不带任何素材**，材料由使用者自己导入（见[素材库](#素材库插件不预置仓库不收录)） |

## 它解决什么问题

通用大模型写宣传稿，最容易出的问题不是文笔，而是**编**：数字、日期、荣誉名称、领导讲话、机构全称，凭语感补全一个，发出去就是事故。这个插件把「不许编」变成流程约束：

- 每条硬事实都要能回链到素材段落（`S001:P0008` 这种锚点），查不到就写「待核实」；
- 提纲没经人工确认，`draft_save` 直接拒绝保存草稿；
- 审计通过只表示「程序检查完成」，**不等于对外发布批准**，导出清洁稿还要一次人工 `approve`；
- 「素材里的写法」与「素材里的事实」分开：`example_only` 只表示写法可参考，不会被当成事实依据。

## 五步流程与三条铁律

```
① 明确任务 → ② 收集素材（人提供）→ ③ 拟定提纲 → ④ 撰写初稿 → ⑤ 征求意见 / 定稿
  文体·读者        导入 · 检索 · 取证        ▲ 人工确认         ▲ 逐条核对证据        ▲ 人工批准
                                        approve_outline                          approve + 清洁稿
```

**三条铁律**（写在代码里，不靠模型自觉）：

1. **提纲未确认不能起草**——状态机在 `draft_save` 上设门禁；
2. **无出处不判 supported**——审计只认素材段落锚点，机器定位的来源标 `auto_located`，仍需人工确认；
3. **审核 ≠ 发布批准**——清洁稿要求任务已 `APPROVED`，且人工显式批准。

## 插件由什么组成

一个 npm 包 `@ecnu/dsh-writing-assistant`（`packages/writing-assistant`）同时提供三侧能力：

### Host：13 个确定性工具（`lib/index.js`）

| 分组 | 工具 | 作用 |
| --- | --- | --- |
| 素材 | `material_import` | 导入 DOCX/MD/TXT：SHA-256 去重、复制原件、生成带锚点的检索稿、抽图、写目录 |
| | `material_add_text` | 把口述/粘贴的正文存成素材（无原件） |
| | `material_import_inbox` | 批量导入「导入箱」目录，单个失败不影响整批 |
| | `material_list` | 素材目录（分类/主题/状态/关键词过滤） |
| | `material_search` | 中文 BM25 检索，返回 `source_id:paragraph_id` + 摘录 |
| | `material_read` | 按锚点读原文 |
| 方法 | `writing_method_recommend` | 按显式规则推荐 1–3 个写法，附所需证据与缺口 |
| 流程 | `writing_task` | 状态机：create/get/list/select_sources/select_method/save_outline/approve_outline/review/approve/cancel |
| 正文 | `draft_save` | 保存草稿，版本自增 |
| | `draft_validate` | 证据审计：supported / partial / unsupported / conflict / needs_external_verification |
| | `writing_verification` | 逐条处理待核实条目（已确证 / 仍存疑 / 已忽略 / 撤销），只记结论、不改任务状态 |
| | `draft_export` | 导出审查稿或清洁稿（清洁稿要求已 APPROVED） |
| 界面 | `writing_workbench` | 工作台快照（客户端面板的数据源，version 3） |

工具数量、参数与返回契约由 `tests/host-contract.test.mjs` 用**真实的** `@deepseek-ai/dsh-tools` 校验；离开 DSH 时 `defineTool` 退化为恒等函数，所以纯逻辑单测不需要装任何依赖。

### Client：界面（`lib/client.js`）

- **侧栏图标 → 整页写作工作台**：左列是「写作会话」（按工作区分组，可收起、拖宽、归档与撤销），中列嵌原生对话与输入框，右列是知识库 / 审查报告 / 个性化指令的工具轨；
- **新会话首屏**：插件的笔标、大标题、副标题与四枚体裁标签，搭配原生工作区标签与原生输入框；空白写作会话一进来就能直接打字；
- **会话内常驻工作台**（`conversation.input.dock`）：保留五步进度与当前任务摘要；展开后看方法 / 提纲 / 草稿，素材与审稿分别归右栏；
- **对话内卡片**：`writing_workbench` 卡片 + 五张流程卡片，读工具输出里的 `<writing_flow>` 即时刷新步骤条；
- **右侧栏「待核实条目」面板**：逐条列主张、判定理由、证据摘录、来源锚点、处理建议与人工结论，可按「冲突待裁定 / 无出处 / 部分缺证 / 需人工确认」筛选；
- **知识库与个性化指令**：右栏直接上传素材、粘贴正文，不经模型，素材条目还能打开本地正文；「个性化指令」写口吻/称呼/句式禁忌，存 `<库>/runtime/preferences.md`，保存即生效、不用重启；Word 导出格式可从上传的 DOCX 识别并记住。

一篇 = 一个会话；切换文章就是切换会话。

### Preset：写作专家（`cordis.patch.yml`）

新建会话时可选的「宣传写作专家」预设，选中后首轮自动调用 `writing_workbench`，并按上面的五步推进。

## 架构与代码导读

接手开发先看 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**，里面按「读懂代码」的顺序写了：

- **运行时位置**：Host / Client / Preset 三个半边各在系统哪一层，以及插件与 Agent loop 的边界；
- **Host**：`apply()` 启动链路、`getContext()` 的库根解析与索引缓存、`core/` 12 个模块的职责与关键导出；
- **数据模型**：素材目录每字段、检索稿的 `<!-- S001:P0007 -->` 锚点、任务 JSON、个性化指令；
- **任务状态机**：10 个状态、允许的转移、两个硬门禁；
- **审计**：五档判定的先后顺序（无来源 → 冲突 → 缺证 → 待人工），以及标记稿/清洁稿怎么生成；
- **检索**：分词规则与 BM25 参数（K1=1.2 / B=0.75）；
- **Client**：slot 注册表、三条数据通道、localStorage 键表、组件树；
- **三条典型时序** + **「想加工具 / 加写法 / 加页签 / 加一步流程」该改哪几个文件**。

一句话的架构：**模型负责写，插件负责「拿得住证据」和「不许跳步」**——`lib/index.js` 只做工具编排，判定全在 `lib/core/*.js` 的纯函数里，界面只读 Host 给的 JSON，不自己重算。

## 目录结构

```
.
├── packages/writing-assistant/   # 插件本体（要装的就是这个目录）
│   ├── package.json              # dsh.bundle.patch + dsh.client；版本号在这里
│   ├── cordis.patch.yml          # 插件插入声明 + 「宣传写作专家」预设
│   ├── lib/index.js              # Host：13 个工具
│   ├── lib/client.js             # Client：卡片、侧栏、进入页、工作台、右侧栏面板
│   ├── lib/core/                 # text/paths/bootstrap/corpus/search/methods/audit/tasks/import/workbench/api
│   └── lib/assets/methods.default.json   # 内置方法库（只有方法论，不含素材）
├── preview/                      # 交互预览：TypeScript 外壳 + 浏览器里加载真实 client.js/core
├── tests/                        # 195 项用例（进程内运行，避开沙箱子进程限制）
├── tools/                        # 本地预览渲染、原型服务
├── docs/                         # 架构导读、技术方案、兼容性实测、用户手册、分发与安装、改造清单
├── eval/                         # 评测结果与已知问题清单
├── schemas/                      # 输出契约
├── .dsh/skills/                  # 五种写法的项目级 Skill（三种文体 + 路由 + 取证审计）
└── catalog/ corpus/ inbox/ runtime/   # 素材库（本机数据，.gitignore 掉，不入库）
```

## 安装

> 插件要装的是 **`packages/writing-assistant`**，不是仓库根目录。仓库根目录不是 bundle。

**方式一：GUI 插件页（推荐）**

1. EduWork → 设置 → 插件 → 安装本地插件；
2. 选择 `packages/writing-assistant` 目录；
3. 重载后新会话可见工具，`writing_workbench` 调用会渲染工作台面板。

**方式二：手工写进 profile**（`%USERPROFILE%\.dsh\profiles\<profile>\package.json`）

```jsonc
{
  "dependencies": {
    "@ecnu/dsh-writing-assistant": "link:D:\\path\\to\\packages\\writing-assistant"
  }
}
```

```yaml
# 同目录的 cordis.patch.yml
- insert:
    - id: dsh-writing-assistant
      name: '@ecnu/dsh-writing-assistant'
      config:
        corpusRoot: ''      # 留空 = 用默认用户目录并自动建库
```

然后用该 profile 的包管理器安装、重启 EduWork。包必须声明 `dsh.bundle.patch`，否则安装会报 `not-a-bundle`。

**其它分发方式**（tgz / 私有 registry / Git 地址）见 [docs/分发与安装.md](docs/分发与安装.md)。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `corpusRoot` | 空 | 素材库根目录。留空则按下面的顺序落到默认用户目录；**环境变量优先**，所以分发时留空最省事 |
| `libraryHome` | `%USERPROFILE%\Documents\EduWork\宣传写作素材库` | 只在 `corpusRoot` 为空时生效；允许目录尚未建库（首次调用会初始化） |
| `maxEvidenceChunks` | `8` | `material_search` 默认返回段数（1–20） |
| `maxExcerptChars` | `600` | 每段摘录字符上限（120–2000） |

素材库解析顺序：`ECNU_WRITING_CORPUS` 环境变量 → `corpusRoot` → `libraryHome` → 会话工作目录及其 6 级父目录（含 `<cwd>/Code/ecnu-writing-harness-starter`）→ 默认用户目录。显式配置若指向不存在的库会直接报错，不会静默换库——这条由 `tests/paths.test.mjs` 锁住。

## 素材库：插件不预置，仓库不收录

插件包**不带任何材料**。每台机器第一次调用工具时自动建一个空库：

```
<库>/
├── catalog/      materials.json（目录）、methods.json（可自行扩充的方法库）、S00x.paragraphs.json
├── corpus/       originals/（原件，只读）  normalized/（带段落锚点的检索稿）  assets/（抽出的图片）
├── runtime/      tasks/（任务状态）  exports/（导出稿）  uploads/（上传临时件，导入后即删）  preferences.md
└── inbox/        导入箱：把文件丢进来，说「导入导入箱」
```

材料由使用者自己提供，四条通道：

| 通道 | 用户怎么说 | 走哪个工具 / 接口 |
| --- | --- | --- |
| 拖进对话框 | 「导入这篇」 | `material_import`（附件落盘后没有扩展名，必须传 `filename`） |
| 粘贴正文 | 「存成素材」 | `material_add_text`（一行一段） |
| 导入箱文件夹 | 「导入导入箱」 | `material_import_inbox`（只读，不移动源文件） |
| 工作台右栏「知识库」 | 点『上传素材』或『粘贴正文』，不用说话 | 同源 `POST /writing-assistant/api/materials/{file,text}` |

一手材料都没有时也能写：`select_sources` 允许留空（必须在 `note` 里写原因），此后的审计会把每一处事实都判成「待核实」——这是有意的，不要改成自动判过。

**为什么这些目录不在仓库里**：`catalog/` 与 `corpus/` 是使用者导入的真实材料，`inbox/` 与 `runtime/` 是运行期数据，全部写进 `.gitignore`。克隆下来是一个空库，材料只留在各人机器上。

## 本地开发与测试

```powershell
# 全部用例（进程内 import，单进程；避开受限环境下 node --test 的子进程限制）
node tests/run-all.mjs

# 单个文件
node tests/workflow.test.mjs

# 本地渲染客户端卡片（明暗两种主题），不需要启动 DSH
node tools/preview-workbench.mjs     # 输出 docs/screenshots/workbench.html

# 完整交互预览（真实 client.js + core，15 步流程模拟）
cd preview
npm install
npm start                             # http://127.0.0.1:8788/
```

三种情况都应该是绿的（都不会 `fail`）：

| 环境 | 结果 | 说明 |
| --- | --- | --- |
| 有素材库 + 已备开发依赖 | `pass 195` | 完整回归 |
| 有素材库、没装 dsh-tools | `pass 184 / skip 11` | `tests/host-contract.test.mjs` 的 11 项契约用例整体 skip |
| 刚克隆，什么都没有 | `pass 132 / skip 63 / fail 0` | 57 项缺语料 + 11 项缺 dsh-tools（其中 5 项两项都缺，按缺语料计） |

依赖真实语料的用例会打印 `# 需要本地素材库：catalog/ 与 corpus/ 是使用者自己的材料，不随仓库分发`，**不会假绿**。想在克隆的仓库里跑全部用例，往仓库根目录导几篇材料即可（`material_import` 一次就会建库）。

两个额外依赖（都不入库）：

- `tests/host-contract.test.mjs` 需要 `packages/writing-assistant/node_modules/@deepseek-ai/dsh-tools`（发行版 DSH 只有 dist，可从 `<EduWork 安装目录>\App\resources\product\d\node_modules` 复制），缺失时该文件整体 skip；
- `tools/preview-workbench.mjs` 需要 `react` / `react-dom` 18（同上，开发期复制进 `node_modules`）。

## 参与开发

想一起加功能，先看 **[CONTRIBUTING.md](CONTRIBUTING.md)**（三分钟上手、分支与提交约定、四个"从哪下手"的入口、PR 自查清单），代码怎么分层看 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**。

最短路径：

```powershell
git clone <仓库地址> && cd ecnu-writing-harness-starter
node tests/run-all.mjs        # 不需要 npm install
```

协作约定一句话：**一次 PR 只做一件事；判定逻辑进 `lib/core/` 并配测试；素材、生成物、本机路径一律不带进仓库。**

## 文档索引

| 文档 | 看什么 |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | **参与开发**：跑测试、分支与提交、加功能从哪下手、PR 自查 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | **架构与代码导读**：分层、数据模型、状态机、审计规则、扩展点、已知技术债 |
| [packages/writing-assistant/README.md](packages/writing-assistant/README.md) | 插件全貌：工具约束、界面结构、路由、安全边界、目录 |
| [docs/TECHNICAL_PLAN.md](docs/TECHNICAL_PLAN.md) | 技术方案：架构决策、数据模型、禁止事项、验收口径 |
| [preview/README.md](preview/README.md) | 交互预览：浏览器里跑真实界面与 15 步流程 |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | 使用者视角：第一次怎么用、界面怎么读 |
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) | 与上游 API 的实测出入（defineTool DSL、slot 键、右侧栏页签……） |
| [docs/分发与安装.md](docs/分发与安装.md) | 打包、发全校版/内部版、发布前检查清单 |
| [docs/UI-改造清单-20261127.md](docs/UI-改造清单-20261127.md) | 界面改造项与完成情况 |
| [eval/RESULTS.md](eval/RESULTS.md) | 跑过的结果、**已知问题**、未验证项 |
| [schemas/OUTPUT_CONTRACT.md](schemas/OUTPUT_CONTRACT.md) | 工具输出契约 |

## 版本与发布

- 版本号唯一来源：`packages/writing-assistant/package.json` 的 `version`，当前 **0.11.0**；
- 发布编号接在上一轮 `0.10.0` 之后：这一版是 `0.11.0`，不跳 `1.0`；日常行为变化升 `0.11.x`，下一次里程碑再升 `0.12.0`；
- 分支：插件代码在 `main`；`v0.11.0` 是本次发布的标签，GitHub Release 附 `ecnu-dsh-writing-assistant-0.11.0.tgz` 与 `ecnu-writing-0.11.0.zip`；
- 仓库里出现过的 `0.1.0` 是开发期重置编号；历史试装包 `0.1.0`–`0.10.0` 在仓库外（`dist/`）留档；
- 发布前照 [docs/分发与安装.md](docs/分发与安装.md) §八 的检查清单过一遍：`corpusRoot` 必须为空、包里不能出现 `catalog/` `corpus/`、默认方法库不能引用素材编号；
- 更新已装插件必须**先移除再安装**（`remove_bundle` → `install_bundle` → 重启），同名包重复安装会返回 `already-installed`。

## 边界与已知限制

- **不改 Agent loop**：不联网、不调用模型、不读写凭据、零遥测；推理由 Agent 完成；
- **读写边界**：读只允许素材库内（导入源额外放行会话工作区与用户主目录，含对话附件缓存），全部经 `realpath` 逃逸检查；写只允许 `catalog/`、`corpus/`（导入）与 `runtime/`（任务、导出）；
- **只支持 `.docx` / `.md` / `.txt`**，单文件 ≤ 50 MB；PDF、PPT 需先转换；
- **首次建库需要可写的用户目录**：OneDrive 重定向「文档」或组策略禁写时用 `libraryHome` 指到可写目录；
- **界面验收**：GUI 内「安装 → 见到工作台卡片 → 卸载」三步的书面验收记录仍是 [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) §P0 里未勾选的一项；`docs/screenshots/` 里的图是组件本地渲染，不是 DSH 会话截图；
- 其余已知问题（步骤条、会话绑定、附件扩展名等）见 [eval/RESULTS.md](eval/RESULTS.md) 与 [docs/分发与安装.md](docs/分发与安装.md) §九。

## 许可与使用范围

面向华东师范大学校内宣传材料写作使用。`package.json` 里 `"private": true`，请勿直接发到公网 npm；对外分发方式与范围按 [docs/分发与安装.md](docs/分发与安装.md) 执行。
