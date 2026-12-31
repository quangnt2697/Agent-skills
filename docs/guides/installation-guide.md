# Hướng Dẫn Cài Đặt Từ A–Z Cho Người Mới (Installation Guide)

Tài liệu này hướng dẫn từng bước cầm tay chỉ việc để bất kỳ ai — **kể cả người mới chưa từng cài đặt môi trường hay dùng Docker trước đây** — cũng có thể tự thiết lập thành công `agent-skills` trên máy tính mới trong chưa đầy 10 phút.

### Chọn mức độ cài đặt phù hợp với bạn:

| Mức độ | Dành cho ai? | Các giai đoạn cần làm | Thời gian |
|---|---|---|---|
| **1. Tối thiểu** | Chỉ muốn dùng các lệnh AI (`/ba-spec`, `/qa-test-design`, `/cr-review`...) trong khung chat | **Giai đoạn 0** (bỏ qua bước Docker) → **Giai đoạn 1** → **Giai đoạn 2** | ~5 phút |
| **2. Đầy đủ (Khuyên dùng)** | Muốn có thêm hệ thống tự động hóa **n8n Fast-Path** (tự động kéo Jira/Confluence siêu tốc, bắn báo cáo Daily Standup sang Slack lúc 08:50 sáng, lấy dữ liệu chứng khoán Metabase/Squash TM) | **Giai đoạn 0** → **Giai đoạn 1** → **Giai đoạn 2** → **Giai đoạn 3** | ~8 phút |

---

## Giai đoạn 0: Chuẩn Bị Công Cụ Nền Tảng Trên Máy Mới (Chỉ làm 1 lần)

Mở ứng dụng **Terminal** trên máy Mac của bạn (nhấn `Command + Space`, gõ `Terminal` rồi nhấn `Enter`) và kiểm tra/cài đặt lần lượt 4 công cụ sau:

### Bước 0.1: Cài đặt Homebrew (Trình quản lý gói của macOS)
Kiểm tra xem máy đã có Homebrew chưa bằng cách gõ:
```bash
brew --version
```
- Nếu hiện ra số phiên bản (ví dụ `Homebrew 4.x.x`) → **Đã có, chuyển sang Bước 0.2.**
- Nếu báo `command not found: brew`, hãy copy và dán lệnh sau vào Terminal để cài đặt:
  ```bash
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  ```

### Bước 0.2: Cài đặt Git & Node.js (Phiên bản >= 22.5)
Kiểm tra xem máy đã có Git và Node.js chưa:
```bash
git --version && node -v
```
- Nếu `node -v` hiện từ `v22.5.0` trở lên (yêu cầu cho `node:sqlite`) → **Đã đạt yêu cầu, chuyển sang Bước 0.3.**
- Nếu chưa có hoặc phiên bản thấp hơn 22.5, chạy lệnh sau để cài đặt:
  ```bash
  brew install git node
  ```

### Bước 0.3: Cài đặt bộ 3 `Colima` + `Docker CLI` + `Docker Compose` (Dành cho mức Đầy đủ)
Dự án sử dụng **n8n** để chạy các luồng tự động hóa (Jira, Confluence, Slack, Metabase). Thay vì phải cài đặt trực tiếp vào máy (dễ lỗi quyền `sudo`/Admin trên máy công ty và làm nặng thư mục dự án) hoặc cài ứng dụng Docker Desktop nặng nề, chúng ta dùng bộ 3 gọn nhẹ **Colima + Docker CLI + Docker Compose**:
- **Colima (`colima`):** Tạo một máy ảo Linux siêu nhẹ chạy ngầm trên Mac (chỉ tốn 2GB RAM, miễn phí 100%, không cần giao diện nặng nề).
- **Docker CLI (`docker`):** Công cụ dòng lệnh để bật/tắt container.
- **Docker Compose (`docker-compose`):** Tự động đọc file [`docker-compose.yml`](../../docker-compose.yml) có sẵn trong dự án để tải và cấu hình n8n chuẩn xác 100%.

