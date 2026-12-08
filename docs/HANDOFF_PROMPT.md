# 直接投给 DeepSeek Harness 编码 Agent 的实施任务

请在当前 DeepSeek Harness 项目中为华东师范大学党委宣传部开发「智能写作工作台」插件。

**请先完整读取**：
1. `docs/TECHNICAL_PLAN.md`
2. `docs/AGENT_TASKS.md`
3. `catalog/materials.json` 与 `catalog/methods.json`
4. `.dsh/skills/*/SKILL.md`
5. DeepSeek Harness 当前安装版本的官方架构、Cordis API、UI Slots、Skill Registry、Tool Registry、Host/Client 通信机制。

你接收到的资料包含 3 篇原始 DOCX、3 份转换的 MD 和其图片。务必保持 Word 原件只读，Markdown 只是检索视图。

**执行顺序**：先实现 P0 并报告可用 API 和兼容性；再实现 P1 的素材索引及写作方法 Skill；之后实现 P2 的 UI 和完整写作闭环。每阶段运行测试，并记录通过/未完成。不要以“先搭一个漂亮页面”替代后端与出处审计。

必须使用插件化机制，不修改 DeepSeek Harness Agent loop；默认禁止数据外发与自动发布。第一版不做微调、不做多 Agent 工作流、不引入非必要向量数据库。方法选择不能自动证明事实可靠，所有数字、荣誉、日期、机构、引文必须有可回链的证据或标为待核实。

如本方案建议接口与当前仓库版本不一致，允许以实际源码为准作兼容调整，但需在 `docs/COMPATIBILITY.md` 说明差异；不能为了追求表面完成而伪造工具与 UI 能力。

**最终交付**：可安装插件、源码、配置、单测/集成测、最低限度操作说明、运行截图、已知问题列表。
