# Chiến Lược Tích Hợp n8n Fast-Path (n8n Integration Strategy)

## 1. Tổng Quan & Triết Lý Thiết Kế

Hệ thống `agent-skills` áp dụng mô hình kiến trúc lai giữa **Tầng Tích Hợp Tự Động Hóa (n8n Fast-Path Fabric)** và **Tầng Nhận Thức (Cognitive Agent Layer)** nhằm đạt tốc độ thực thi tối đa (Wall-clock Time) và giảm thiểu tối đa token tiêu tốn.

### Nguyên Tắc n8n-First Fabric & Selective Plugins

Mọi kỹ năng (Skill) cần tương tác với dịch vụ bên ngoài (Jira, Confluence, Squash TM, TimescaleDB, và kênh thông báo tùy chọn) đều đi qua n8n Fast-Path Fabric:

```
[Agent Skill / CLI] ──(HTTP JSON)──▶ [n8n Fast-Path Webhook] ──▶ [External Service]
                                             │
                       (Nếu n8n offline → Báo user "npm run n8n" và DỪNG)
```

**Nguyên tắc cốt lõi (n8n-First + Selective Antigravity Plugins):**
- **n8n-First cho tích hợp tiêu chuẩn:** Toàn bộ tích hợp Jira/Confluence tiêu chuẩn, Squash TM batch, Metabase/TimescaleDB, Git diff cleaning, Security digest và Host Runner Bridge đi qua n8n Webhooks (`scripts/lib/n8n-client.js`). Không cài hoặc gọi MCP chung chung thay thế fast-path n8n (nhiều MCP schema thừa sẽ làm phình context và chậm phản hồi).
- **3 Antigravity Marketplace Plugins bổ trợ có chọn lọc:**
  - `Chrome DevTools` (`chrome-devtools-plugin`): Dùng trực tiếp cho live performance profiling/CWV (`lighthouse_audit`, `performance_*`), debug a11y, cookie 401/403 và memory leak; riêng chạy batch Pytest/Playwright và auto-login dump `locators.json` vẫn giữ qua Host Runner Bridge.
  - `Figma` (`figma`): Dùng trực tiếp khi ticket có link Figma trên Antigravity IDE để đọc design tokens/components; fallback `scripts/lib/figma-client.js` trên CLI/Codex.
  - `Atlassian TWG CLI` (`atlassian-twg-cli`): Chỉ dùng cho cross-source Rovo search, liên kết PR/Bitbucket hoặc truy vết owner (`twg-agentic-search`, `twg-context-discovery`), **không** dùng thay `prepJiraContext` / `fetchConfluenceDoc` / `sm-standup` của n8n.
- **Fail-Fast:** Nếu n8n offline hoặc timeout, báo ngay cho user khởi động bằng `npm run n8n` (hoặc `npm run n8n:up`) và DỪNG.
- **Ngoại lệ duy nhất cho Squash TM Sync:** Kỹ năng `/qa-squash-push` sử dụng shell script chuyên dụng `squash-push.sh` để quản lý session XSRF cookie nội bộ, dọn dẹp execution cũ và gán Campaign tự động.

---

## 2. Danh Mục Webhook Endpoints Chuẩn Hóa

Các workflow n8n được lưu trữ mẫu tại thư mục `n8n-workflows/`. Khi import vào n8n, các endpoint sau sẽ khả dụng tại `http://localhost:5678/webhook/<path>`:

