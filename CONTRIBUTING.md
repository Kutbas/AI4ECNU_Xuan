# 参与开发

这个插件是**纯 ESM、无构建链、无运行时依赖**的。克隆下来有个 Node 24 就能跑测试，不需要 `npm install`，也不需要 DSH 正在运行。

不确定的地方先看 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)——分层、数据模型、任务状态机、审计规则、扩展点都在那里；本文只讲**怎么开始改、怎么提交**。

## 1. 三分钟上手

```powershell
git clone <仓库地址>
cd ecnu-writing-harness-starter
node tests/run-all.mjs
```

刚克隆（还没有素材库）时应该是：

```
tests 180 / pass 118 / skip 62 / fail 0
```

**62 项为什么跳过**：`catalog/` 与 `corpus/` 是使用者自己的材料，不入库。依赖真实语料的用例会明确 skip 并打印原因，不会假绿。想全跑（`pass 180`），往仓库根目录导几篇材料即可（README「素材库」一节），或者只跑你改到的那部分：

```powershell
node tests/workflow.test.mjs      # 单个文件
node tests/client.test.mjs        # 只改界面时
```

两个**可选**依赖（都不入库，不装也能开发）：

| 依赖 | 谁需要它 | 怎么来 |
| --- | --- | --- |
| `@deepseek-ai/dsh-tools` | `tests/host-contract.test.mjs` 的 11 项契约用例 | 从 `<EduWork 安装目录>\App\resources\product\d\node_modules` 复制到 `packages/writing-assistant/node_modules/` |
| `react` / `react-dom` 18 | `tools/preview-workbench.mjs` 本地渲染预览 | 同上 |

## 2. 代码在哪

| 要改的东西 | 文件 |
| --- | --- |
| 工具的参数、文案、编排 | `packages/writing-assistant/lib/index.js` |
| 界面（卡片、侧栏、进入页、工作台、右侧栏面板） | `packages/writing-assistant/lib/client.js` |
| 判定逻辑（审计、检索、状态机、导入） | `packages/writing-assistant/lib/core/*.js`（纯函数，不认识 Cordis） |
| 插件怎么被装进来、预设怎么写 | `packages/writing-assistant/cordis.patch.yml` + `package.json` |
| 测试 | `tests/*.test.mjs`，跑法见上 |

## 3. 分支与提交

- `main` 是开发主线；改动走 `feat/xxx`、`fix/xxx`、`docs/xxx`，**一次 PR 只做一件事**；
- 远端目前是 `dev/writing-assistant`（试水分支），稳定后再谈迁到 `main`；
- 提交信息：`type(scope): 摘要`，正文说**为什么**，不用复述 diff；

  ```
  feat(tools): draft_export 在导出清洁稿前校验审核结论是否齐全
  fix(client): 切换会话时不再沿用上一份快照的待核实计数
  docs(arch): 补上扩展点与已知技术债
  ```

- **不要提交生成物**：`docs/screenshots/workbench.html`、`node_modules/`、`tests/.tmp/`、`dist/`、`*.tgz`；
- **绝对不要提交素材**：`catalog/`、`corpus/`、`inbox/`、`runtime/` 已在 `.gitignore` 里，请勿用 `git add -f` 绕过。这是这个仓库最硬的一条约定——材料只留在各自机器上。

## 4. 改代码的硬约定

1. **`core/` 不 import Cordis**：判定逻辑写成纯函数，工具层只做参数校验与文案；这样大部分行为不用起 DSH 就能测；
2. **路径一律过 `core/paths.js`**：读要 `resolveReadablePath`（含 `realpath` 逃逸检查），写只允许 `runtime/` 或走 `import.js`；
3. **原件只读**：`corpus/originals/` 永不修改，同名不同哈希按新版本追加；
4. **审计结论不自动升级**：`supported` 只表示「找到了能对上的段落」，不是「已核实」，更不是「可对外发布」；界面上那句「审核通过 ≠ 对外发布批准」不是装饰；
5. **界面只渲染 Host 给的 JSON**：数字、计数、判定都不在前端重算，缺数据就降级显示；
6. **注释解释「为什么」**：写清约束与踩过的坑，不要拿注释复述代码。

## 5. 加新东西的三个入口

| 想加什么 | 从哪下手 | 别忘 |
| --- | --- | --- |
| 一个新工具 | `lib/index.js` 里 `ctx.tools.register(defineTool({...}))` | `parameters` 是官方友好 DSL（不是 JSON Schema）；`output.schema` 每个字段都要 `required: true`；改完补契约测试 |
| 一种新写法 | 优先改 `<库>/catalog/methods.json`（不改代码）；要随包分发再改 `lib/assets/methods.default.json` + `core/methods.js` 的 `METHOD_RULES` | 每条必须有 `method_id`；`source_examples` 不能写素材编号 |
| 一块新界面 | `lib/client.js` 的 `apply()` 里注册 slot，数据从快照或 `/writing-assistant/api` 取 | 用 try/catch 兜住，宿主版本缺能力时降级，别整页白屏 |
| 一步新流程 | `core/tasks.js` 的 `STATES`/`TRANSITIONS`/`ACTION_TARGETS` + `core/workbench.js` 的 `STEPS`/`STATUS_LABELS`/`stepOfStatus` | 两处必须同步；`tasks.test.mjs`、`verification.test.mjs` 会拦 |

## 6. 版本与发布

- 版本号唯一来源：`packages/writing-assistant/package.json` 的 `version`，当前 **0.10.0**；
- 发布编号接在上一轮试装包 `0.9.0` 之后：当前为 `0.10.0`（不跳 `1.0`）；行为变化升 `0.10.x`，下一次里程碑再升 `0.11.0`；
- 打 tag（`v0.10.0`）只在有实际分发物时做；
- 分发前的检查清单在 [docs/分发与安装.md](docs/分发与安装.md) §八：`corpusRoot` 必须为空、包里不能有 `catalog/` `corpus/`、默认方法库不能引用素材编号。

## 7. 提 PR 之前自查

- [ ] `node tests/run-all.mjs` 全绿（有素材库应 `pass 180`，没有应 `fail 0`）
- [ ] 新增/改变的行为有对应用例；修 bug 时先写能复现的用例
- [ ] 行为有变化时同步 `docs/ARCHITECTURE.md`（结构/契约）或 `README.md`（用法）
- [ ] 没有提交素材、生成物、本机绝对路径
- [ ] 改了 `cordis.patch.yml` 或 `lib/index.js` 就在 PR 里注明「需要重启 EduWork」；只改 `lib/client.js` 可以 F5
