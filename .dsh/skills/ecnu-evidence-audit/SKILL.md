---
name: ecnu-evidence-audit
description: 审核宣传材料的时间、数字、人物、机构、荣誉、引文、成果和可推广结论是否有出处；生成需核实清单和证据映射。
---

# 事实证据与审核 Skill

## 规则

1. 先按句子或语义分句提取事实主张，特别是日期、数量、主体、活动、成果、机构名称、政策表述、领导引用、奖项荣誉。
2. 使用 `material_search` / `material_read` 查找与主张直接相关的来源段落。
3. 对每个主张输出 `supported`、`partial`、`unsupported`、`conflict`、`needs_external_verification` 之一。无来源一律不能是 `supported`。
4. 保留原文证据句与 `source_id:paragraph_id`，必要时回到 DOCX 核查；相似不代表充分支持。
5. 标出从行动到结果的因果跃迁、从部分成果到全校成果的不当外推、把计划表述成已完成。
6. 对不确定事项给出“待补材料/待编辑确认”，不能编造答案填平缺口。
7. 审核通过仅表示程序已完成检查；**不等于正式对外发布批准**。

## 输出

`claims[]`、`review_issues[]`、`draft_with_markers`、`safe_clean_draft`；在版本历史中保留人工处理记录。

## 工具化实现

已装 `@ecnu/dsh-writing-assistant` 时，用 `draft_validate` 得到同一份结构（字段名与本 Skill 一致）；它只做机器可判定的部分，`auto_located` 的来源必须由人工确认，年份冲突只列证据不取舍。审核结论不构成对外发布批准。