| Endpoint | Method | Persona | Mục đích | Payload Input | Response Output |
|---|:---:|:---:|---|---|---|
| `/webhook/jira-prep` | `POST` | BA/PO | Lấy tóm tắt và mô tả Jira sạch (bỏ ADF rác) | `{"issueKey": "G3PTP-17396"}` | `{"issueKey", "summary", "status", "assignee", "descriptionSnippet"}` |
| `/webhook/jira-push-spec` | `POST` | BA/PO | Đẩy đặc tả Markdown hoàn chỉnh lên Jira issue thành mô tả hoặc comment ADF | `{"issueKey": "...", "specPath": "..."}` | `{"success": true, "issueKey": "..."}` |
| `/webhook/confluence-doc` | `POST` | BA/PO | Bóc tách Confluence Storage XHTML sang Markdown tinh gọn | `{"pageUrlOrId": "..."}` | `{"title", "version", "markdownContent", "stats"}` |
| `/webhook/securities-fixture` | `POST` | QA | Lấy Test Fixtures chứng khoán 4 sàn từ security_definition_v3 | `{}` | `{"auth", "segments": {derivatives, hose, upcom, hnx}, "sampleOrders"}` |
| `/webhook/web-ui-locator-discovery` | `POST` | QA | Khám phá locator Web UI thật: probe URL, login thật, dump DOM | `{"issueKey": "STK-201", "targetPage": "order"}` | `{"success", "loginSuccess", "locatorCount", "outputFile", "login_locators", "page_locators"}` |
| `/webhook/squash-batch` | `POST` | QA | Đẩy kịch bản Gherkin/Test Cases lên Squash TM (`SQUASH_BASE_URL` & `SQUASH_API_TOKEN` ép từ `$env`) | `{"issueKey": "G3PTP-17396", "project": "..."}` *(legacy: `{"folderId", "testCases": [...]}`)* | `{"success", "reportText", "syncMeta"}` |
| `/webhook/qa-run-test` | `POST` | QA | Kích hoạt chạy bộ test (sync hoặc async qua Host Bridge) | `{"issueKey": "...", "async": true}` | `{"runId": "...", "status": "RUNNING", "verdict": "..."}` |
| `/webhook/jira-ready-to-test` | `POST` | QA / Fast-Path | Nhận Webhook Jira chuyển trạng thái Ready to Test, trả kết quả kiểm tra test artifacts | `{"issue": {...}, "changelog": {...}}` | `{"isReadyToTest", "gherkinBadge", "autoScriptBadge", "suggestedCommand"}` |
| `/webhook/cr-diff-clean` | `POST` | Code Reviewer | Lọc bỏ lockfiles, minified bundle, phân tầng git diff | `{"rawDiff": "..."}` | `{"summary", "categorizedFiles", "cleanedDiffText"}` |
| `/webhook/security-scan` | `POST` | Security | Quét ngầm npm audit và rà soát secrets rò rỉ | `{"projectPath": "..."}` | `{"securityStatus", "vulnerabilities", "scorecardMarkdown"}` |
| `/webhook/securities-rule-matrix` | `POST` | QA | Lấy ma trận loại lệnh hợp lệ và bảng Examples tham số hóa đa sàn | `{"marketId": "STO", "boardId": "G1", "symbol": "SSI", "adminStatus": "CR"}` | `{"allowedOrders", "disallowedOrders", "isMtlFiltered", "multiSymbolExamples"}` |
| `/webhook/qa-domain-lint` | `POST` | QA | Kiểm định kịch bản Gherkin (.feature) tuân thủ quy tắc nghiệp vụ chứng khoán | `{"issueKey": "STK-100", "gherkinContent": "..."}` | `{"valid", "errorCount", "errors", "warnings", "checkedRules"}` |
| `/webhook/metabase-query` | `POST` | Data / All | Thực thi query SQL Read-Only lên Metabase TimescaleDB UAT | `{"db": "timescale", "sql": "..."}` | `{"data": [...], "columns": [...], "rowCount": 10, "sql": "...", "reportText": "..."}` |
| `/webhook/securities-domain-engine` | `POST` | QA | Tra cứu ma trận loại lệnh hợp lệ/bị cấm theo sàn, phiên, cờ SI (`getRuleMatrix`) | `{"action": "getRuleMatrix", "marketId": "STO", "boardId": "G1", "symbol": "SSI", "adminStatus": "CR"}` | `{"allowedOrders", "disallowedOrders", "isMtlFiltered", "multiSymbolExamples"}` |
| `/webhook/workspace-resolve` | `POST` | Core / All | Phân giải đường dẫn workspace cục bộ của issue hoặc sprint | `{"issueKey": "STK-100"}` | `{"issueKey", "workspacePath", "exists"}` |
| `/webhook/repo-sync` | `POST` | Ops / All | Kích hoạt đồng bộ mã nguồn các repo nội bộ qua Host Bridge | `{}` | `{"success", "summary"}` |
| `/webhook/sm-standup` | `POST` | Scrum Master | Lấy báo cáo Standup tiến độ Sprint để lưu file trace/ | `{}` | `{"reportText", "totalIssues", "stuckCount"}` |
| `/webhook/jira-my-tasks-poll` | `POST` | All | Kích hoạt quét thủ công các task Jira được phân công cho người dùng | `{}` | `{"polled": true, "count": 2}` |
| `/webhook/agent-trigger-skill` | `GET` | All | Nhận action link click từ Slack (có `ts` + `sig` HMAC), tự đóng tab trình duyệt, kích hoạt skill và gửi kết quả/lỗi về Slack | `?skill=ba-spec&issueKey=G3PTP-17396&ts=...&sig=...` | `HTML auto-close tab (200 OK)` |

