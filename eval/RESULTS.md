# 评测与已知问题（v0.1）

本文件只记录**跑过的**结果与**确认存在**的缺陷；没有验证过的能力一律写进「未验证」，不当作已完成。

## 1. 环境

| 项 | 值 |
| --- | --- |
| 产品运行时 | `eduwork-product-runtime` 0.2.1-rc.3 |
| DSH | `0.2.1-rc.3`（commit `1f81c047fc48fa190a683e469daa699857e9afe8`） |
| Cordis | `@deepseek-ai/cordis` 4.0.5 |
| Node | v24.9.0（Windows x64） |
| 形态 | 发布版 dist（无 `src/`、无 `.d.ts`、无构建链） |

## 2. 复现方式

```powershell
cd <仓库根目录>
node tests/run-all.mjs

# 重新生成客户端卡片预览（需要 dev 期 react/react-dom，见包 README）
node tools/preview-workbench.mjs
```

> `node --test tests/` 在受限环境下会因派生测试子进程报 `spawn EPERM`；`tests/run-all.mjs` 改为进程内 import 全部用例，结果等价。

## 3. 结果（2026-11-02）

```
tests 79 / pass 79 / fail 0 / skipped 0
```

### 0.8.0 增量（2026-12-03）

```
node tests/run-all.mjs
tests 163 / pass 163 / fail 0 / skipped 0
```

| 新增/变更 | 覆盖内容 |
| --- | --- |
| `verification.test.mjs`（6） | `<writing_flow>` 流程块带 `step`/`status_label`（起草时停在第 4 步）；工作台快照与流程块口径一致；`writing_verification` 的 `list`/`mark`：确证后待核实数下降、条目保留结论与理由、`ignored` 计入已忽略、**不改任务状态**、拒绝不存在的 `claim_id` 与非法结论、未审计时给引导 |
| `methods.test.mjs`（+2） | `catalog/methods.json` 里自带 `rules` 的新方法无需改代码即可参与打分；无 `rules` 的新方法靠「文体名 ↔ 方法名」匹配进入候选 |
| `client.test.mjs`（+8） | 左栏收起成窄轨并可展开、展开态有收起按钮且不再渲染旧提示；五张流程卡片全部注册；`parseFlow` / `FlowCard` 渲染与降级原文；`applyFlow` 把 `step`/`待核实` 写回本会话快照且**不会跨任务覆盖**；待核实条目显示「已确证 / 已忽略」与理由 |
| `workflow.test.mjs` / `host-contract.test.mjs` | 工具数 12 → 13；`output.schema` 允许可选 `flowText`（仍有工具只回 `text`/`dataJSON`） |

| 测试文件 | 用例 | 覆盖内容 |
| --- | --- | --- |
| `text.test.mjs` | 9 | 归一化、CJK 一元/二元分词、短语抽取、摘录截取、硬事实识别（年份/数量/引文/机构/荣誉）、评价性表达不产生硬事实 |
| `corpus-search.test.mjs` | 10 | 段落锚点解析、三篇素材段落数 35/23/18、元数据完整性、BM25 索引、三条验收检索、范围限定、空查询、证据探针 |
| `methods.test.mjs` | 7 | 三类方法装载、三种文体各自命中、无匹配降级为未验证通用模式、计划态需求对经验型降分、证据缺口清单 |
| `audit.test.mjs` | 9 | supported / unsupported / 数字查不到 / 年份冲突 / 评价性表达 / 越界素材 / 无效段落 / 自动定位标记 / 清洁稿剔除 |
| `tasks.test.mjs` | 13 | 状态机全流程、**提纲未确认拒绝起草**、版本递增、提纲修订退回待确认、非法跳转、阻断问题 force 放行、取消、持久化、非法任务号、导出目录约束 |
| `import.test.mjs` | 7 | ZIP 中央目录、DOCX 段落 **35 段/4 图**（与既有转换稿一致）、去重、MD 导入、拒绝 PDF、路径逃逸拒绝 |
| `client.test.mjs` | 6 | `__ModuleLoader__` 产物格式、keyed slot 注册、卡片渲染素材/方法/引导/边界、默认页签随状态走、加载态、解析失败降级 |
| `workflow.test.mjs` | 9 | 10 工具注册面、检索与读段、三种方法端到端、**建任务→选素材→选方法→提纲→确认→起草→审计→送审→批准→导出清洁稿**闭环、未批准不可导出、审计报告始终可见、工作台快照、负载渲染 |
| `host-contract.test.mjs` | 9 | 真实 `@deepseek-ai/dsh-tools`：parameters 编译为 JSON Schema、必填项与 enum 校验（`ToolArgsError`）、`output.schema`/`render` 保留、返回值形状、导出路径不越界 |

### 验收对照（HANDOFF_PROMPT 的可测项）

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| 插件可安装（含 `dsh.bundle.patch`、`dsh.client`） | 部分：包结构与声明已就绪，**GUI 安装与卸载未实测** | `package.json`、`COMPATIBILITY.md` §7 |
| 三类写法可路由 | 通过 | `methods.test.mjs`、`workflow.test.mjs` |
| 检索命中三条验收词 | 通过 | `corpus-search.test.mjs`（S001/S002/S003 首位命中） |
| 数字/日期/机构/荣誉/引文可回溯到段落 | 通过（机器可判定部分） | `audit.test.mjs` |
| 无来源不判 supported | 通过 | `audit.test.mjs` |
| 提纲未确认不能起草 | 通过 | `tasks.test.mjs`、`workflow.test.mjs` |
| 原件只读、不覆盖 | 通过 | `import.test.mjs`（复制原件、否决路径逃逸） |
| 导出只写 runtime | 通过 | `tasks.test.mjs`、`host-contract.test.mjs` |
| 客户端卡片可渲染 | 部分：替身渲染器验证通过，**真实浏览器未验证** | `client.test.mjs` |
| 零网络、零凭据 | 通过（代码审查：无 `fetch`/`http`/`net`/凭据读取） | `lib/**` 全量 |