Chạy đúng **1 lệnh duy nhất** dưới đây để cài đặt cả 3 công cụ (không cần mật khẩu Admin/`sudo`):
```bash
brew install colima docker docker-compose
```
Kiểm tra sau khi cài xong:
```bash
colima version && docker --version && docker-compose --version
```
*(Nếu cả 3 đều in ra số phiên bản là bạn đã hoàn tất Giai đoạn 0!).*

---

## Giai đoạn 1: Tải Dự Án, Cấu Hình `.env` & Khởi Chạy Hệ Thống

Bạn có thể chọn **Tùy chọn A (Tự động 1 lệnh)** hoặc **Tùy chọn B (Tự chạy từng bước để hiểu rõ bản chất)**.

### Tùy chọn A: Cài Đặt Tự Động Bằng 1 Lệnh (Khuyên dùng cho macOS)
Copy và chạy 3 dòng lệnh sau trong Terminal:
```bash
git clone https://github.com/quangnt2697/Agent-skills.git
cd Agent-skills
npm run setup:mac
```
**Lệnh `npm run setup:mac` sẽ tự động làm thay bạn toàn bộ các việc sau:**
1. Kiểm tra và tự cài `Homebrew`, `Node.js`, `colima`, `docker`, `docker-compose` và **`agent-browser` CLI** (ưu tiên Homebrew, fallback `npm install -g`) nếu bước 0 bạn chưa cài.
2. Tạo sẵn các file cấu hình cá nhân (`.env`, `config/projects.json`, `config/sm-config.yaml`) từ file mẫu.
3. Cài đặt thư viện của dự án (`npm install`).
4. Bật máy ảo `Colima`, tự động nạp chứng chỉ bảo mật mạng công ty từ macOS Keychain vào Colima VM và `.n8n-data/corporate-ca.pem` (`NODE_EXTRA_CA_CERTS`) để tránh lỗi TLS `x509`.
5. Khởi chạy **Host Runner Bridge** (`127.0.0.1:5680`), container `agent-skills-n8n` và **tự động nạp + bật (`Active = ON`) toàn bộ 17 workflows**, kèm cấu hình LaunchAgent tự khởi động trên macOS.
6. Tự động cài đặt toàn bộ 32 kỹ năng vào cả 3 nền tảng AI trên máy: **Google Antigravity / Gemini CLI** (`npm run setup:agy`), **Claude Code** (`npm run setup:claude`) và **OpenAI Codex** (`npm run setup:codex`).

👉 *Sau khi chạy xong Tùy chọn A, bạn chỉ cần xem tiếp **Mục 1.3 (Điền thông tin vào file `.env`)** bên dưới.*

---

### Tùy chọn B: Cài Đặt Từng Bước Tường Minh (Step-by-Step)
Nếu bạn muốn tự tay thực hiện từng bước hoặc đang dùng Windows/Linux:

**Bước 1.1 — Tải dự án và cài đặt thư viện:**
```bash
git clone https://github.com/quangnt2697/Agent-skills.git
cd Agent-skills
npm install
```

**Bước 1.2 — Tạo 3 file cấu hình cá nhân từ file mẫu:**
```bash
cp .env.example .env
cp config/projects.json.example config/projects.json
cp config/sm-config.example.yaml config/sm-config.yaml
```

**Bước 1.3 — Mở và điền thông tin vào file `.env`:**
Mở file `.env` bằng trình soạn thảo bất kỳ (VS Code, Antigravity, hoặc gõ `open -e .env` trên Mac). Các file `.env`, `config/projects.json`, `config/sm-config.yaml` và thư mục `.n8n-data/` đã được khóa trong `.gitignore` nên thông tin bí mật của bạn **không bao giờ bị đẩy nhầm lên Git**.

Dưới đây là cách lấy từng thông tin cơ bản để điền vào `.env`:

| Biến trong `.env` | Bắt buộc? | Cách lấy giá trị (Dành cho người mới) |
|---|---|---|
| `AGENT_WORKSPACE_DIR` | **Bắt buộc** | Đường dẫn tới thư mục dự án này trên máy bạn. Gõ lệnh `pwd` trong Terminal rồi copy kết quả dán vào (ví dụ: `/Users/ten.ban/Projects/agent-skills`). |
| `ATLASSIAN_BASE_URL` | Khi dùng Jira / Confluence | Điền URL Atlassian Cloud của tổ chức (ví dụ: `https://example.atlassian.net`). |
| `ATLASSIAN_EMAIL` | Khi dùng Jira / Confluence | Email công ty của bạn dùng để đăng nhập Jira (ví dụ: `user@example.com`). |
| `ATLASSIAN_API_TOKEN` | Khi dùng Jira / Confluence | 1. Truy cập [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens)<br/>2. Bấm **Create API token** → đặt tên bất kỳ → bấm **Copy** và dán vào đây. |
| `SLACK_WEBHOOK_URL` | Khi dùng Báo cáo Slack | URL Incoming Webhook của kênh Slack nhận báo cáo Daily Standup / thông báo task Jira (ví dụ: `https://hooks.slack.com/services/...`). |
| `PROJECT_SCAN_DIRS` | Tuỳ chọn | Đường dẫn thư mục chứa các repo code khác trên máy bạn để Agent tự động đồng bộ mỗi sáng (phân tách bằng dấu phẩy). |
| `SQUASH_*`, `METABASE_*`, `GITLAB_*` | Tuỳ chọn | Chỉ cần điền nếu vai trò của bạn có dùng đến Squash TM (QA) hoặc Metabase TimescaleDB. |

**Bước 1.4 — Khởi động Colima & Container n8n (Nạp tự động 17 Workflows):**
Sau khi lưu file `.env`, chạy lệnh sau:
```bash
npm run n8n:setup
```
*(Lệnh này sẽ tự động bật máy ảo Colima, nạp chứng chỉ mạng công ty, tải container `agent-skills-n8n` và kích hoạt sẵn 17 workflows).*

> 💡 **Lưu ý:** Ở những lần sau, hoặc mỗi khi bạn vừa sửa nội dung file `.env`, chỉ cần chạy lệnh ngắn gọn:
> ```bash
> npm run n8n:up
> ```

**Bước 1.5 — Kiểm tra xem cài đặt đã thành công 100% chưa:**
1. **Kiểm tra giao diện Web của n8n & Host Runner Bridge:** Mở trình duyệt truy cập `http://localhost:5678` (thấy **17 workflows** — gồm 16 Active, 1 Inactive) và chạy `npm run bridge:status` (xác nhận Host Runner Bridge đang chạy trên cổng `5680`).
2. **Chạy bộ kiểm định tự động của dự án:**
   ```bash
   npm test
   ```
   Nếu màn hình hiện `PASSED` cho toàn bộ 11 cổng kiểm định, unit tests và skill evals là môi trường của bạn đã hoàn hảo!

---

## Giai đoạn 2: Cài Đặt Kỹ Năng Vào AI Agent Bạn Đang Dùng (`setup:agy` · `setup:claude` · `setup:codex` · `chatgpt:export`)

Mỗi công cụ AI Agent có một lệnh cài đặt và gỡ bỏ riêng biệt để bạn biết chính xác mình đang thao tác trên nền tảng nào:

| Nền tảng AI Agent | Lệnh cài đặt | Lệnh gỡ bỏ | Thư mục đích trên máy |
|---|---|---|---|
| **Google Antigravity IDE / Gemini CLI** | `npm run setup:agy` | `npm run unlink:agy` | `~/.gemini/config/` |
| **Claude Code (CLI / IDE)** | `npm run setup:claude` | `npm run unlink:claude` | `~/.claude/skills/agent-skills` & `~/.claude/settings.json` |
| **OpenAI Codex (CLI / Desktop / IDE)** | `npm run setup:codex` | `npm run unlink:codex` | `~/.codex/skills/*` & `~/.codex/config.toml` |
| **ChatGPT (Projects / Custom GPTs)** | `npm run chatgpt:export` | *(Xoá `dist/chatgpt/`)* | `dist/chatgpt/` (7 file đóng gói sẵn) |