---

## 3. Cách Tích Hợp Vào Từng Skill

### 3.1. Phân Hệ BA/PO (`ba-refine` & `ba-spec`)
- **Tại Phase 0 (Scan & Lấy Metadata):**
  Agent gọi trực tiếp n8n client qua `scripts/lib/n8n-client.js`:
  ```javascript
  import { prepJiraContext, fetchConfluenceDoc } from './scripts/lib/n8n-client.js';

  const cleanData = await prepJiraContext(issueKey);
  // cleanData đã được lọc sạch, nạp trực tiếp vào context!
  if (confluenceUrl) {
    const doc = await fetchConfluenceDoc(confluenceUrl);
    // doc.markdownContent đã được dọn sạch XHTML/CSS!
  }
  ```
- **Lợi ích:** Tiết kiệm 85% token và rút ngắn thời gian nạp dữ liệu từ 30s xuống 0.5s.

### 3.2. Phân Hệ QA (`qa-test-design`, `qa-auto-design`, `qa-squash-push`, `qa-run-test`)
- **Fast-Path Thiết Kế Kịch Bản Kiểm Thử (`qa-test-design`):**
  1. *Nạp Ma Trận Quy Tắc & Multi-Symbol Examples:*
     Khi thiết kế `Scenario Outline`, thay vì tự đoán hoặc đọc thủ công toàn bộ spec, Agent gọi nhanh qua `n8n-client.js`:
     ```javascript
     import { getSecuritiesRuleMatrix } from './scripts/lib/n8n-client.js';

     const matrix = await getSecuritiesRuleMatrix({
       marketId: 'STO',
       boardId: 'G1',
       eventId: 'BB1',
       symbol: 'HAG',
       adminStatus: 'CR' // Cổ phiếu diện Cảnh báo -> Tự động filter bỏ MTL!
     });
     // matrix.allowedOrders -> ['LO', 'ATC']
     // matrix.multiSymbolExamples -> Bảng mẫu 4 sàn chuẩn xác 100% để paste vào Examples!
     ```
  2. *Kiểm Định Quy Tắc Nghiệp Vụ Chứng Khoán Gherkin (Domain Linter):*
     Tại Giai đoạn 3 (Xác minh & Bàn giao), song song với `qa-validate.js` (kiểm tra cú pháp), Agent kích hoạt linter nghiệp vụ:
     ```javascript
     import { lintDomainGherkin } from './scripts/lib/n8n-client.js';

     const lintResult = await lintDomainGherkin({
       issueKey,
       gherkinContent: fs.readFileSync(`workspace/issues/${issueKey}/test/${issueKey}.feature`, 'utf8')
     });
     // Tự động bắt lỗi: Đặt MTL cho mã CR/RES, lệnh MP trên UPCoM, sửa/hủy trong ATO/ATC...
     ```

- **Fast-Path Dữ liệu Chứng khoán:**
  Trong bước chuẩn bị fixture của `qa-auto-design`:
  ```javascript
  import { getSecuritiesFixture } from './scripts/lib/n8n-client.js';

  const fixtures = await getSecuritiesFixture();
  // fixtures.segments.derivatives -> 41I1GA0000 (tự rollover khi đáo hạn)
  // fixtures.segments.hose -> SHB (bước giá 50đ, lô 100)
  // fixtures.segments.upcom -> OIL (biên độ 15%, bước giá 100đ)
  // fixtures.segments.hnx -> SHS (biên độ 10%, bước giá 100đ)
  // fixtures.auth -> Metadata trạng thái cấu hình (hasApiKey/hasApiSecret — không trả raw secret!)
  ```