## 4. 已知问题

### 阻塞交付（必须由人在本机完成）

1. **GUI 安装/卸载与视觉验收未做**：受限会话无法写入 `C:\Users\<用户>\.dsh\profiles\`；驱动 `http://127.0.0.1:2807` 的自动浏览器得到 `401 Unauthorized`（未带登录态），因此也无法代点安装。需要在 EduWork 里实际安装一次，确认：插件出现在列表、新会话可见 10 个工具、`writing_workbench` 渲染成面板、卸载后工具消失。未做这一步前，本插件只能声称「结构合规」，不能声称「已集成」。
2. **客户端卡片未在真实 Webview 中跑过**：`client.test.mjs` 用最小 React 替身 + 立即求值的 `createElement` 验证了组件逻辑与注册契约；`tools/preview-workbench.mjs` 进一步用**真实 react/react-dom 18.3.1** 把组件渲染成 `docs/screenshots/workbench.{html,png}`（三种状态 + 明暗两套主题），并顺带把 React 渲染期警告当 lint（0 警告）。但真实 DOM、真实 slot props（`block` 结构、`t` 绑定方式）与 EduWork 外壳的样式隔离仍未验证。若真实 `block.content` 结构与本实现假设不同，卡片会退化为「原文文本」展示（已有降级路径，不会白屏）。

### 功能边界（设计如此，但用户需要知道）

3. **卡片内没有可点的动作按钮**：本项目拒绝引入 Typert Remote（发行版无 codegen 工具链），因此「选素材 / 确认提纲 / 导出」仍要**用对话驱动**。面板是只读看板。
4. **检索是词面匹配**：BM25 + CJK 二元组 + 精确短语加分，无同义词表、无语义向量。用户换一种说法（如同一件事的两种叫法）可能漏召回；已通过「检索不到时明确提示换词/人工选材」缓解，但没有从根本上解决。
5. **方法匹配是规则，样本只有 3 篇**：`methods.js` 的强/弱关键词与证据探针来自这三篇材料，存在过拟合风险（例如「机制」「成效」几乎在任何总结里都出现）。已用「未选素材时不给覆盖率加成」「计划态需求降分」两条规则压制虚高，但仍需更多样本回归。
6. **审计只覆盖机器可判定部分**：`supported` 表示引用的段落里能查到这条硬事实，**不表示**语义上成立。跨段推理、行动→结果的因果外推、把计划写成已完成、把院系成果写成全校成果，都仍需人或模型判断；`needs_external_verification` 只是提示，不是结论。
7. **冲突只列不裁**：年份/数字不一致时输出 `conflict` 并把两边证据摆出来，不做取舍（刻意如此）。
8. **`force=true` 可越过阻断问题**：为「时间紧、领导口头同意」的极端情况留的口子。它会把 `force` 与批准人写入任务历史，但系统不阻止。
9. **单机单用户假设**：`access_level` 只是素材元数据，不构成访问控制；`runtime/tasks` 无并发锁，两人同时操作同一任务可能互相覆盖（状态机有版本号，但无互斥）。

### DOCX 转换的已知损失

10. **文本框文字被丢弃**（多为版式重复、图注），仓库内转换稿与本插件行为一致，导入报告会给出告警计数。
11. **表格只按段落顺序抽文字**，合并单元格与表头关系不保留；告警会提示回看原件。
12. **无样式文档靠编号规则推断标题**（`一、` / `（一）` / `第X章`），可能与人工排版习惯不一致。
13. **图片只登记不识别**：`corpus/assets/` 保存原图，`material_read` 只标注「该段含 N 张图片，内容需人工查看」，不做 OCR。
14. **只支持 `.docx` / `.md` / `.txt`**：`.doc`、`.pdf`、`.wps` 明确拒绝，不假装转换成功。

### 其他

15. 导入会完整复制原件，素材库体积随导入线性增长，没有清理/归档策略。
16. `material_search` 的 `retrieval_score` 是浮点原始分，不同查询之间不可比较，只用于同一次查询内排序。
17. 任务号形如 `TYYYYMMDDhhmmss-XXXX`（本地时间 + 随机后缀），多机同时创建同名任务概率极低但不为零。

## 5. 未验证（不要当作已完成）

- 真实 GUI 中的安装、卸载、权限提示与面板视觉；
- 10 个工具在真实 Agent 会话中的调用成功率（模型是否愿意按流程调用 `writing_task`，而非自己编状态）；
- 大体量素材库（>1 万段）下的检索与索引重建耗时；现在每次 `materials.json` 变更都会全量重建索引；
- 中文标点在极端排版（脚注、行内公式、修订痕迹）下的抽取质量；
- 跨机器路径（`corpusRoot` 含中文空格、UNC 网络盘）下的行为。

## 6. 建议的下一步

| 优先级 | 事项 |
| --- | --- |
| P0 | 在真实 EduWork 中完成安装/卸载与面板验收，把截图与日志补进本文件 |
| P1 | 用 5–10 篇新素材做一次方法路由回归，把误判写回 `methods.js` 的关键词表 |
| P1 | 给 `runtime/tasks` 加跨进程锁（文件锁或单写者进程），明确并发语义 |
| P2 | 索引增量更新（按 `source_id` 局部重建），解决大库全量重建 |
| P2 | 若要卡片内交互，再评估 Typert Remote 的可行路径（需要 codegen 工具链） |
