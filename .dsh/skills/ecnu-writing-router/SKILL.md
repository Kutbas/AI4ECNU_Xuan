---
name: ecnu-writing-router
description: 用于高校党委宣传材料中的典型经验、改革案例和工作模式总结；先识别写作意图、匹配方法、检查素材充足性，再调用相应写作 Skill。
---

# 党委宣传材料写作方法导引

## 使用范围

本 Skill 首版仅对「工作模式总结」「问题导向改革经验」「经验案例总结」提供已从参考材料归纳的写法。其他文体可以做一般语言辅助，但必须明确告诉用户未建立经样本验证的方法，不可假装匹配成功。

## 路由过程

1. 读取用户目标：用途、拟投稿平台、文体、目标读者、篇幅、时间范围、是否需要成效、已有资料。
2. 使用 `material_list` / `material_search` 查询用户授权的材料，不能将文体样本自动当作当前项目的事实来源。
3. 基于 `catalog/methods.json` 的适用条件选择 1-3 个方法，给出“选择理由、所需证据、风险”。
4. 主要具备已成熟的特色机制与实施成效 → `ecnu-pattern-case`；主要围绕问题—措施—效果对应 → `ecnu-problem-driven`；需要总结具体案例、可推广启示 → `ecnu-experience-summary`。
5. 如果无合法事实来源，只提供提纲/待补材料清单，不生成声称已经发生的真实成果。
6. 方法选择后读取对应 Skill，先向用户呈现**可编辑提纲**，等待确认再起草正文。
7. 起草结束调用 `ecnu-evidence-audit`，输出「清洁草稿」与「待核对问题」两种视图。

## 优先级

用户明确提出的结构要求优先于一般范文建议，但**不能越过事实真实性、保密性和审核要求**。事实可信度与范文适配度是独立维度；详见 `docs/TECHNICAL_PLAN.md`。

## 工具化流程（已装 `@ecnu/dsh-writing-assistant` 时优先使用）

上述步骤有确定性工具可用，直接调用即可，不要自己手搓状态判断：

| 步骤 | 工具 | 要点 |
| --- | --- | --- |
| 3 方法匹配 | `writing_method_recommend` | 传入 request + document_type + source_ids，取 `candidates[0]`；无匹配时它会给「通用基模模式（未做模板验证）」 |
| 6 提纲确认 | `writing_task` | `create → select_sources → select_method → save_outline → approve_outline`；**未 approve_outline 时 `draft_save` 会拒绝起草** |
| 7 起草与审计 | `draft_save` / `draft_validate` / `draft_export` | `draft_validate` 产出 claims / review_issues / draft_with_markers / safe_clean_draft |
| 看进度 | `writing_workbench` | 返回工作台快照，客户端渲染成「素材/方法/提纲/草稿/审稿」面板 |

工具状态机是硬约束：不要用文字宣称「已批准」「已核实」，只能由工具返回的状态决定。

## 失败处理

- 文体无匹配：明确显示「通用基模模式（未做模板验证）」。
- 事实来源冲突：列出冲突来源，不自行决断。
- 用户要求直接发稿：仅生成送审稿，不代替人工审批/发布。