- **Fast-Path Khám phá Locator Web UI (`discoverWebUILocators`):**
  Trong bước thiết kế Page Object cho Web UI (`qa-auto-design`):
  ```javascript
  import { discoverWebUILocators } from './scripts/lib/n8n-client.js';

  const res = await discoverWebUILocators(issueKey, targetPage);
  // Workflow tự động probe ISSUE_KEY_URL (fallback WEB_BASE_URL),
  // mở trình duyệt, đăng nhập thật, dump DOM và lưu locators.json vào:
  // workspace/issues/{issueKey}/test/fixtures/locators.json
  ```
- **⚠️ Ranh giới quan trọng:**
  - Lệnh `batchSquashPush` qua n8n **CHỈ** được thiết kế để tạo nhanh hàng loạt Test Case thô (Dumb Batch Creation) từ checklist, giúp tiết kiệm thời gian (đẩy 20 test cases chỉ mất 3-4 giây). Tuy nhiên, nó **KHÔNG** chứa logic dọn dẹp rác hay liên kết Campaign.
  - Kỹ năng `/qa-squash-push` (đẩy file kịch bản Gherkin hoàn chỉnh lên hệ thống) **sử dụng Shell Script chuyên dụng (`squash-push.sh`)**, tuyệt đối KHÔNG dùng n8n Fast-Path.
  - **Lý do:** Script Shell thực thi thông qua session cookie XSRF nội bộ của hệ thống Squash TM để dọn dẹp execution cũ, dò tìm Sprint mới nhất, và gán Campaign Workspace một cách an toàn nhất, đảm bảo tính toàn vẹn dữ liệu.

### 3.3. Phân Hệ Code Reviewer (`cr-review-code-and-quality`)
- **Fast-Path Lọc sạch Git Diff:**
  Trước khi đưa diff vào ngữ cảnh review:
  ```javascript
  import { cleanDiffForReview } from './scripts/lib/n8n-client.js';

  const cleanDiff = await cleanDiffForReview(rawDiffText);
  // Loại bỏ 100% lockfiles, assets, build artifacts; phân chia theo tầng Domain, API, Database, Tests.
  ```

### 3.4. Phân Hệ Security Auditor (`security-code-audit`)
- **Fast-Path Quét Lỗ Hổng & Secret:**
  ```javascript
  import { runSecurityDigest } from './scripts/lib/n8n-client.js';

  const digest = await runSecurityDigest(projectPath);
  // Trích xuất CVEs High/Critical và cảnh báo rò rỉ secret nhạy cảm.
  ```

### 3.5. Phân Hệ Scrum Master & Báo Cáo
Hệ thống vận hành theo cơ chế **Fast-Path cục bộ kết hợp Lịch Cron tự động**:
- **Báo cáo Standup (`/webhook/sm-standup` & Cron 08:50 AM Mon–Fri):**
  - Tự động lấy Active Sprint của **Board 61 (`G.3.1 - Partners & Open API`, Project `G3PTP`)**.
  - Phân tích tiến độ Story Points (`customfield_10022`), bảng cân bằng tải công việc và danh sách ticket bị treo **> 4 ngày** (`stuckDaysThreshold = 4`).
  - Trả về `reportText` (Markdown chuẩn để Agent lưu vào `workspace/sprints/{sprintId}/trace/daily-standup-report.md`) đồng thời tạo sẵn `slackPayload` (kết hợp bảng Monospace + Native Slack Block Kit `table` với link Jira có thể click và tự động xuống dòng `is_wrapped: true`) để bắn trực tiếp vào kênh Slack `SLACK_WEBHOOK_URL` lúc 08:50 sáng thứ Hai – thứ Sáu.
  - **Cơ chế Standup Catch-up (Chống sót khi Sleep):** Khi máy Mac gập màn hình qua mốc 08:50 AM, cơ chế Watchdog của LaunchAgent (`scripts/setup/n8n-autostart.js --ensure`) sẽ tự phát hiện trong khung giờ 08:51–11:59 các ngày trong tuần và kích hoạt chạy bù báo cáo lên Slack, đồng thời ghi nhận mốc ngày vào `.n8n-data/standup-last-sent.txt` để chống gửi trùng lặp.
