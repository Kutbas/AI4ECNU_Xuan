# 内部接口契约（建议规范，不是上游已存在 API）

- `EvidenceChunk`: `source_id`, `paragraph_ids[]`, `quote`, `origin_path`, `approval_status`, `retrieval_score`, `source_version`.
- `MethodCandidate`: `method_id`, `score`, `reason[]`, `required_evidence[]`, `missing_evidence[]`, `scope_warning[]`.
- `WritingTask`: `task_id`, `user_request`, `constraints`, `source_ids[]`, `method_id`, `outline_version`, `draft_version`, `status`, `created_at`, `updated_at`.
- `ClaimEvidence`: `claim_id`, `text_span`, `source_refs[]`, `support`, `review_status`, `reviewer_note`.
- `DraftArtifact`: `task_id`, `draft_version`, `text_md`, `claim_evidence[]`, `review_issues[]`, `approved_by`, `exported_at`.

`support` 仅允许 `supported|partial|unsupported|conflict|needs_external_verification`。只有具备审稿权限的人能修改 `review_status` 的最终批准值。
