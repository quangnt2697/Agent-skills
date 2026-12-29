# Workspace Paths — Quy ước đường dẫn output cho skills

## 1. Ba loại Workspace
1. **Per-Issue (`workspace/issues/{issueKey}/`)**: Mọi artifact của 1 Jira issue hoặc 1 module (`qa-code2spec`).
2. **Sprint (`workspace/sprints/{sprintId}/`)**: Kế hoạch, standup, blockers, retro cấp Sprint (Scrum Master).
3. **Adhoc (`workspace/adhoc/{slug}/`)**: Báo cáo review, security audit, webperf, db-recon không gắn ticket.

> ⚠️ **CẤM TUYỆT ĐỐI:** Không tạo `reports/`, `docs/`, `output/` ở gốc repo. Mọi báo cáo/log đều phải nằm dưới `workspace/`.

## 2. Test Data Chỉ Dùng Metabase UAT
- ✅ Đọc dữ liệu chứng khoán từ `$METABASE_UAT_DB_TIMESCALE_ID` (`METABASE_ENV=uat`, ưu tiên bảng v3).
- ❌ Cấm hardcode giá/mã vi phạm biên độ; mọi truy vấn Metabase đều READ-ONLY & UAT-only.

## 3. Neo Root Repo & Tạo Thư Mục Trước Khi Ghi
```bash
cd "$(git rev-parse --show-toplevel)"
mkdir -p workspace/issues/{issueKey}/<source|spec|tech|test|trace>
```

## 4. Cây Thư Mục Chuẩn

### Per-Issue Workspace (`workspace/issues/{issueKey}/`)
Tối đa 3 tầng, `{issueKey}` chỉ xuất hiện 1 lần (ngoại lệ duy nhất `{issueKey}.feature` cho Squash TM):
```text
workspace/issues/{issueKey}/
├── .pipeline-state.json
├── source/                         # Input gốc ({issueKey}.pdf, jira-issue.json, multi-source-context.md, refs/)
├── spec/                           # BA/PO: final.md, refined.md, refined-draft.md, testability-manifest.json,
│                                   #        mockup-decision.json, design-system.json, design-tokens.css,
│                                   #        asis-inventory.{json,md}, tracking-plan.json, diagrams/, gap-analysis.md,
│                                   #        user-stories.md, backlog.md, process-{as-is,to-be}.md, stakeholders.md, push-log.json
├── tech/                           # Kế hoạch kỹ thuật: tech-spec.md, plan.md, todo.md, diagrams/
├── test/                           # QA: fixtures/, checklist.md, {issueKey}.feature, steps/,
│                                   #     backstage/<camelCase>.feature, backstage/backstage-manifest.json,
│                                   #     result/{junit.xml,report.{html,md},summary.md,test-output.log,coverage/,screenshots/}
└── trace/                          # meta-cross-validation: matrix.md, gaps.md;
                                    # data analytics/research: research-report.md (nếu có)
```

### Sprint & Adhoc & Archive
- **Sprint:** `workspace/sprints/{sprintId}/` gồm `tech/sprint-plan.md` và `trace/{daily-standup-report,blockers-triage,sprint-retrospective-report}.md`.
- **Adhoc:** `workspace/adhoc/{slug}/trace/{code-review-report,security-audit-report,webperf-report,review-report,research-report}.md` (hoặc `database/`, `reports/`).
- **Archive (> 30 ngày):** `workspace/archive/{issueKey}/` qua `npm run workspace:archive`.
- **Dọn nháp sau push Jira:** `npm run workspace:clean [issueKey]` (giữ `refined.md`, `final.md`, `testability-manifest.json`, `mockup-decision.json`, `design-system.json`, `design-tokens.css`, `asis-inventory.*`, `tracking-plan.json`, `diagrams/`, `source/` mới nhất; xóa nháp/adf.json/.scratch).

## 5. Đơn vị công việc không có Jira issueKey
- `qa-code2spec`: `workspace/issues/{tên_file}/spec/final.md`
- `ba-stakeholder-interview`: `workspace/issues/{project-slug}/spec/stakeholders.md`
- `cr-review-code-and-quality` / `security-code-audit` / `webperf-core-vitals`: `workspace/adhoc/{slug}/trace/*.md`

> Kiểm chứng đường dẫn bằng `npm run validate:paths` (`scripts/validators/validate-artifact-paths.js`). Xem thêm: `.agents/rules/autonomy-contract.md`, `.agents/rules/git-workflow.md`.