### 2.1. Google Antigravity IDE / Gemini CLI
```bash
npm run setup:agy
```
- Sao chép 6 bộ plugins (`ba-po`, `qa`, `code-reviewer`, `scrum-master`, `fintech-data`, `core`), `references/`, `scripts/{lib,sync}/`, `AGENTS.md` và `.agents/rules/` vào `~/.gemini/config/` (chế độ sao chép giúp Antigravity IDE đọc file ở mọi dự án mà không bị chặn ranh giới workspace).
- Dành cho người phát triển skill trên Gemini CLI muốn sửa trong repo có hiệu lực ngay: `npm run setup:agy -- --symlink`.
- Gỡ bỏ: `npm run unlink:agy`.
- > **Lưu ý:** Sau khi `git pull` bản mới về repo, hãy chạy lại `npm run setup:agy` để cập nhật bản sao trong `~/.gemini/config/`.

#### Antigravity Marketplace Plugins khuyên dùng (tùy chọn bổ trợ)
Nếu dùng **Google Antigravity IDE**, có thể cài thêm tối đa 3 plugin sau từ Marketplace để tối ưu các task UI/Figma/search mà vẫn giữ tốc độ của `n8n` local:
1. **Chrome DevTools** (`chrome-devtools-plugin`) — đo Core Web Vitals (`webperf-core-vitals`), debug a11y, cookie 401/403 và memory leak trực tiếp. *(Chạy batch Pytest/Playwright vẫn đi qua Host Runner Bridge).*
2. **Figma** (`figma`) — đọc trực tiếp design tokens, component tree và Code Connect khi ticket có link Figma (`ba-spec`, `ba-refine`, `ba-design-mockup`).
3. **Atlassian Teamwork Graph CLI** (`atlassian-twg-cli`) — chỉ dùng khi cần Rovo cross-source search hoặc truy vết PR/Bitbucket; các thao tác Jira/Confluence tiêu chuẩn vẫn ưu tiên `n8n-client.js`.
- **Không cần cài plugin `n8n`:** Toàn bộ webhook của dự án chạy qua container `agent-skills-n8n` (`http://localhost:5678`) và `scripts/lib/n8n-client.js`; tránh cài thêm MCP plugin dư thừa gây phình context.

### 2.2. Claude Code (toàn máy, tự cập nhật qua symlink)
```bash
npm run setup:claude
```
Lệnh này (idempotent, `setup:mac` đã chạy sẵn) làm 2 việc:
1. Tạo symlink `~/.claude/skills/agent-skills` → thư mục repo. Claude Code nạp nó như plugin `agent-skills@skills-dir` ở **mọi project**, gồm 32 skills, 30 slash commands và 6 subagents (`agent-skills:ba-po`, `agent-skills:qa`, `agent-skills:code-reviewer`…).
2. Ghi `env.AGENT_SKILLS_HOME` vào `~/.claude/settings.json` để skill gọi được script của repo (`node ${AGENT_SKILLS_HOME}/scripts/...`) từ bất kỳ thư mục làm việc nào. Bản sao lưu: `settings.json.agent-skills.bak`.

Tùy chọn `npm run setup:claude -- --with-rules`: tạo thêm symlink `~/.claude/rules/agent-skills` → `.agents/rules` để 8 rule always-on có hiệu lực ở mọi project; nếu đã có thư mục rules thật của user thì script dừng, không ghi đè.

Vì là symlink nên **sửa nội dung skill hoặc `git pull` trong repo là có hiệu lực ngay** ở mọi project (phiên mới). Thêm/xoá skill thì gõ `/reload-plugins` trong phiên đang mở. Gỡ bỏ: `npm run unlink:claude`.

