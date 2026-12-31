# Danh Mục Tính Năng & Kỹ Năng (Feature & Skill Catalog)

> **Bảng tra cứu nhanh toàn diện:** Tổng hợp 32 Skills, 30 Slash Commands, 6 Personas, 6 Plugins, 8 Core Rules và các Workflow tự động hóa trong hệ thống `agent-skills` (Nhánh `main` chuyên trách BA - QA - SM - Code Review).

**Điều hướng nhanh:** [Tổng quan](#1-tổng-quan-hệ-thống) | [Slash Commands](#2-danh-mục-slash-commands-30-lệnh) | [Kỹ năng Skills](#3-danh-mục-kỹ-năng-skills-32-skills) | [Ma trận Vai trò Personas](#4-ma-trận-vai-trò-personas--ranh-giới) | [Luật Cốt lõi Rules](#5-hệ-thống-luật-rules--chính-sách) | [Domain & References](#6-tài-liệu-nghiệp-vụ--references)

---

## 1. Tổng quan Hệ thống

| Thành phần | Số lượng | Vị trí lưu trữ | Vai trò / Mục đích |
|---|:---:|---|---|
| **Plugins** | 6 | `plugins/` | Các gói module: `ba-po`, `qa`, `code-reviewer`, `scrum-master`, `fintech-data`, `core` |
| **Vai trò (Personas)** | 6 | `plugins/*/agents/` | BA/PO, QA/SDET, Scrum Master, Code Reviewer, Security Auditor, Web Performance Auditor |
| **Skills** | 32 | `plugins/*/skills/` | Kỹ năng chuyên môn thực thi theo chuẩn Progressive Disclosure 3 tầng |
| **Slash Commands** | 30 | `plugins/*/commands/` | Lệnh tắt kích hoạt nhanh quy trình nghiệp vụ |
| **Core Rules** | 8 | `.agents/rules/` + `AGENTS.md` | Luật định hình hành vi, an toàn git, và chuẩn mực output |
| **n8n Nodes / Workflows** | 17 workflows / 33 nodes | `n8n-workflows/`, `scripts/n8n-nodes/` | Tự động hóa Fast-Path, Host Bridge, Cron & Webhooks |
| **Domain Guides** | 40+ docs | `references/`, `docs/` | Tri thức chứng khoán KRX, Trading API, TimescaleDB, QA SDK |

---

## 2. Danh mục Slash Commands (30 lệnh)

Tất cả lệnh được định nghĩa đồng bộ qua TOML (`plugins/*/commands/`) và tự động nạp vào CLI / Antigravity / Claude Code (trên OpenAI Codex dùng cú pháp `$skill-name`).

### 2.1. Phân tích Nghiệp vụ & Sản phẩm — BA/PO (`plugins/ba-po` — 9 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/ba-spec` | `{issueKey}` | `spec/final.md` | Import từ Jira/Confluence, quét gaps, lập Business Spec bàn giao. |
| `/ba-refine` | `{issueKey}` | `spec/refined.md` + `testability-manifest.json` | Brainstorm phân kỳ/hội tụ ý tưởng thô và cập nhật spec lên Jira. |
| `/ba-push-jira` | `{issueKey}` | Jira Description ADF | Đẩy trực tiếp spec lên Jira kèm inline mockup (không chạy lại quy trình refine). |
| `/ba-interview` | `{issueKey}` | Spec Clarifications | Phỏng vấn tương tác 1-1 làm rõ điểm mù logic nghiệp vụ. |
| `/ba-user-stories` | `{issueKey}` | `spec/user-stories.md` | Viết User Stories theo chuẩn INVEST kèm Acceptance Criteria Gherkin. |
| `/ba-gap-analysis` | `{issueKey}` | `spec/gap-analysis.md` | Phân tích khoảng cách AS-IS vs TO-BE và lộ trình chuyển đổi. |
| `/ba-prioritize` | `{issueKey}` | `spec/backlog.md` | Ưu tiên tính năng/backlog theo mô hình MoSCoW hoặc WSJF. |
| `/ba-stakeholder` | `{issueKey}` | `spec/stakeholders.md` | Phỏng vấn đa đối tượng (PO, Dev Lead, Compliance, End-user). |
| `/ba-process` | `{issueKey}` | `spec/process-as-is.md` / `process-to-be.md` | Vẽ sơ đồ quy trình nghiệp vụ (BPMN / Swimlane / Flowchart). |

### 2.2. Kiểm thử & Đảm bảo Chất lượng — QA/SDET (`plugins/qa` — 6 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/qa-test-design` | `{issueKey}` | `checklist.md` + `.feature` | Thiết kế bộ test 7 trục: `Input Field Inventory` (14 loại field API/WS), BVA/EP, Bảo mật 4 nền tảng (API/WS/Web/Mobile) & BDD Gherkin. |
| `/qa-auto-design` | `{issueKey}` | Test Automation code | Sinh mã test tự động Playwright/Pytest (SDK Index, 100% parity `@security` & `@validation` parametrize, `qa-lint.js`). |
| `/qa-run-test` | `{issueKey}` | `report.md` + `test-output.log` | Chạy test automation, ghi nhận 100% request/response log. |
| `/qa-full-pipeline` | `{issueKey} [--auto]` | Full Test Suite + Report | Chạy toàn bộ pipeline QA 1 lệnh (Design → Push → Auto → Run). |
| `/qa-code2spec` | `{path}` | Reverse-engineered Spec | Dịch ngược mã nguồn và commit history thành đặc tả nghiệp vụ. |
| `/qa-squash-push` | `{issueKey}` | Squash TM Sync | Đồng bộ kịch bản Gherkin lên hệ thống quản lý test Squash TM. |

### 2.3. Review Code, Bảo mật & Hiệu năng — CR & Auditors (`plugins/code-reviewer` — 4 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/cr-review` | `[mrUrl/branch]` | Review assessment | Đánh giá code đa chiều (Kiến trúc, logic, hiệu năng, clean code, testability). |
| `/cr-code-simplify` | `[path]` | Simplified code | Tối ưu hóa, làm gọn mã nguồn và test mock mà không đổi hành vi logic. |
| `/security-audit` | `[path]` | Security audit report + JSON | Kiểm toán bảo mật 6 pha chuẩn 16 danh mục (OWASP Top 10, Fintech TOCTOU, WebSocket, Mobile MASVS) & Security-to-QA Handoff. |
| `/webperf-audit` | `[url]` | CWV report | Đo lường và tối ưu Core Web Vitals (LCP, FID/INP, CLS). |

### 2.4. Điều phối Agile & Quản lý Dự án — Scrum Master (`plugins/scrum-master` — 4 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/sm-sprint-planning` | `[sprintId]` | Sprint backlog plan | Tính velocity, phân tích năng lực và kéo backlog cho Sprint mới. |
| `/sm-daily-standup` | `[sprintId]` | Daily standup report | Thống kê tiến độ Jira, phân tích cân bằng tải và lưu file trace. |
| `/sm-impediment-triage`| `[sprintId]` | Risk triage report | Quét các ticket bị treo/kẹt quá lâu trên board và đề xuất hướng xử lý. |
| `/sm-sprint-retrospective`| `[sprintId]` | Retrospective summary | Phân tích burndown, rút ra bài học What went well / To improve. |

### 2.5. Dữ liệu & Đối chiếu Chứng khoán — Fintech Data (`plugins/fintech-data` — 1 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/db-recon` | `[topic/date]` | Reconciliation report | Quét và đối chiếu sai lệch dữ liệu thị trường KRX MDDS trên TimescaleDB. |

### 2.6. Pipeline Phối hợp & Meta Skills — Core (`plugins/core` — 6 lệnh)

| Command | Tham số | Đầu ra chính | Mục đích & Khi nào dùng |
|---|---|---|---|
| `/flowchart` | `{path}` | `.svg` / `.png` | Xuất sơ đồ Editorial HTML/SVG sang định dạng đồ họa sắc nét qua Playwright. |
| `/e2e-delivery` | `{issueKey}` | Full Delivery Pipeline | Điều phối vòng đời: BA phân tích → QA thiết kế & test → CR review. |
| `/sync` | `[group/repo]` | Git remote-mirror sync | Đồng bộ remote-mirror toàn bộ nhánh local (hỗ trợ `--keep-local`, `--primary-only`). |
| `/learn` | `—` | Rule mới | Đúc kết kinh nghiệm từ session vào `.agents/rules/lessons-learned.md` (tự động sinh). |
| `/save-checkpoint` | `—` | Checkpoint file | Nén ngữ cảnh phiên làm việc thành snapshot nhỏ gọn. |
| `/load-checkpoint` | `[id]` | Restored session | Khôi phục trạng thái làm việc từ Checkpoint. |

---

## 3. Danh mục Kỹ năng Skills (32 Skills)

Mỗi skill tuân thủ cấu trúc **Progressive Disclosure 3 tầng**:
- **Level 1 (Frontmatter):** `name` + `description` (chứa điều kiện kích hoạt) + `metadata:` (~100 tokens, luôn nạp trong registry).
- **Level 2 (Body):** `SKILL.md` (< 120 dòng), gồm quy trình 3-5 bước và tiêu chí hoàn thành.
- **Level 3 (Resources):** Thư mục `references/` (kiến thức), `assets/` (tools/templates thực thi) và `agents/openai.yaml` (Codex UI metadata) mở theo nhu cầu.

```mermaid
graph TD
    subgraph "Level 1: Registry (Luôn nạp)"
        L1["YAML Frontmatter<br/>name + description + metadata (~100 tokens)"]
    end
    subgraph "Level 2: Execution Plan (Nạp khi kích hoạt)"
        L2["SKILL.md Body<br/>50-100 dòng hành động cụ thể (<5k tokens)"]
    end
    subgraph "Level 3: Bundled Resources (Mở theo nhu cầu)"
        L3A["references/<br/>Domain Rules & Checklists"]
        L3B["assets/<br/>Scripts, Tools, Mockups"]
    end
    L1 -->|Trigger match| L2
    L2 -->|Chỉ nạp khi cần sâu| L3A
    L2 -->|Chỉ nạp khi cần chạy| L3B
```

### Bảng tra cứu 32 Skills theo 6 Plugins:

| Plugin | Tên Skill | Mục đích cốt lõi | Trigger kích hoạt chính |
|---|---|---|---|
| **ba-po** | `ba-spec` | Tạo Business-Spec từ Jira | Phân tích yêu cầu, import Jira issue lần đầu |
| **ba-po** | `ba-refine` | Tinh chỉnh spec và sync Jira | Khi cần brainstorm, bổ sung AC, đẩy Jira |
| **ba-po** | `ba-interview-me` | Phỏng vấn làm rõ điểm mù | Khi spec thô còn nhiều giả định chưa rõ |
| **ba-po** | `ba-user-story-writing` | Viết User Stories INVEST | Khi cần chia nhỏ yêu cầu thành Stories |
| **ba-po** | `ba-gap-analysis` | Phân tích AS-IS vs TO-BE | So sánh hệ thống hiện tại và mục tiêu |
| **ba-po** | `ba-backlog-prioritization` | Ưu tiên Backlog MoSCoW | Lên kế hoạch Sprint, sắp xếp tính năng |
| **ba-po** | `ba-stakeholder-interview` | Phỏng vấn đa bên liên quan | Thu thập yêu cầu từ nhiều phòng ban |
| **ba-po** | `ba-process-modeling` | Vẽ sơ đồ BPMN / quy trình | Mô hình hóa quy trình nghiệp vụ |
| **ba-po** | `ba-design-flowchart` | Render sơ đồ Editorial | Tạo flowchart, ERD, sequence diagram |
| **ba-po** | `ba-design-mockup` | Dựng Mockup Prod-Twin | Thiết kế giao diện WEB/APP bám sát codebase, kiểm định Fidelity Score ≥ 90% |
| **ba-po** | `ba-design-tracking` | Thiết kế Client Tracking Snowplow/Iglu | Tiêu đề task có từ khóa tracking/theo dõi thao tác (`io_encapital_*`, `spec/tracking-plan.json`) |
| **qa** | `qa-test-design` | Thiết kế Checklist + Gherkin (7 trục) | Lập `Input Field Inventory` (14 loại field), bảo mật 4 nền tảng API/WS/Web/Mobile & BDD |
| **qa** | `qa-auto-design` | Viết Automation code chuẩn POM | Sinh mã Playwright/Pytest từ Gherkin (parity `@security` & `@validation` parametrize) |
| **qa** | `qa-run-test` | Chạy test & xuất báo cáo log | Thực thi test suite, đo lường trung thực |
| **qa** | `qa-full-pipeline` | Full pipeline QA tự động | Chạy 1 lệnh từ Design tới Report |
| **qa** | `qa-code2spec` | Dịch ngược mã nguồn thành spec | Đối chiếu code thực tế với yêu cầu |
| **qa** | `qa-squash-push` | Đẩy test cases lên Squash TM | Đồng bộ Gherkin vào Campaign Test Plan |
| **code-reviewer** | `cr-review-code-and-quality` | Review code đa chiều 5 trục | Đánh giá MR/PR trước khi merge (kèm `CONSTRAINTS.md` Ratchet & `check-silencing-guard.js`) |
| **code-reviewer** | `cr-code-simplification` | Đơn giản hóa mã nguồn | Rút gọn code phức tạp nhưng giữ nguyên logic |
| **code-reviewer** | `security-code-audit` | Quét bảo mật 16 danh mục OWASP/WS/MASVS | Kiểm toán an ninh mã nguồn & Security-to-QA Handoff |
| **code-reviewer** | `webperf-core-vitals` | Kiểm toán Core Web Vitals | Đo lường LCP, INP, CLS trên trang web |
| **scrum-master** | `sm-sprint-planning` | Lập kế hoạch Sprint tự động | Tính velocity, chốt sprint backlog |
| **scrum-master** | `sm-daily-standup` | Báo cáo Daily Standup tự động | Họp standup, lưu báo cáo trace |
| **scrum-master** | `sm-impediment-triage` | Xử lý sự cố và blockers | Ticket bị treo, phát hiện điểm nghẽn |
| **scrum-master** | `sm-sprint-retrospective`| Tổng kết và rút kinh nghiệm Sprint | Kết thúc Sprint, họp retrospective |
| **fintech-data** | `db-timescale-reconciler` | Đối chiếu dữ liệu KRX MDDS | Quét sai lệch số liệu sàn trên TimescaleDB |
| **core** | `meta-context` | Tối ưu hóa nạp ngữ cảnh | Giảm lãng phí token khi thiết lập phiên |
| **core** | `meta-using-agent-skills` | Khám phá & định tuyến skills | Định hướng chọn skill phù hợp |
| **core** | `meta-session-checkpoint` | Nén/khôi phục context phiên | Lưu hoặc phục hồi trạng thái làm việc |
| **core** | `meta-continuous-learning` | Đúc kết tri thức thành Rules | Sau khi giải quyết xong bài toán phức tạp |
| **core** | `meta-cross-validation` | Thẩm định ma trận truy vết & Doubt Cycle | Kiểm tra độ bao phủ Spec ↔ Code ↔ Test và phản biện đối kháng ngữ cảnh sạch |
| **core** | `repo-group-sync` | Đồng bộ toàn bộ repos nội bộ | Fetch & pull code mới nhất từ GitLab |

---

## 4. Ma trận Vai trò (Personas) & Ranh giới

Trong workspace này, bạn đóng vai trò là **Kỹ sư Đảm bảo Chất lượng & Nghiệp vụ Toàn diện (BA-QA-SM-CR AI Engineer)**:

```mermaid
flowchart LR
    BA["👔 BA/PO<br/>(WHAT & WHY)"] -->|final.md| QA["🧪 QA/SDET<br/>(HOW TO VERIFY)"]
    DEV_TEAM["👥 DEVELOPER TEAMS<br/>(Repo Microservices ngoài)"] -.->|Code & MR| QA & CR
    QA -->|E2E Test Report| CR["🔍 REVIEW & AUDIT<br/>(QUALITY GATES)"]
    DEV_TEAM -.->|MR trên GitLab| CR
    SM["⏱️ SCRUM MASTER<br/>(AGILE ORCHESTRATION)"] -.->|Điều phối nhịp độ| BA & QA & CR
```

| Hoạt động SDLC | BA/PO | QA/SDET | CR & Security | Scrum Master | Developer Teams (Bên ngoài) |
|---|:---:|:---:|:---:|:---:|:---:|
| **Phân tích yêu cầu & Specs** | ✅ **Owner** | ❌ | ❌ | ❌ | Tham vấn kỹ thuật |
| **Checklist & Gherkin Scenarios**| ❌ | ✅ **Owner** | ❌ | ❌ | Tham khảo để code |
| **Automation Test (E2E/API/WS)** | ❌ | ✅ **Owner** | ❌ | ❌ | ❌ |
| **Chạy kiểm thử & Xuất log 100%**| ❌ | ✅ **Owner** | ❌ | ❌ | ❌ |
| **Audit Bảo mật & Hiệu năng Web**| ❌ | 🔍 Hỗ trợ | ✅ **Owner** | ❌ | Nhận báo cáo để sửa |
| **Code Review MR trước Merge** | ❌ | 🔍 Testability| ✅ **Owner** | ❌ | Sửa theo review |
| **Điều phối Sprint & Standup** | ❌ | ❌ | ❌ | ✅ **Owner** | Cập nhật trạng thái |

---

## 5. Hệ thống Luật (Rules) & Chính sách

Nằm tại `.agents/rules/` và được kích hoạt tự động 100% (**Always-on**):

1. **[action-first-adhd.md](.agents/rules/action-first-adhd.md) — Giao tiếp Trực diện & Focus Protocol**
   - *Lead With Action:* Dòng đầu luôn là kết quả hoặc lệnh thực thi. Cấm câu chào dạo đầu.
   - *Matter-of-Fact Errors:* Báo lỗi gồm `Dòng lỗi` + `Nguyên nhân` + `Cách khắc phục`.
   - *Focus Protocol:* Giữ vững 1 task duy nhất, cấm lạc đề (No rabbit holes, scope guard).
2. **[autonomy-contract.md](.agents/rules/autonomy-contract.md) — Hợp đồng Tự chủ**
   - Mặc định **DỪNG SAU MỖI ARTIFACT (Single-Task Hard Stop)**; chỉ tự chuyển phase trong Orchestrator (`/qa-full-pipeline`, `/e2e-delivery`) hoặc khi có cờ `--auto`.
   - Chỉ dừng hỏi người dùng trong 5 trường hợp đóng: thiếu input bắt buộc, thiếu credential, câu hỏi 🔴 Critical, sắp commit/merge vào main, hoặc thao tác không hoàn tác được bằng git.
3. **[git-workflow.md](.agents/rules/git-workflow.md) — Quy trình Phân nhánh Git**
   - ❌ **CẤM commit trực tiếp vào `main`/`master`** (Được bảo vệ bằng Git Hook & Agent Hook).
   - Tạo nhánh feature (`feature/{issueKey}`, `fix/{issueKey}`) → Code & Test → Trình bày phê duyệt → Commit sau khi approve → Merge vào main.
4. **[workspace-paths.md](.agents/rules/workspace-paths.md) — Cấu trúc Thư mục Artifacts**
   - Bắt buộc mọi artifact nằm trong `workspace/issues/{issueKey}/`:
     - `source/`: Tài liệu gốc tải về (PDF, Jira JSON)
     - `spec/`: Đặc tả nghiệp vụ `spec/final.md`, sơ đồ quy trình
     - `tech/`: Tech-spec, kế hoạch lập trình `plan.md`
     - `test/`: Checklist, file `.feature`, mã automation test
     - `trace/`: Ma trận truy vết yêu cầu ↔ test
5. **[confidence-level.md](.agents/rules/confidence-level.md) — Hệ thống Điểm Tự tin**
   - Công thức: `confidence = (completeness * 0.6) + (certainty * 0.4)`.
   - Thẩm định tính đầy đủ và minh bạch của artifact trước khi bàn giao.
6. **[skills-contributing.md](.agents/rules/skills-contributing.md) — Quy Chuẩn Đóng Góp Kỹ Năng**
   - Quy chuẩn tạo skill mới: cấu trúc 3 tầng (SKILL.md, references/, assets/), đặt tên `kebab-case`.
   - Ngưỡng ngân sách token: tối ưu <= 120 dòng, cảnh báo nếu > 180 dòng.
7. **[grounding-contract.md](.agents/rules/grounding-contract.md) — Hợp Đồng Bắt Rễ Dữ Liệu & Chống Ảo Giác**
   - Bắt rễ 100% assertion/endpoint/mã lỗi vào nguồn thật (Jira, Spec, DB, Code); thiếu thông tin ghi `# NEEDS-SPEC`.
   - *Evidence-or-Stop & Few-Shot Quarantine:* Chỉ báo hoàn thành khi có exit code 0 / file thật; cấm sao chép số liệu ví dụ mẫu.
8. **[data-tracking-guidelines.md](.agents/rules/data-tracking-guidelines.md) — Quy Tắc Data Tracking & Analytics**
   - Phân tách rõ Client Event Tracking (Snowplow/Iglu `io_encapital_*` — skill `ba-design-tracking`) với Data Analytics (metric/KR, research report, dashboard, A/B test — mở on-demand `references/data-analytics-guidelines.md`).
   - Năm nguyên tắc bất biến: chốt định nghĩa trước, dữ liệu UAT READ-ONLY, sample hợp lệ/xử lý ngoại lai, mọi nhận định kèm evidence, trung thực trong thử nghiệm.

*(Xem thêm quy tắc **Anti-Leak & Zero Pollution** trong `AGENTS.md`: không in nội dung nội bộ của `SKILL.md` ra báo cáo và không tạo file rác ngoài `workspace/`.)*

---

## 6. Tài liệu Nghiệp vụ & References

| Tài liệu | Đường dẫn | Mục đích sử dụng |
|---|---|---|
| **Domain Chứng khoán & Fintech** | [`references/securities-domain-rules.md`](references/securities-domain-rules.md) | Luật KRX, phiên giao dịch HOSE/HNX/UPCoM, tick size, tính toán sức mua |
| **SDK Index Tra cứu Code Test** | [`plugins/qa/skills/qa-auto-design/references/sdk-map.json`](plugins/qa/skills/qa-auto-design/references/sdk-map.json) | Bản đồ tái sử dụng class Auth, Trading API, MarketData API, WS Client |
| **Quy chuẩn Subagents Handoff** | [`docs/architecture/subagent-handoff-protocol.md`](docs/architecture/subagent-handoff-protocol.md) | Phân quyền Tool Scoping, Context Window cách ly và quy trình bàn giao |
| **Quy tắc Vận hành QA** | [`plugins/qa/skills/qa-full-pipeline/references/qa-operational-rules.md`](plugins/qa/skills/qa-full-pipeline/references/qa-operational-rules.md) | Chuẩn mực ghi log 100%, tham số hóa đa sàn, input validation & bảo mật 4 nền tảng |
| **Ma Trận Validate 14 Loại Field (API/WS)** | [`plugins/qa/skills/qa-test-design/references/input-validation-matrix.md`](plugins/qa/skills/qa-test-design/references/input-validation-matrix.md) | Quy tắc `Input Field Inventory` và Single-Field Mutation cho 14 loại input field API/WS |
| **Kịch Bản Bảo Mật 4 Nền Tảng (QA)** | [`plugins/qa/skills/qa-test-design/references/security-testing-scenarios.md`](plugins/qa/skills/qa-test-design/references/security-testing-scenarios.md) | Bộ quy tắc sinh checklist & Gherkin `@security` cho API, WebSocket, Web UI & Mobile (MASVS) |
| **Chiến lược n8n & Host Bridge** | [`docs/architecture/n8n-integration-strategy.md`](docs/architecture/n8n-integration-strategy.md) | Kiến trúc n8n Fast-Path Fabric, Host Runner Bridge & CA doanh nghiệp |
| **Security Assurance Case** | [`docs/architecture/security-assurance-case.md`](docs/architecture/security-assurance-case.md) | Mô hình mối đe dọa (T1–T6) & ranh giới tin cậy cho runtime cục bộ |
| **Editorial Diagram Style Guide** | [`plugins/ba-po/skills/ba-design-flowchart/references/style-guide.md`](plugins/ba-po/skills/ba-design-flowchart/references/style-guide.md) | Chuẩn thiết kế sơ đồ phẳng, tinh tế, typography hiện đại |
| **UI Component Map & Design System** | [`plugins/ba-po/skills/ba-design-mockup/references/ui-component-map.json`](plugins/ba-po/skills/ba-design-mockup/references/ui-component-map.json) | Từ điển linh kiện giao diện Web/Mobile Trading phục vụ dựng mockup |
| **Data Analytics & Metric Guidelines** | [`references/data-analytics-guidelines.md`](references/data-analytics-guidelines.md) | Thuật ngữ, thiết kế metric/KR, Probe Analysis, A/B test, chọn biểu đồ, Research Template 5 mục |
| **TimescaleDB Schema (MDDS raw + client models)** | [`references/timescale-schema.md`](references/timescale-schema.md) | Hub 118 bảng + Data Lineage 73 bảng MDDS (30 MsgType FIX · 10 file SFTP · 29 client model V2/V3) và `references/timescale/01-03` |
| **Atlassian Rules** | [`references/atlassian-rules.md`](references/atlassian-rules.md) | Quy tắc thao tác Jira/Confluence & chuẩn ADF |
| **Snowplow & Iglu Guide** | [`plugins/ba-po/skills/ba-design-tracking/references/snowplow-iglu-guide.md`](plugins/ba-po/skills/ba-design-tracking/references/snowplow-iglu-guide.md) | Chuẩn đặt tên `io_encapital_*`, Iglu URI, chống Bad Rows & PII |

---

## 7. Tiện Ích Dòng Lệnh Mở Rộng & Tra Cứu Scripts (CLI & Scripts Reference)

| Lệnh / Tiện ích | Cú pháp | Mục đích |
|---|---|---|
| **Pipeline Kiểm định Toàn diện** | `npm test` | Chạy toàn bộ 11 cổng validators + 55 unit test suites (449 tests) + 164 trigger evals & 47 behavioral evals |
| **Kiểm tra Môi trường 1 Lệnh** | `npm run doctor` | Kiểm tra Node, `jq`, `.venv`, `.env`/`.env.n8n`, Host Bridge, n8n và tích hợp 3 agents (`--offline`, `--json`) |
| **Chạy Validators (Lint)** | `npm run lint` hoặc `npm run validate` | Chạy lần lượt cả 11 script kiểm định chất lượng bên dưới |
| ↳ *Gate 1: Skills Structure* | `npm run validate:skills` | Kiểm định cấu trúc SKILL.md, frontmatter YAML và từ khóa kích hoạt |
| ↳ *Gate 2: Command Parity* | `npm run validate:commands` | Kiểm định đồng bộ giữa commands TOML và Markdown |
| ↳ *Gate 3: Scope Guard* | `npm run validate:scope` | Kiểm tra ranh giới phạm vi và ngăn ngừa scope creep |
| ↳ *Gate 4: Version Manifests* | `npm run validate:versions` | Kiểm tra tính nhất quán phiên bản giữa các manifests |
| ↳ *Gate 5: Relative Links* | `npm run validate:links` | Kiểm tra liên kết tham chiếu tương đối trong references/ |
| ↳ *Gate 6: Code References* | `npm run validate:refs` | Kiểm tra tính tồn tại của các hàm/class code được tham chiếu |
| ↳ *Gate 7: Canonical Workspace* | `npm run validate:paths` | Kiểm định ranh giới 5 thư mục canonical `workspace/issues/{issueKey}/` |
| ↳ *Gate 8: Icons Gallery* | `npm run validate:icons` | Kiểm tra thư viện icon Lucide phục vụ sơ đồ flowchart |
| ↳ *Gate 9: n8n Node Sync* | `npm run validate:nodes` | Kiểm định đồng bộ mã JavaScript với file JSON workflow n8n |
| ↳ *Gate 10: Token Budget* | `npm run validate:tokens` | Kiểm định độ dài & ngân sách token cho 32 file `SKILL.md` |
| ↳ *Gate 11: Env Integrity* | `npm run validate:env` | Kiểm định biến môi trường active trong `.env.example` (chống biến chết/trùng, tôn trọng biến reserved) |
| **Lưu Trữ Workspace Issue** | `npm run workspace:archive` | Đóng gói nén thư mục `workspace/issues/` phục vụ lưu trữ |
| **So sánh Checkpoint Diff** | `npm run checkpoint:diff` | So sánh biến động file `workspace/` so với snapshot gần nhất |
| **Cài đặt cho Antigravity / Gemini CLI** | `npm run setup:agy` / `npm run unlink:agy` | Đồng bộ hoặc gỡ bỏ 6 plugins & rules vào `~/.gemini/config/` |
| **Cài đặt cho Claude Code** | `npm run setup:claude` / `npm run unlink:claude` | Tạo hoặc gỡ bỏ symlink `agent-skills` vào `~/.claude/` |
| **Cài đặt cho OpenAI Codex** | `npm run setup:codex` / `npm run unlink:codex` | Tạo hoặc gỡ bỏ 32 skill symlinks vào `~/.codex/skills/` |
| **Đóng gói cho ChatGPT** | `npm run chatgpt:export` | Xuất 7 file tri thức chuẩn hóa vào `dist/chatgpt/` cho ChatGPT Projects / Custom GPTs |
| **Export Plugin Độc lập** | `npm run plugin:export -- -p <name> [--tar]` | Đóng gói 1 plugin thành thư mục độc lập hoặc file `.tar.gz` |
| **Quét UI Design System** | `npm run scan:ui-components` | Quét UI components từ web/mobile trading sang dictionary |
| **Quản Lý Máy Ảo Colima** | `npm run colima:start` / `:status` / `:stop` | Khởi động/kiểm tra/dừng máy ảo Colima (2 CPU, 2GB RAM) |
| **Quản Lý Host Runner Bridge** | `npm run bridge:start` / `:status` / `:stop` | Khởi động, kiểm tra hoặc dừng Host Runner Bridge (`127.0.0.1:5680`) |
| **Quản Lý Container n8n** | `npm run n8n:up` / `:down` / `:logs` | Bật Host Bridge + container `agent-skills-n8n` kèm 17 workflows, dừng hoặc xem log |
| **Xuất Workflows n8n Phân Loại**| `npm run n8n:export` | Xuất và tự động phân loại workflows về đúng 4 thư mục con |
| **Làm Sạch & Nạp Lại Workflows**| `npm run n8n:clean` | Xóa sạch workflow cũ trong SQLite và nạp lại 17 workflows chuẩn |
| **Đồng Bộ Node Code n8n** | `npm run n8n:sync-nodes` | Đồng bộ 33 node scripts từ `scripts/n8n-nodes/` vào JSON |


