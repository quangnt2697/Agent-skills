# Security Assurance Case — `agent-skills` Local Runtime & Host Bridge

Tài liệu phân tích mô hình mối đe dọa (Threat Model) và ranh giới tin cậy (Trust Boundaries) cho các thành phần thực thi cục bộ của `agent-skills` (lấy cảm hứng từ `ASSURANCE_CASE.md` của Alibaba Open Code Review).

---

## 1. Phạm Vi Hệ Thống

1. **Host Runner Bridge (`scripts/lib/host-bridge.js`):** HTTP server cục bộ trên máy macOS Host (`0.0.0.0:5680` mặc định để tương thích Colima/Docker; bảo vệ bằng Host-header allowlist + source-IP CIDR allowlist `HOST_BRIDGE_ALLOWED_CIDRS` + `x-bridge-token`), cho phép `n8n` và CLI client ủy quyền chạy `pytest`, `squash-push.sh`, `discover-web-locators`, `agent-browser`, `web-vitals`, và `repo-sync`. Endpoint `/health` mặc định chỉ trả `{ok:true}`; thông tin chi tiết (`?verbose=1`) yêu cầu `x-bridge-token`.
2. **n8n Local Workflows (`n8n-workflows/`, `scripts/lib/n8n-client.js`):** Container Docker chạy cục bộ trên Colima để tích hợp Jira, Confluence, Metabase, Squash TM, Slack.
3. **Lifecycle Hooks & Memory Store (`.agents/hooks/`, `scripts/lib/memory-store.js`):** Hook `SessionStart`/`SessionEnd`/`PreToolUse`/`PostToolUse` và cơ sở dữ liệu SQLite FTS5 cục bộ tại `.checkpoints/memory.db`.

---

## 2. Các Tác Nhân & Mức Độ Tin Cậy

| Tác nhân | Mức tin cậy | Ghi chú |
|---|---|---|
| Kỹ sư / User cục bộ | Tin cậy (Trusted) | Toàn quyền cấu hình `.env`, chạy `npm run n8n:up`, duyệt git commit |
| Container `agent-skills-n8n` | Bán tin cậy (Semi-trusted) | Giao tiếp với Host Bridge qua `x-bridge-token` 32-byte và allowlist endpoint |
| Dữ liệu bên ngoài (Git diff, Web DOM, Jira/Confluence text) | Không tin cậy (Untrusted) | Có thể chứa prompt injection, ký tự shell đặc biệt hoặc đường dẫn path traversal |
| Trình duyệt / Trang web bất kỳ trên máy Host | Không tin cậy (Untrusted) | Có nguy cơ tấn công DNS rebinding vào cổng HTTP cục bộ `5680` |

---

## 3. Ranh Giới Tin Cậy (Trust Boundaries)

```mermaid
flowchart LR
    U["Web DOM / Git Diff / Jira\n(Untrusted)"] -->|TB1: Input Sanitize| A["AI Agent Sandbox\n(No Chromium / No Raw Secrets)"]
    A -->|TB2: Webhook / Token| N["n8n Container\n(Docker / Colima)"]
    N -->|TB3: x-bridge-token +\nHost Header Allowlist| H["Host Runner Bridge\n(127.0.0.1:5680)"]
    H -->|TB4: execFile + Path Containment| T["Host Tools\n(pytest, agent-browser,\nPlaywright, git)"]
    A -->|TB5: Redact Secrets| M["SQLite Memory Store\n(.checkpoints/memory.db)"]
```

---

## 4. Bảng Mối Đe Dọa & Biện Pháp Giảm Thiểu (T1–T6)

| ID | Mối đe dọa | Ranh giới | Biện pháp kỹ thuật đã triển khai |
|---|---|---|---|
| **T1** | Command Injection qua diff, URL, hoặc tham số `agent-browser` / `repo-sync` | TB1, TB4 | Toàn bộ lời gọi subprocess trong `host-bridge.js` dùng `execFile` / `spawn` (không mở shell), allowlist cứng action (`ALLOWED_AGENT_BROWSER_ACTIONS`), dùng `--` tách cờ khỏi đối số và chặn `force: true` trên `/repo-sync`. |
| **T2** | Truy cập trái phép Host Bridge từ tiến trình khác | TB3 | Xác thực bắt buộc header `x-bridge-token` bằng `crypto.timingSafeEqual` với token 32-byte lưu `mode 0600` tại `.n8n-data/host-bridge-token`. |
| **T3** | Tấn công DNS Rebinding từ trình duyệt vào `127.0.0.1:5680` | TB3 | `isAllowedHostHeader()` từ chối (`403 Forbidden`) mọi request có `Host` header nằm ngoài allowlist (`127.0.0.1`, `localhost`, `[::1]`, `host.docker.internal`, hoặc `HOST_BRIDGE_ALLOWED_HOSTS`). |
| **T4** | Path Traversal ghi đè tệp ngoài `workspace/` | TB4 | Kiểm tra `ISSUE_KEY_RE`, `SESSION_NAME_RE`, và `isPathInsideRoots()` khóa chặt đường dẫn ghi vào `workspace/` hoặc `.cache/browser-state/`. Hook `workspace-path-guard.sh` chặn ghi vào `reports/` ở gốc repo. |
| **T5** | Rò rỉ Secrets / PII (JWT, Cookie, API Key, OTP, CCCD) vào Memory DB, báo cáo QA hoặc Security Audit | TB5 | `scripts/lib/redact-secrets.js` tự động mask trước khi lưu vào `memory-store.js`, `qa-format-result.js` mask `errorDetail` trước khi ghi `report.md`/Slack, và `validate-security-audit.js` chặn findings chứa token thô. |
| **T6** | Rò rỉ tài liệu nội bộ Fintech sang dịch vụ Cloud bên ngoài | TB1 | Quy tắc bắt buộc: tài liệu Jira/Confluence/UAT nội bộ chỉ chạy qua `n8n` + `host-bridge.js` cục bộ; công cụ ngoài như `firecrawl-local` chỉ chạy local hoặc chỉ dùng cho tài liệu công khai bên ngoài (không gửi URL nội bộ lên Cloud API). |