### 2.3. OpenAI Codex CLI / App (toàn máy, tự cập nhật qua symlink)
```bash
npm run setup:codex
```
1. Tạo 32 symlink trực tiếp từ `plugins/*/skills/*` vào `~/.codex/skills/` (giữ nguyên độ sâu 4 cấp thực tế để mọi liên kết `../../../../references/...` hoạt động chính xác).
2. Symlink `AGENTS.md` sang `~/.codex/AGENTS.md` và ghi `AGENT_SKILLS_HOME`, tự động bật `[sandbox_workspace_write] network_access = true` (cho phép gọi n8n `localhost:5678` & Host Runner Bridge `127.0.0.1:5680` mà không cần Full Access) + 6 Agent Roles (`ba_po`, `qa`, `code_reviewer`, `security_auditor`, `webperf_auditor`, `scrum_master` — Tier 1 ép `sandbox_mode = "read-only"`) vào `~/.codex/config.toml`.
3. Tự động cài đặt/merge 4 Lifecycle Hooks bảo vệ (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`) vào `~/.codex/hooks.json` kèm đường dẫn tuyệt đối (dùng `npm run setup:codex -- --no-hooks` nếu chỉ muốn cài skills + `AGENTS.md`).
4. Gõ `$skill-name` (ví dụ `$ba-spec`, `$qa-test-design`) trong Codex để kích hoạt. Gỡ bỏ: `npm run unlink:codex`. Xem chi tiết cấu hình nâng cao & ChatGPT tại [codex-and-chatgpt-guide.md](codex-and-chatgpt-guide.md).

### 2.4. Kích hoạt Git Protection Hooks (Bắt buộc khi đóng góp vào repo này)
```bash
npm run setup:hooks
```
Lệnh này cài đặt pre-commit hook chặn commit trực tiếp vào nhánh `main`/`master` (tuân thủ Rule 5.1). Kỹ sư bắt buộc làm việc trên nhánh tính năng (`git checkout -b feature/<tên-nhánh>`).

### 2.5. Các lệnh mẫu trong khung chat của Agent

| Lệnh (Antigravity / Claude) | Lệnh (OpenAI Codex) | Chức năng | Skill tương ứng |
|---|---|---|---|
| `/ba-spec {issueKey}` | `$ba-spec {issueKey}` | Import & phân tích Jira/Confluence → Business-Spec | `ba-spec` |
| `/qa-test-design {issueKey}` | `$qa-test-design {issueKey}` | Thiết kế Checklist BVA/EP và kịch bản BDD Gherkin | `qa-test-design` |
| `/qa-auto-design {issueKey}` | `$qa-auto-design {issueKey}` | Sinh mã test automation Playwright/Pytest chuẩn POM | `qa-auto-design` |
| `/qa-run-test {issueKey}` | `$qa-run-test {issueKey}` | Chạy test automation và ghi log 100% request/response | `qa-run-test` |
| `/cr-review` | `$cr-review-code-and-quality` | Review code đa chiều (kiến trúc, logic, hiệu năng, an ninh) | `cr-review-code-and-quality` |
| `/security-audit` | `$security-code-audit` | Quét lỗ hổng bảo mật mã nguồn theo chuẩn OWASP Top 10 | `security-code-audit` |

Nếu Antigravity không nhận ra lệnh: kiểm tra `ls ~/.gemini/config/plugins` có đủ 6 plugin và khởi động lại IDE.

---

## Giai đoạn 3: Thói Quen Sử Dụng Hàng Ngày & Tự Khởi Động Cùng Máy Mac

### 3.1. Bật tự động chạy ngầm mỗi khi mở máy Mac (Khuyên dùng)
Container `agent-skills-n8n` đã được cấu hình tự khôi phục (`restart: unless-stopped`) trong [`docker-compose.yml`](../../docker-compose.yml). Để Colima và n8n tự bật ngầm khi bạn đăng nhập vào macOS (không cần quyền `sudo`), hệ thống sử dụng **macOS User LaunchAgent**:
```bash
npm run autostart:on
```
Từ giờ trở đi, mỗi khi bạn khởi động lại máy Mac hoặc đăng nhập, LaunchAgent sẽ:
1. Tự động bật máy ảo Colima (2GB RAM) và container `agent-skills-n8n` trong nền.
2. Đóng vai trò **Watchdog** (kiểm tra mỗi 5 phút) để đảm bảo n8n luôn sống.
3. Tự động kích hoạt cơ chế **Catch-up Standup**: nếu MacBook gập màn hình (Sleep) qua mốc 08:50 sáng, ngay khi mở máy lại vào buổi sáng các ngày trong tuần (Thứ 2 - Thứ 6), hệ thống sẽ tự phát hiện và chạy bù báo cáo Daily Standup lên Slack!

*Các lệnh quản lý LaunchAgent:*
- Kiểm tra trạng thái: `npm run autostart:status`
- Tắt tự khởi động: `npm run autostart:off`

### 3.2. Bảng Tóm Tắt: Hàng Ngày Khi Nào Cần Gõ Lệnh Gì?

| Tình huống thực tế của bạn | Lệnh cần gõ trong Terminal |
|---|---|
| **Kiểm tra xem n8n, Host Bridge và autostart có đang chạy không** | `npm run autostart:status` hoặc `npm run bridge:status` |
| **Sáng bật máy lên làm việc** *(nếu đã bật `npm run autostart:on`)* | *Không cần gõ gì, máy tự chạy ngầm và tự bù standup nếu mở trễ!* |
| **Sáng bật máy lên làm việc** *(nếu chưa bật autostart)* | `npm run colima:start && npm run n8n:up` |
| **Vừa sửa thông tin trong file `.env`** *(ví dụ đổi token Jira/Slack)* | `npm run n8n:up` *(container sẽ tự nạp lại `.env` mới)* |
| **Vừa kéo code mới của dự án về (`git pull`)** | `npm run setup:agy && npm run n8n:up` *(Claude/Codex dùng symlink nên tự cập nhật)* |
| **Muốn xem n8n đang chạy gì / có báo lỗi gì không** | `npm run n8n:logs` *(nhấn `Ctrl + C` để thoát xem log)* |
| **Hết giờ làm, muốn tắt hẳn n8n và giải phóng 2GB RAM của máy ảo** | `npm run n8n:down && npm run colima:stop` |

---

## Giai đoạn 4: Hướng Dẫn Cài Đặt Từng Plugin Độc Lập Cho Dự Án Microservice (Standalone Plugin Installation)

Trong môi trường thực tế, các repo microservice (như trading gateway, market data, mobile web app, hoặc repo test độc lập) thường **chỉ cần 1-2 persona chuyên biệt** (ví dụ chỉ cần QA testing `agent-skills-qa` hoặc chỉ cần Code Review & An ninh `agent-skills-code-reviewer`) thay vì toàn bộ 6 plugins monorepo.

Bạn có thể xuất và nạp từng plugin độc lập theo 3 kịch bản dưới đây:

### Bước 1: Xuất Plugin Độc Lập Từ Monorepo
Repo đã tích hợp sẵn công cụ export tự động thu thập plugin kèm toàn bộ tài liệu nghiệp vụ dùng chung (`references/securities/`):

```bash
# Xuất plugin QA dạng thư mục độc lập
npm run plugin:export -- --plugin qa

# Hoặc đóng gói thành file nén .tar.gz để chuyển giao/CI-CD
npm run plugin:export -- --plugin qa --tar
```
Plugin độc lập sẽ được sinh tại:
- Thư mục: `dist/plugins/agent-skills-qa/`
- Tarball (nếu dùng `--tar`): `dist/plugins/agent-skills-qa-<version>.tar.gz`

> **Lưu ý Quan Trọng:** Thư mục xuất ra đã có sẵn file `README.md` riêng, file cấu hình `plugin.json`, các kỹ năng con `skills/`, persona `agents/` và toàn bộ các rule chứng khoán dùng chung đi kèm. Không phát sinh broken link khi mang sang máy hoặc repo khác.

---

### Bước 2: Nạp Plugin Vào Công Cụ AI Của Dự Án Microservice

#### Cách 1: Sử dụng trong Claude Code CLI

**Lựa chọn A — Dùng tạm thời qua cờ runtime:**
Khi khởi chạy Claude Code trong thư mục dự án microservice của bạn:
```bash
claude --plugin-dir /path/to/agent-skills/dist/plugins/agent-skills-qa
```

**Lựa chọn B — Cấu hình cố định cho microservice:**
Tạo hoặc sửa file `.claude/settings.json` tại thư mục gốc của repo microservice:
```json
{
  "pluginDirs": [
    "/absolute/path/to/dist/plugins/agent-skills-qa"
  ]
}
```
Khởi động `claude` tại thư mục dự án, gõ `/plugin list` để kiểm tra plugin đã nạp thành công.

---

#### Cách 2: Sử dụng trong Google Antigravity / Gemini CLI

**Lựa chọn A — Nạp cục bộ cho riêng repo microservice (Khuyến nghị):**
Tạo symlink thư mục plugin độc lập vào thư mục `.agents/plugins/` của repo microservice:
```bash
mkdir -p /path/to/my-microservice/.agents/plugins
ln -s /path/to/dist/plugins/agent-skills-qa /path/to/my-microservice/.agents/plugins/agent-skills-qa
```

**Lựa chọn B — Nạp Global vào cấu hình người dùng máy tính:**
Nếu muốn plugin luôn khả dụng ở mọi dự án mở bằng Antigravity:
```bash
ln -s /path/to/dist/plugins/agent-skills-qa ~/.gemini/config/plugins/agent-skills-qa
```
Khởi động lại Antigravity IDE, agent sẽ tự động nhận diện toàn bộ skills và subagents của plugin đó.

---

#### Cách 3: Symlink Trực Tiếp Từ Monorepo (Dành Cho Máy Cục Bộ Của Bạn)
Nếu bạn đã clone sẵn monorepo `agent-skills` trên máy và muốn bất kỳ thay đổi nào trong `plugins/qa/` tự động phản ánh vào microservice mà không cần chạy lệnh export:
```bash
mkdir -p /path/to/my-microservice/.agents/plugins
ln -s /path/to/agent-skills/plugins/qa /path/to/my-microservice/.agents/plugins/agent-skills-qa
```

---

## Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân | Cách khắc phục |
|---|---|---|
| `Cannot connect to the Docker daemon` | Máy ảo Colima chưa được bật | Chạy `npm run colima:start` trước khi chạy `npm run n8n:up` |
| `x509: certificate signed by unknown authority` khi pull image n8n hoặc gọi Jira/HTTPS | Mạng công ty dùng tường lửa/CA riêng (vd: DNSE Santa CA) | Chạy `npm run n8n:setup` (tự động trích xuất CA từ macOS Keychain nạp vào Colima VM và `.n8n-data/corporate-ca.pem` qua `NODE_EXTRA_CA_CERTS`) |
| `HOST_BRIDGE_UNAVAILABLE` khi chạy Playwright / `pytest` / `repo-sync` | Host Runner Bridge (`127.0.0.1:5680`) chưa bật | Chạy `npm run bridge:start` (hoặc `npm run n8n:up`); kiểm tra bằng `npm run bridge:status` |
| `agent-browser: command not found` | Chưa cài CLI `agent-browser` trên máy Host | Chạy `brew install agent-browser` (hoặc `npm install -g agent-browser`) |
| `EADDRINUSE :5678` | Cổng 5678 đang bị chiếm bởi tiến trình khác | Kiểm tra `lsof -i :5678`; dừng container bằng `npm run n8n:down` |
| Workflow n8n lỗi âm thầm | Lỗi chỉ ghi vào execution của n8n | Xem `workspace/.n8n-errors.log` (do Global Error Handler ghi) hoặc `npm run n8n:logs` |
| Sửa `.env` nhưng không có tác dụng | Container n8n chưa nạp lại cấu hình | Chạy `npm run n8n:up` (hoặc `docker-compose up -d`) để cập nhật container |
| Agent không thấy skills mới sau `git pull` | Chưa đồng bộ bản sao vào Antigravity | Antigravity / Gemini CLI: chạy `npm run setup:agy` rồi khởi động lại IDE. Claude Code: gõ `/reload-plugins`. Codex: mở phiên mới |
| Claude Code ở project khác không thấy skill | Chưa chạy setup Claude | Chạy `npm run setup:claude`, rồi mở phiên mới. Kiểm tra: `claude plugin list` phải có `agent-skills@skills-dir ✔ loaded` |
| Codex ở project khác không thấy skill | Chưa chạy setup Codex | Chạy `npm run setup:codex`, rồi mở phiên mới. Kiểm tra: `ls ~/.codex/skills` có đủ 32 symlinks |
| Skill báo `No such file` khi gọi script ở project khác | Thiếu `AGENT_SKILLS_HOME` | Chạy `npm run setup:claude` (cho Claude) hoặc `npm run setup:codex` (cho Codex) rồi mở phiên mới |

---

## Phụ Lục: Các Lệnh Quản Lý Tiện Ích

Tất cả các lệnh đều được tích hợp sẵn qua hệ thống `npm run`:

| Lệnh npm | Chức năng |
|---|---|
| `npm run setup:agy` / `npm run unlink:agy` | Cài đặt / gỡ bỏ 6 plugins & rules vào `~/.gemini/config/` cho **Google Antigravity IDE & Gemini CLI** |
| `npm run setup:claude` / `npm run unlink:claude` | Cài đặt / gỡ bỏ symlink `agent-skills` vào `~/.claude/` cho **Claude Code** |
| `npm run setup:codex` / `npm run unlink:codex` | Cài đặt / gỡ bỏ 32 skill symlinks, `AGENTS.md`, 6 Agent Roles & `hooks.json` vào `~/.codex/` cho **OpenAI Codex CLI & App** |
| `npm run chatgpt:export` | Đóng gói 7 file tri thức vào `dist/chatgpt/` cho **ChatGPT Projects & Custom GPTs** |
| `npm run autostart:on` | Cài đặt & kích hoạt LaunchAgent tự bật Colima + n8n khi login macOS |
| `npm run autostart:status` | Kiểm tra trạng thái LaunchAgent, Colima, n8n và Standup hôm nay |
| `npm run autostart:off` | Gỡ bỏ LaunchAgent và tắt chế độ tự khởi động |
| `npm run colima:start` | Khởi động máy ảo Colima (`--cpu 2 --memory 2 --disk 20`) |
| `npm run colima:status` | Kiểm tra trạng thái máy ảo Colima |
| `npm run colima:stop` | Dừng máy ảo Colima (giải phóng hoàn toàn RAM) |
| `npm run n8n:setup` | Thiết lập tự động Colima + CA doanh nghiệp + Host Runner Bridge + Container n8n + Nạp 17 workflows |
| `npm run n8n:up` | Khởi động Host Runner Bridge + container `agent-skills-n8n` & nạp + kích hoạt (`active = 1`) 17 workflows |
| `npm run bridge:start` / `:status` / `:stop` | Khởi động / kiểm tra / dừng **Host Runner Bridge** (`127.0.0.1:5680`) |
| `npm run n8n:logs` | Xem Logs thời gian thực của container `agent-skills-n8n` |
| `npm run n8n:down` | Dừng và gỡ container `agent-skills-n8n` (dữ liệu vẫn giữ nguyên trong `.n8n-data/`) |
| `npm run n8n:sync-nodes` | Đồng bộ 33 code nodes từ `scripts/n8n-nodes/` vào các file JSON trong `n8n-workflows/` |
| `npm run n8n:export` | Xuất workflows từ container n8n ra lại thư mục `n8n-workflows/` theo phân loại |
| `npm run plugin:export -- --plugin <id>` | Xuất plugin độc lập cho các microservice bên ngoài |

---

## Kiến Trúc và Các Bước Tiếp Theo
Sau khi thiết lập xong, bạn có thể tìm hiểu thêm về kiến trúc sâu hơn của dự án:
- Tham khảo cách tổ chức nội bộ của một skill: [Cấu phẫu Skill (Skill Anatomy)](skill-anatomy.md)
- Hiểu về chiến lược kết nối n8n & Host Runner Bridge: [Kiến trúc n8n Integration](../architecture/n8n-integration-strategy.md)
- Mô hình bảo mật & ranh giới tin cậy runtime cục bộ: [Security Assurance Case](../architecture/security-assurance-case.md)
- Nguyên tắc thiết kế kiểm thử: [Test Ownership](../architecture/test-ownership.md)
