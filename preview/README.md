# 写作工作台 · 完整界面交互预览

用浏览器渲染**整张应用界面**（顶部栏 + 左侧写作会话 + 中间首页/对话/输入框 + 右侧纯图标工具轨工具面板），其中的会话栏、首页标题/体裁区、摘要卡、输入框上方工作台（dock）、右侧栏都来自插件真实的 `packages/writing-assistant/lib/client.js`；状态与流程由插件真实的 `lib/core` 在独立模拟库里推进。

预览源码是 TypeScript（`preview/src/*.ts`），编译到 `preview/dist/`；插件本体仍是零构建、零运行时依赖的手写 ESM，不受预览构建影响。

## 启动

```powershell
cd preview
npm install      # 只需一次：安装 typescript 与 @types/node（开发依赖）
npm start        # 先编译 src -> dist，再启动 http://127.0.0.1:8788/
```

也可以在仓库根目录执行 `npm --prefix preview start`。换端口：`node preview/dist/server.js 8789`。

- 仅监听 `127.0.0.1`；`/__health` 返回运行状态。
- 浏览器端使用仓库里 `packages/writing-assistant/node_modules` 的 React / ReactDOM UMD。
- 改动 `preview/src/*.ts` 后重新 `npm run build`（或另开终端 `npm run watch`）；服务监听 `dist/` 与 `client.js`，改完自动刷新。
- 其他命令：`npm run build`（清空并编译）、`npm run typecheck`（只检查类型）。

## 界面与控制

顶部预览条只放开发控件：主题（浅色/深色，走宿主 `--dsw-*` token）、预览宽度（自适应 / 1440 / 1280 / 1024 / 768 / 390）、状态。

其下的「流程模拟」条驱动整张界面：

| 控件 | 作用 |
| --- | --- |
| 五步进度 | 明确任务 → 收集素材 → 拟定提纲 → 撰写初稿 → 征求意见（取自真实快照的 `task.step`） |
| 下一步：… | 按真实状态机执行下一个流程动作 |
| 一键跑完 | 服务端一次跑完剩余步骤（15 步完整流程） |
| 重置流程 | 清空 `preview/.sim/` 并重新建模拟素材库，回到初始状态 |
| 动作日志 | 展开查看每一步对应的工具名与结果 |

完整流程（15 步，全部调用真实 core）：

1. `writing_task create` 新建任务（明确任务）
2. `select_sources` 选 S001、S002（收集素材）
3. `select_method` 选「问题导向型」
4. `save_outline` 生成提纲 v1
5. `approve_outline` 人工确认提纲
6. `draft_save` 保存初稿 v1（故意保留年份冲突与无出处数字）
7. `draft_validate` 证据审计 → 3 条待核实、2 项阻断
8. `writing_verification mark` 确证「需人工确认」条目
9. `writing_verification mark` 忽略「无出处」条目
10. `draft_save` 修订并保存 v2（年份改 2023、删除无出处数字）
11. `draft_validate` 复审 → 阻断清零、剩 1 条待核实
12. `writing_verification mark` 确认剩余条目 → 待核实归零
13. `writing_task approve` 王老师批准
14. `draft_export stage=review` 导出审查稿
15. `draft_export stage=clean` 导出清洁稿并归档为已导出

界面联动都是真实的：

- 中间对话里的摘要卡（`writing_workbench`）与输入框上方 dock 读取同一份会话快照；步骤条随状态刷新。
- 右侧栏是真实 `VerificationPanel`：左侧纯图标窄轨（知识库 / 审查报告 / 个性化指令，悬停显示名称，带计数角标），每个工具下二级分段菜单一次只显示一屏。
- 点摘要卡上的「素材与知识库 / 审查报告 / 方法与写作产物」会分别切换右侧栏入口或展开 dock。
- 右侧知识库、上传/粘贴、个性化指令、素材正文链接都走预览服务器上的真实路由，数据只写入 `preview/.sim/library`（合成示例，不碰真实素材库）。
- 顶栏的菜单/右侧栏按钮可收起展开左右两栏；左侧「＋ 新建」等价于重置流程。

## 文件

| 文件 | 作用 |
| --- | --- |
| `src/types.ts` | 插件快照、宿主替身与最小 React 类型声明 |
| `src/constants.ts` | 快照存储键、事件名、会话号与五步名称 |
| `src/flow-types.ts` | 流程计划、动作请求与响应类型 |
| `src/host.ts` | 浏览器端宿主替身：加载真实 `client.js`，提供 slots / locale / inject / get，注入插件样式 |
| `src/flow-ui.ts` | 浏览器端流程仓库 `FlowStore` 与「流程模拟」控制条 `FlowBar` |
| `src/shell.ts` | 完整应用外壳 `AppShell`：顶部栏、左侧真实会话栏、中间真实 HomeHero + 模拟对话/composer + 真实 dock/摘要卡、右侧真实工具面板 |
| `src/app.ts` | 入口：主题/宽度/hash、启动宿主、挂载 `AppShell` 与 `FlowBar`、SSE 热刷新 |
| `src/sim.ts` | 服务端模拟引擎：动态加载真实 core，操作 `preview/.sim/library`，实现 15 步流程 |
| `src/api.ts` | 模拟 Host 路由 `/writing-assistant/api/*`（状态、素材、正文查看、个性化指令） |
| `src/server.ts` | 本地静态服务 + SSE + `/__flow/*` 流程接口 |
| `index.html` | 预览壳布局与样式（含宿主主题 token 与完整外壳样式） |

## 产物与忽略

- `preview/dist/`：TypeScript 编译产物（`npm run build` 生成，不入库）。
- `preview/.sim/`：模拟素材库与流程状态（首次启动自动建库并导入 3 篇合成示例，不入库）。
- `preview/.snapshots/`：本地截图临时目录（不入库）。

## 与静态总览的关系

`node tools/preview-workbench.mjs` 仍保留，用 `renderToStaticMarkup` 生成一次性静态总览（`docs/screenshots/workbench.html`），与本文交互预览互不影响。

## 边界

- 顶部栏、左侧栏外框与中间对话/composer 是预览壳对宿主的模拟（原生对话与输入框由宿主渲染，预览里用合成对话流与占位输入框）；中间首页的标题、副标题和四枚体裁标签直接复用插件的 `HomeHero`。
- 插件侧只改真实 `client.js` / `host` 契约内的事情；预览里所有组件与样式来自插件本体。
- 模拟库里的素材、任务、导出均为合成示例，重启服务后保留，点「重置流程」清空重建。