- **Jira Ready to Test Handler:** Lắng nghe/xử lý Webhook Jira lọc task Board G.3.1 trong Active Sprint chuyển sang Ready to test, quét workspace local báo `✅/❌ Gherkin file` và `✅/❌ Autoscript test`, trả card `### 🎯 READY TO TEST` kèm gợi ý lệnh cho caller.
- **Jira My Tasks Notifier & Action Links (WF-12):**
  - **Lịch Poller:** 09:00 – 17:00 (Thứ Hai – Thứ Sáu, mỗi 5 phút).
  - **Phát hiện Delta:** Lọc theo `assignee = currentUser()` (hoặc `JIRA_MY_ACCOUNT_ID`), so sánh state cache tại `.cache/my-tasks-state.json` để nhận diện: task mới, chuyển trạng thái, cập nhật description, bình luận mới, hoặc được re-assign.
  - **Slack Card & Action Links:** Gửi card qua `SLACK_WEBHOOK_URL` kèm các hyperlink kích hoạt nhanh (`/ba-spec`, `/ba-refine`, `/qa-test-design`, `/qa-auto-design`, `/qa-run-test`, `/qa-full-pipeline`).
  - **Auto-Close & Báo Lỗi Ngược Về Slack:** Khi click vào action link, n8n webhook (`/webhook/agent-trigger-skill`) trả về mã HTML tự động đóng tab ngay lập tức (`window.close()`), không làm gián đoạn người dùng. Hệ thống tiến hành thực thi skill, nếu phát sinh lỗi thì lập tức bắn card cảnh báo đỏ (`🚨 [Lỗi Thực Thi Skill]`) kèm nguyên văn lỗi về kênh Slack tương ứng.
- **Lỗi workflow:** `Global Error Handler` ghi mỗi lỗi thành 1 dòng JSON vào `workspace/.n8n-errors.log` (đã `.gitignore` nhờ `/workspace/`). Node ghi log không nuốt lỗi: nếu không ghi được file, execution báo thất bại.

---

## 4. Host Runner Bridge (`127.0.0.1:5680`) & Chứng Chỉ CA Doanh Nghiệp

Do container `agent-skills-n8n` và OS Sandbox của AI Agent không có sẵn Chromium/Playwright hoặc quyền truy cập repo Host ngoài `/workspace`, hệ thống triển khai **Host Runner Bridge** (`scripts/lib/host-bridge.js`) chạy cục bộ trên máy macOS Host:

- **Xác thực & Bảo mật:** Bắt buộc header `x-bridge-token` (token 32-byte lưu `mode 0600` tại `.n8n-data/host-bridge-token`), kiểm tra `Host` header chống DNS rebinding (`HOST_BRIDGE_ALLOWED_HOSTS`), dùng `execFile` (không mở shell) và khóa đường dẫn ghi trong `workspace/`. Chi tiết tại [`security-assurance-case.md`](security-assurance-case.md).
- **Các Endpoint Chuẩn (11 endpoints):**
  - `GET /health` — Kiểm tra trạng thái sống của Host Bridge (`?verbose=1` kèm token trả chi tiết).
  - `POST /run-pytest` — Chạy Pytest/Playwright trên Host (sync/async) và trả log 100%.
  - `GET /run-status` — Truy vấn trạng thái job async theo `runId` hoặc `issueKey`.
  - `POST /run-cancel` — Hủy job async đang chạy (leo thang `SIGINT → SIGTERM → SIGKILL` + giải phóng lock).
  - `POST /squash-push` — Ủy quyền thực thi `squash-push.sh`.
  - `POST /discover-web-locators` — Mở Playwright `HEADLESS=true` trên Host để login và dump DOM/locators mà không cần quyền Full Access.
  - `POST /agent-browser` — Ủy quyền chạy `agent-browser` CLI theo allowlist action.
  - `POST /web-vitals` — Đo Core Web Vitals trên máy Host.
  - `POST /render-html` — Render file HTML mockup/sơ đồ sang ảnh PNG Retina 2x trên Host.
  - `POST /capture-asis-dom` — Chụp DOM + ảnh màn hình AS-IS cho `ba-design-mockup`.
  - `POST /repo-sync` — Chạy `scripts/sync/repo-sync.js` (mặc định remote-mirror toàn bộ nhánh local, chặn `force: true`) cho cron hàng ngày và webhook đồng bộ.
