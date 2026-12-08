# 开发 Agent 任务清单与验收

> 开始前阅读 `TECHNICAL_PLAN.md`；本仓库现在是**设计方案 + 首批语料 + Skill 草案**，不是一个已可运行的 DeepSeek 插件。不要把文档里的建议接口当成已经实现的函数。

## P0 环境、版本、架构（必须先做）

- [ ] 确认实际 DeepSeek Harness 仓库、commit、Node/pnpm 版本，运行官方 Web profile。
- [ ] 读取当前版本 `architecture.md`、tools、skills、client slots、host/client remote 的源码与类型声明。
- [ ] 形成 `docs/COMPATIBILITY.md`（commit、可用 Slot、插件挂载方式、工具注册代码、权限限制）。
- [ ] 实现 `packages/writing-host` 的空插件，能够注册一个只读 ping tool；卸载可完整清理。
- [ ] 实现 `packages/writing-client` 的 Hello World 入口，通过当前版本已声明的 UI Slot 注入，不能破坏原对话。

**P0 验收**：安装、启用、卸载、重启成功；留下实际运行命令与截图。不可修改 upstream agent loop。

## P1 素材库与 Skill（先做后端）

- [ ] 复用仓库已有 `corpus/originals`, `normalized`, `assets` 和 `catalog`；确认 Word 与 MD 的段落映射。
- [ ] 做导入 API，支持 DOCX 去重、图片保真、元数据生成、错误报告、访问路径检查。
- [ ] 建立中文分词检索索引，能搜到各篇材料里的标志性表述（如总体模式命名、专项行动名、机构全称），并给出 `source_id:paragraph_id` 回链。
- [ ] 为 `.dsh/skills/` 的五个 Skill 完成 DeepSeek 的发现配置、版本检查及实际调用测试。
- [ ] 实现 `material_list/search/read`，返回 paragraph_id 与有权限的原件查看入口。

**P1 验收**：3 DOCX + 3 MD 检索一致性、7 张图片仍可查看（S001 4 张；S002 3 张）、段落映射正确。对无授权路径读取必须失败。

## P2 首个写作闭环

- [ ] UI 提供「新建任务」「选择素材」「选择/覆盖写法」「提纲审批」「编辑正文」「证据核查」「导出 Markdown」。
- [ ] 建立任务状态机和草稿版本历史；未确认提纲时不得自行进入起草阶段。
- [ ] 模型提出的事实主张保留来源/审核状态；遇到冲突在 UI 显示两方证据。
- [ ] 运行 3 种方法各 1 个端到端用例；模拟任务取消、超时和重开会话。
- [ ] 形成最小人工审核流程，不执行自动投稿、公开发布或真实资料外发。

**P2 验收**：可保存并恢复一篇人工核实后的初稿；无来源数字按 `unsupported` 处理；导出的 Markdown 不破坏段落格式。

## P3 评测和改进

- [ ] 设计至少 15 个新增独立任务（每类至少 5 个）和经人工批准的参考答案/评价标准。
- [ ] 统一模型与资料，比较 A 基模、B 基模+Skill、C 全流程，评估事实缺失、结构质量、审核时长、tokens、延迟。
- [ ] 汇总问题与人工建议，改进 Skill，但每次改动经编辑确认并版本化。
- [ ] 再考虑 DOCX 导出、批量索引、向量检索等 P3+ 功能。

## 提交清单

- `docs/COMPATIBILITY.md`：版本与实际 API 证明。
- `packages/writing-host`、`packages/writing-client`：源码与启动说明。
- `tests/*`：转换、索引、方法路由、状态机、权限、安全和端到端测试。
- `docs/USER_GUIDE.md`：安装、导入资料、审稿和导出。
- `eval/RESULTS.md`：每阶段产出、测试日志、未解决风险。

## 拒绝验收条件

- 以“宣传材料”名义编造真实学校成果/领导引文。
- 用范文的事实直接替代新稿的事实依据。
- 忽略无批准的资料冲突，或显示虚假的“事实已验证”。
- 需要手改 DeepSeek Harness 核心源码才能安装。
- 将内部原件默认推送到外网或自动发布。