- **Chứng chỉ CA Doanh Nghiệp (`NODE_EXTRA_CA_CERTS`):** `npm run n8n:setup` trích xuất Root CA từ macOS Keychain vào `.n8n-data/corporate-ca.pem` (mount vào `/home/node/.n8n/corporate-ca.pem` trong `docker-compose.yml`). Helper `scripts/lib/n8n-node-env.cjs` tự động truyền `NODE_EXTRA_CA_CERTS` sang các tiến trình Node con của n8n task-runner (ví dụ upload attachment & giải Media UUID lên Jira ADF).

---

## 5. Quản Lý & Vận Hành Container Chi Phí 0 Đồng (Colima + Docker Compose)

Dự án đóng gói sẵn môi trường n8n trong [`docker-compose.yml`](../../docker-compose.yml) (`agent-skills-n8n`), giúp cô lập hoàn toàn dependencies (không làm phình `node_modules`) và không cần quyền `sudo`/root khi cài đặt trên máy mới:

1. **Tự động khởi động & giám sát ngầm qua macOS LaunchAgent (Khuyên dùng):**
   ```bash
   npm run autostart:on       # Bật tự khởi động Colima + n8n + Host Bridge khi login + Watchdog 5 phút/lần
   npm run autostart:status   # Kiểm tra trạng thái LaunchAgent, Colima, Container & Host Bridge
   ```
2. **Khởi động máy ảo Colima thủ công (nếu không dùng autostart):**
   ```bash
   npm run colima:start
   ```
3. **Khởi động Host Runner Bridge + container n8n & tự động nạp + kích hoạt (`active = 1`) toàn bộ 17 workflows:**
   ```bash
   npm run n8n:up
   npm run bridge:status      # Hoặc quản lý riêng: npm run bridge:start / npm run bridge:stop
   ```
   *(Dữ liệu SQLite của n8n được lưu bền vững tại `./.n8n-data/database.sqlite` và thư mục dự án được mount vào `/workspace` bên trong container).*
4. **Xem log hoạt động hoặc dừng container:**
   ```bash
   npm run n8n:logs
   npm run n8n:down
   ```
5. **Đồng bộ 33 code nodes từ `scripts/n8n-nodes/` vào `n8n-workflows/` sau khi chỉnh sửa logic node:**
   ```bash
   npm run n8n:sync-nodes && npm run n8n:up
   ```

---

## 6. Quy Tắc Bất Biến Về An Toàn GitLab (GitLab Read-Only Boundary)

> ⚠️ **QUY TẮC BẢO MẬT TUYỆT ĐỐI (NON-NEGOTIABLE):**
> Các quy trình n8n **TUYỆT ĐỐI KHÔNG** được thực hiện bất kỳ hành động ghi nào (`POST`, `PUT`, `DELETE`, `PATCH`) lên GitLab, ngoại trừ chính repository `agent-skills` (khi được user phê duyệt).

1. **Nghiêm cấm ghi dữ liệu lên các dự án/microservices trên GitLab:**
   - ❌ **KHÔNG** comment vào Merge Request, Commit hay Issue trên GitLab.
   - ❌ **KHÔNG** push commit, tạo branch, approve hoặc merge bất kỳ branch nào trên GitLab.
   - ❌ **KHÔNG** trigger pipeline ghi hoặc thay đổi trạng thái CI/CD của các repo dự án.
2. **Quyền hạn cho phép duy nhất với GitLab:**
   - ✅ **CHỈ ĐỌC (Read-Only):** Lắng nghe Webhook sự kiện (push, MR) để kích hoạt git fetch/pull nội bộ phục vụ việc đọc code.
   - ✅ **Chỉ đọc qua GET API:** Đọc diff, commit log, file content.
3. **Ngoại lệ duy nhất (`agent-skills`):**
   - Chỉ duy nhất repository mã nguồn của chính dự án này (`agent-skills`) được phép commit/push theo đúng quy trình **Git Workflow Branch-based** (Section 5.1 AGENTS.md) SAU KHI người dùng trực tiếp review và chấp thuận. Không bao giờ tự ý push/merge ngầm qua n8n.

---

## 7. AI Model trên n8n

Hiện không workflow nào gọi AI Model (luồng phân loại intent của router đã được gỡ cùng với tích hợp Mattermost). `GEMINI_API_KEY` và `GEMINI_FLASH_MODEL` trong `.env.example` chỉ còn là tùy chọn cho các tác vụ tóm tắt khi cần.

> 📖 **Hướng dẫn cài đặt:** `docs/guides/installation-guide.md`
