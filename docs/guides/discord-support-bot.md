# Discord Support Bot (DNSE Developers) — Cài Đặt, Vận Hành & Sự Cố

Tài liệu này hướng dẫn tạo Bot trên Discord Developer Portal, cấu hình quyền tối thiểu, lấy ID trên server **DNSE Developers**, chạy service hỗ trợ khách hàng, vận hành Knowledge Base (KB), Scheduler/Catch-up và xử lý sự cố.

> **Yêu cầu runtime:** Node.js **>= 22.5** (các script dùng `node:sqlite`). Docker Compose chạy image `node:24-alpine`; `package.json` vẫn khai báo `engines >= 20` nên khi chạy trực tiếp bằng Node 20 sẽ lỗi import `node:sqlite`.

---

## 1. Luồng Hoạt Động (Tổng Quan)

```text
Discord (forum-discussion / #help)
  │  Gateway v10 (GUILDS + GUILD_MESSAGES + MESSAGE_CONTENT)
  ▼
[0] Inbound moderation (safety-guard.js)       ← 18+, PII, khủng bố/bạo lực, tấn công/bí mật
  ├── Vi phạm → trả lời từ chối cho KH, lưu ticket `rejected_policy`, KHÔNG gửi Slack
  ▼
[0b] Intent Classifier (intent-classifier.js)
  ├── Tầng 1: rule-based tiếng Việt/Anh (0 token) — lọc chào hỏi, cảm thán, câu đã xong, staff follow-up
  └── Tầng 2: AI đa phương thức khi câu mơ hồ hoặc có ảnh (đọc tối đa 2 ảnh <= 4MB/ảnh)
        AI local DeepSeek (chính, Anthropic Messages API) → Gemini Flash-Lite (fallback)
  ▼
[1] Tra cứu KB (knowledge-engine.js + kb-store.js) — SQLite FTS5 BM25 đa tầng (nếu kb.enabled)
  ├── Phân loại đa nhãn (kb-scope.js) + tìm Q&A/tài liệu + reply templates
  ├── Whitelist IP: kiểm tra custody code `064CXXXXXX` + IP, ép mẫu hỏi bổ sung nếu thiếu
  └── AI (local DeepSeek trước, Gemini fallback) tổng hợp câu trả lời đề xuất (grounding theo tài liệu, timeout 7s)
  ▼
[2] Routing đa tầng (message-builder.js) — từ khóa câu hỏi + scope tag từ KB
  └── Không khớp nhóm nào → ping toàn bộ nhóm phụ trách chính (không dùng <!channel>)
  ▼
[3] Trả lời KH trên Discord (sendSafeDiscordMessage — bắt buộc qua sanitizeCustomerMessage)
  └── Tắt bằng DISCORD_REPLY_ENABLED=false
  ▼
[4] Gửi Slack Card (kèm nút Mở Discord, câu hỏi đầy đủ, đề xuất trả lời nếu có, tối đa 3 nguồn trích dẫn)
```

Sự kiện bổ sung:
- **Blog mới trong thread Forum đã có ticket:** bắt `MESSAGE_CREATE`, chỉ phân loại trên nội dung tin mới, gửi Slack với tiêu đề `Hỏi tiếp trong: ...` (`channelType = forum_reply`).
- **Kênh Forum mới được tạo (type 15/16):** báo Slack `DISCORD: Kênh Forum mới #...` và tự theo dõi bài viết trong kênh đó.
- **Catch-up khi bot ready:** quét bù 72 giờ gần nhất (cấu hình `DISCORD_CATCHUP_HOURS`) các bài Forum chưa có ticket & chưa có Staff trả lời, và tin `#help` chưa có Staff trả lời. Chỉ chạy 1 lần mỗi lần tiến trình nhận `READY`.

---

## 2. Tạo Discord Application & Bot Token

1. Truy cập [Discord Developer Portal — Applications](https://discord.com/developers/applications) và đăng nhập.
2. Nhấn **New Application**, đặt tên (ví dụ: `DNSE Support Bot`) → **Create**.
3. Vào mục **Bot** ở thanh menu trái:
   - Nhấn **Reset Token** → **Copy** lưu lại token này để điền vào `DISCORD_BOT_TOKEN` trong `.env`.
   - **QUAN TRỌNG — Bật Privileged Gateway Intents:** cuộn xuống mục **Privileged Gateway Intents**, bật **`MESSAGE CONTENT INTENT`** → **Save Changes**. *(Nếu quên bật, bot không đọc được nội dung câu hỏi; Gateway đóng với lỗi `4014 Disallowed intent`)*.

---

## 3. Mời Bot vào Server `DNSE Developers` với Quyền Tối Thiểu

1. Vào mục **OAuth2** → **URL Generator**.
2. **Scopes:** tick `bot`.
3. **Bot Permissions** (không cấp Administrator):
   - `View Channels`
   - `Send Messages`
   - `Send Messages in Threads`
   - `Read Message History`
4. Copy URL → mở trình duyệt → chọn server **`DNSE Developers`** → **Authorize**.
5. Đảm bảo Bot xem và gửi tin được trong 2 kênh:
   - **`forum-discussion`** (Forum Channel)
   - **`#help`** (Text Channel)

---

## 4. Lấy Các ID Cần Thiết Trên Discord

Bật **Developer Mode**: **User Settings** → **Advanced** → **Developer Mode**.

| Biến trong `.env` | Cách lấy trên Discord | Bắt buộc |
|---|---|---|
| `DISCORD_GUILD_ID` | Chuột phải server **`DNSE Developers`** → **Copy Server ID** | Khuyên dùng (cần cho scan lịch sử + tra cứu Role Staff) |
| `DISCORD_FORUM_CHANNEL_ID` | Chuột phải kênh **`forum-discussion`** → **Copy Channel ID** | Có (hoặc Help) |
| `DISCORD_HELP_CHANNEL_ID` | Chuột phải kênh **`#help`** → **Copy Channel ID** | Có (hoặc Forum) |
| `DISCORD_STAFF_ROLE_IDS` | **Server Settings** → **Roles** → chuột phải Role nội bộ → **Copy Role ID** (nhiều role cách nhau bởi `,`) | Rất quan trọng |
| `DISCORD_STAFF_USER_IDS` | Chuột phải tài khoản nhân viên DNSE → **Copy User ID** | Tùy chọn |

> **Nhận diện Staff:** bot coi là Staff nếu `author.bot`, thuộc `DISCORD_STAFF_USER_IDS`, hoặc có Role trong `DISCORD_STAFF_ROLE_IDS` (với tin realtime có `member.roles`, hoặc gọi `getGuildMember` khi thiếu). Ngoài ra code còn heuristic theo tên hiển thị/username khớp `^(?:\d{2,4}[-_\s]*)?dnse[-.\s]` (`index.js`); nên khai báo đủ Role/User ID thay vì dựa vào tên.

---

## 5. Cấu Hình `.env` và `config/discord-support.json`

### 5.1. Biến môi trường

**Discord bắt buộc / cốt lõi**

```dotenv
DISCORD_BOT_TOKEN=...thay_bang_token_that
DISCORD_GUILD_ID=123456789012345678
DISCORD_FORUM_CHANNEL_ID=123456789012345678
DISCORD_HELP_CHANNEL_ID=123456789012345678
DISCORD_STAFF_ROLE_IDS=111111111111111111,222222222222222222
DISCORD_STAFF_USER_IDS=
```

**Slack**

| Biến | Ý nghĩa |
|---|---|
| `SLACK_SUPPORT_WEBHOOK_URL` | Webhook riêng cho card hỗ trợ (fallback `SLACK_WEBHOOK_URL`) |
| `SLACK_SUPPORT_CHANNEL_ID` | Override kênh đích khi dùng webhook hoặc fallback `SLACK_REPORT_CHANNEL_ID` khi chỉ dùng bot token |
| `SLACK_BOT_TOKEN` / `SLACK_REPORT_CHANNEL_ID` | Phương án Slack Web API (`chat.postMessage`) nếu không dùng webhook |
| `SLACK_USER_ID_*` | Tham chiếu dạng `${SLACK_USER_ID_*}` trong `config/discord-support.json` |

**Hành vi & KB & Scheduler**

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DISCORD_REPLY_ENABLED` | `true` | `false` để không gửi ack/từ chối lên Discord (vẫn gửi Slack + lưu ticket) |
| `DISCORD_DB_PATH` | `<root>/.discord-data/discord-support.db` | Đường dẫn SQLite; nếu chưa đặt và DB mới chưa có, tự dùng legacy `.n8n-data/discord-support.db` nếu tồn tại |
| `LOCAL_AI_ENABLED` | `true` | Bật/tắt AI local (mặc định `true` nếu có đủ base URL + token) |
| `LOCAL_AI_BASE_URL` | fallback `ANTHROPIC_BASE_URL` | Base URL AI local (Anthropic Messages API: gọi `POST {base}/v1/messages`) |
| `LOCAL_AI_API_KEY` | fallback `ANTHROPIC_AUTH_TOKEN` | Token gửi dạng `Authorization: Bearer ...` tới AI local |
| `LOCAL_AI_MODEL` | fallback `ANTHROPIC_MODEL`, mặc định `deepseek-v4.1-flash-uncensored` | Model AI local (gateway hiện chấp nhận `deepseek-v4.1-flash-uncensored`; tên `deepseek-v4.1-flash` trả 404 `model_not_found`) |
| `GEMINI_API_KEY` | rỗng | Khóa Gemini **fallback** khi AI local lỗi/timeout/không trả text (rỗng và không có local → fallback rule-based/template) |
| `GEMINI_FLASH_MODEL` | `gemini-flash-lite-latest` | Model Gemini fallback (code tự thử các model ổn định hơn nếu model chính lỗi) |
| `DISCORD_AUTO_SCAN_ENABLED` | `true` | Bật/tắt job scan Discord tự động |
| `DISCORD_DAILY_SCAN_TIME` | `17:00` | Giờ scan lịch sử Discord hằng ngày (timezone `TZ` hoặc config) |
| `DISCORD_WEEKLY_SYNTH_ENABLED` | `true` | Bật/tắt tổng hợp reply template hằng tuần |
| `DISCORD_WEEKLY_SYNTH_DAY` | `0` | `0` = Chủ nhật ... `6` = Thứ 7 |
| `DISCORD_WEEKLY_SYNTH_TIME` | `17:30` | Giờ tổng hợp template |
| `DISCORD_CATCHUP_ENABLED` | `true` | Quét bù khi bot nhận `READY` |
| `DISCORD_CATCHUP_HOURS` | `72` | Cửa sổ quét bù (giờ) |
| `DISCORD_CATCHUP_DELAY_MS` | `1000` | Độ trễ giữa các ticket gửi bù |
| `TZ` | `Asia/Ho_Chi_Minh` | Timezone scheduler |
| `DISCORD_EXTRA_CA_CERTS` | `/app/.discord-data/corporate-ca.pem` | CA nội bộ cho container (`NODE_EXTRA_CA_CERTS`) |
| `DISCORD_SCAN_LOOKBACK_HOURS` | `72` | Cửa sổ lookback cho `kb-scan-discord.js --incremental` |
| `DISCORD_SCAN_MAX_THREADS` | `100` incremental / `500` full | Trần số thread Forum quét mỗi lần |
| `DISCORD_SCAN_MAX_HELP_MESSAGES` | `400` incremental / `3000` full | Trần số tin `#help` quét mỗi lần |
| `DISCORD_KB_ALLOW_GEMINI_PDF` | `false` | `true` cho phép gửi PDF chưa có text cục bộ lên AI local/Gemini để trích xuất |
| `ATLASSIAN_BASE_URL` / `ATLASSIAN_EMAIL` / `ATLASSIAN_API_TOKEN` | — | Cần cho `npm run discord:kb:confluence` |

### 5.2. Tùy chỉnh `config/discord-support.json`

```bash
cp config/discord-support.json.example config/discord-support.json
```

Các nhóm cấu hình chính:
- `channels.forumDiscussionId`, `channels.helpChannelId` — fallback nếu thiếu env.
- `routing[]` — mỗi rule gồm `category`, `label`, `keywords`, và `slackUserId` hoặc `slackUserIds[]`; có thể khai báo `assignees: ['$KEY']` + `slackDirectory` để tham chiếu biến môi trường `${SLACK_USER_ID_*}`.
- `defaultSlackUserId`, `fallbackRoundRobinSlackUserIds` / `fallbackAssignees` — người nhận khi không khớp rule nào.
- `acknowledgement.forum`, `acknowledgement.help` — mẫu ack (biến `{mention}`).
- `filters.minQuestionLength`, `filters.ignorePrefixes`, `filters.greetingOnlyRegex`.
- `kb.enabled` (`false` để tắt toàn bộ tra cứu/đề xuất AI), `kb.timeoutMs` (mặc định 7000).
- `scheduler.{timeZone,dailyScanEnabled,dailyScanTime,weeklySynthEnabled,weeklySynthDay,weeklySynthTime}`.
- `catchup.{enabled,lookbackHours,delayMs}`.
- `discord.replyEnabled` — fallback nếu không có env `DISCORD_REPLY_ENABLED`.

---

## 6. Quy Tắc An Toàn & Dữ Liệu Gửi Ra Bên Ngoài

### 6.1. Inbound moderation (`evaluateInboundQuestion`)
Chặn các nhóm nội dung: `adult_18_plus`, `terrorism_violence_illegal`, `pii_privacy_request`, `security_attack_or_secrets`. Khi vi phạm: bot trả lời từ chối lịch sự trên Discord (nếu reply enabled), lưu ticket `status=rejected_policy`, **không gửi Slack**.

### 6.2. Outbound sanitizer (`sanitizeCustomerMessage`)
Mọi tin gửi ra Discord đi qua `discord-rest.js` và làm sạch: API key/secret/JWT/Bearer/Cookie/OTP/password/CCCD, email nội bộ (`@dnse.com.vn`), SĐT VN, URL nội bộ/UAT (`localhost`, `*-uat.*`, Jira/Confluence/GitLab/Metabase/Squash), đường dẫn máy chủ (`/Users/...`, `/workspace/...`), Slack webhook/token, Discord bot token, raw stack trace. Chuỗi bị thay bằng `[THÔNG TIN ĐƯỢC BẢO MẬT]` hoặc fallback câu an toàn.

### 6.3. AI Local (chính) & Dữ Liệu Gửi Ra Bên Ngoài (Gemini fallback)

**Thứ tự gọi AI (`llm-client.js`):**
1. **AI local của công ty** (`LOCAL_AI_BASE_URL` / `LOCAL_AI_API_KEY` / `LOCAL_AI_MODEL`; fallback đọc `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL`): gọi `POST {base}/v1/messages` theo chuẩn Anthropic Messages API với header `Authorization: Bearer <token>`, `anthropic-version: 2023-06-01`. Model local hiện tại: `deepseek-v4.1-flash-uncensored`; hỗ trợ content block `text`, `image` (base64) và `document` (PDF). Response có block `thinking` — code chỉ lấy block `type: "text"` và tự nâng `max_tokens` cho AI local vì `thinking` tiêu tốn token.
2. **Gemini (fallback)** khi AI local không được cấu hình, lỗi HTTP/network, timeout, hoặc trả về text rỗng. Khi local bị tắt (`LOCAL_AI_ENABLED=false`), hành vi giống thiết kế cũ (Gemini-only).

**Dữ liệu gửi ra AI** (chỉ khi `kb.enabled != false` hoặc bước intent cần AI):
- **Tầng intent:** nội dung tin nhắn + tối đa 2 ảnh khách gửi (base64, mỗi ảnh <= 4MB) được gửi tới AI local trước; chỉ chuyển tiếp sang Gemini nếu local lỗi (`intent-classifier.js`).
- **Tầng KB:** câu hỏi + tối đa 8 đoạn tri thức liên quan (mỗi đoạn cắt 1500 ký tự) + reply template khớp được gửi tới AI để soạn **nháp đề xuất** (`knowledge-engine.js`). Nháp chỉ hiển thị trên Slack cho nhân viên copy-paste, không tự gửi lên Discord.
- **Template synthesis / PDF:** dùng cùng chuỗi local → Gemini fallback; PDF chỉ gửi khi bật `DISCORD_KB_ALLOW_GEMINI_PDF=true`.
- **Tắt AI:** đặt `LOCAL_AI_ENABLED=false` + xóa `GEMINI_API_KEY` (fallback rule-based + template) hoặc đặt `"kb": {"enabled": false}` trong `config/discord-support.json`.
- **TLS nội bộ:** `llm-client.js` tự nạp CA nội bộ từ `.discord-data/corporate-ca.pem` hoặc `.n8n-data/corporate-ca.pem` (và `NODE_EXTRA_CA_CERTS` khi chạy container) để gọi endpoint `.internal`.

> Kiểm tra nhanh cấu hình LLM: `npm run discord:check` in ra `llm.localConfigured`, `llm.localModel`, `llm.geminiFallbackConfigured` (không in token).
>
> **DNS nội bộ trong container:** Docker trên macOS không thấy VPN split-DNS của host nên `si.hn.office.dnse.internal` có thể lỗi `ENOTFOUND` dù chạy trên host vẫn được. `docker-compose.yml` đã map sẵn `extra_hosts: si.hn.office.dnse.internal:${LOCAL_AI_HOST_IP:-10.95.0.47}`; nếu IP nội bộ đổi, đặt `LOCAL_AI_HOST_IP=<ip mới>` (kiểm tra bằng `dscacheutil -q host -a name si.hn.office.dnse.internal`) rồi `docker compose --profile discord up -d --force-recreate discord-support-bot`.

---

## 7. Cài Đặt, Chạy & Vận Hành KB

```bash
# 1. Kiểm tra cấu hình (không kết nối mạng)
npm run discord:check

# 2. Chạy trực tiếp (dev/test)
npm run discord:bot

# 3. Chạy ngầm 24/7 bằng Docker Compose (restart: unless-stopped)
npm run discord:up
npm run discord:logs
npm run discord:down

# 4. Knowledge Base
npm run discord:kb:ingest        # Nạp references/ + config/kb/docs/ vào SQLite FTS5
npm run discord:kb:confluence    # Quét Confluence + attachments (chạy tay; không tự động theo lịch)
npm run discord:kb:dnse-docs     # Cào tài liệu chính thức developers.dnse.com.vn (/docs + /changelog từ sitemap)
npm run discord:kb:scan          # Quét toàn bộ lịch sử Q&A Discord
npm run discord:kb:scan:inc      # Quét gia tăng (watermark + cửa sổ overlap 30 tin #help)
npm run discord:kb:synthesize    # Tổng hợp reply template thủ công
npm run discord:kb:synthesize -- --days 7   # … hoặc --all
npm run discord:kb:ask "câu hỏi" # Test tra cứu/đề xuất trên KB
```

- **DB mặc định:** `.discord-data/discord-support.db` (fallback legacy `.n8n-data/discord-support.db`).
- **Nguồn tri thức:** tài liệu repo (`references/securities/*`, `references/securities-domain-rules.md`, `sdk-map.json`), `config/kb/docs/confluence-pages/`, `config/kb/docs/confluence-attachments/`, `config/kb/docs/dnse-official-docs/` (tài liệu chính thức developers.dnse.com.vn), file local trong `config/kb/docs/`, lịch sử Q&A Discord (`kb_qa`).
- **Scheduler tự động trong bot:** daily incremental scan lúc `17:00` và weekly template synthesis (Chủ nhật `17:30`); trạng thái lưu ở `kb_sync_state` để không chạy lặp khi restart.
- **Weekly template synthesis** lưu thẳng `kb_templates` với `enabled=1` (không có bước duyệt Slack); template chỉ dùng làm nháp đề xuất trên Slack.
- **Làm sạch tri thức:** `sanitizeKbText` giải mã HTML entities tiếng Việt, che secret/PII, thay URL nội bộ bằng `[INTERNAL_URL]` và đường dẫn máy chủ bằng `[INTERNAL_PATH]`.
- **Lọc phạm vi:** `kb-scope.js` chặn trang/tệp test nội bộ (`tài khoản test`, `colocation`, `password/secret`, checklist phái sinh, ...) và phân đa nhãn `market-data`, `openapi-trading`, `account-auth`, `performance-sla`.

---

## 8. Kiểm Tra & Xác Nhận Hoạt Động

Khi thấy log:
```text
🤖 Discord Support Bot đã sẵn sàng (DNSE Support Bot)
   • Forum Channel ID: ...
   • Help Channel ID : ...
⏰ KB Auto-Scheduler đã bật (Asia/Ho_Chi_Minh): Daily Scan=17:00 | Weekly Templates=Chủ nhật 17:30
```
Tạo 1 bài test trong `forum-discussion` hoặc nhắn trong `#help` bằng tài khoản không có Role Staff:
1. Bot reply xác nhận *"Đã ghi nhận câu hỏi..."* trên Discord (nếu reply enabled).
2. Slack nhận Card kèm link Discord + ping thành viên phụ trách + đề xuất trả lời (nếu có tri thức).

---

## 9. Sự Cố Thường Gặp (Troubleshooting)

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Log `code 4004` | Token sai/đã reset | Cập nhật `DISCORD_BOT_TOKEN`, khởi động lại. Lưu ý: gateway hiện chỉ log lỗi rồi dừng reconnect (chưa tự `exit`) — phải restart tiến trình/container |
| Log `code 4014` | Chưa bật `MESSAGE CONTENT INTENT` | Bật trong Developer Portal → Bot → Save; restart |
| Bot up nhưng không ack KH | `DISCORD_REPLY_ENABLED=false` | Bật `true` và restart |
| Ticket có `slack_sent=1` nhưng `ack_sent=0` | Reply đang tắt hoặc lỗi gửi Discord | Kiểm tra log `Lỗi gửi xác nhận KH`, quyền `Send Messages in Threads` |
| Không thấy câu hỏi mới trên Slack | Bot mất kết nối / sai channel ID / lọc intent | Xem `discord:logs`; kiểm tra ID kênh; kiểm tra `filters` |
| Thiếu tri thức / đề xuất rỗng | Chưa ingest KB, Confluence quét lâu chưa chạy lại, chưa cấu hình AI local lẫn `GEMINI_API_KEY` | Chạy `discord:kb:ingest` + `discord:kb:confluence`; kiểm tra `discord:kb:ask` và log `Tất cả LLM thất bại` |
| AI local không trả lời, chỉ thấy Gemini được gọi | Local lỗi/401/timeout hoặc model sai tên | Kiểm tra `npm run discord:check`; model phải là `deepseek-v4.1-flash-uncensored`; log có `Tất cả LLM thất bại: local: ...` |
| Restart bot xong Slack bắn lại loạt câu hỏi cũ đã trả lời | Catch-up 72h chạy lại lúc `READY` và không nhận diện được Staff (thiếu `DISCORD_STAFF_ROLE_IDS` hoặc lỗi tra cứu Guild Member) | Đảm bảo `DISCORD_STAFF_ROLE_IDS` có role Staff; log khởi động phải hiện `Staff Roles: N`; xem log `[catch-up] Không tra cứu được Guild Member`. Tắt tạm bằng `DISCORD_CATCHUP_ENABLED=false` rồi restart |
| Đổi kênh/token không ăn | Container dùng biến env snapshot từ `.env` lúc `docker compose up` | `npm run discord:down && npm run discord:up` |
| Cần reset/backup DB | DB nằm ở `.discord-data/discord-support.db` | Backup file DB (gồm WAL/SHM nếu đang chạy); xóa DB sẽ mất toàn bộ vé + KB + watermark |

---

## 10. Giới Hạn Đã Biết

- Catch-up chưa quét **follow-up trong thread Forum đã có ticket** khi bot offline (chỉ quét thread mới ở 72h gần nhất).
- `kb-scan-discord.js` cập nhật lại `updated_at` cho cả Q&A không đổi và đếm `savedQa` theo số bản ghi quét được; active thread không áp cutoff trong incremental.
- `kb-scan-confluence.js` dùng Confluence API v2 (`/wiki/api/v2/pages/{id}`, `/descendants`, `/attachments`) vì REST v1 `/wiki/rest/api/content/*` đã trả HTTP 410; danh sách seed (`CORE_TREE_SEEDS`, `pageId 3935436803`) còn hardcoded và không tự chạy theo lịch — cần chạy tay khi tài liệu Confluence thay đổi.
- `NAMED_HTML_ENTITIES` trong `kb-scope.js` chưa có `&minus;` (còn sót trong vài chunk `Get PNL history`, `GET Cash Reports`).
- Không có bảng embedding/vector: tra cứu chỉ FTS5 BM25 + rule-based classification.
- AI local dùng model reasoning (`deepseek-v4.1-flash-uncensored`) nên response có block `thinking`; code bỏ qua block này, tự nâng `max_tokens` lên tối đa 8192 và fallback Gemini nếu model local không trả text.
- Gateway chỉ log rồi dừng reconnect với `4004`/`4014`; container chưa có healthcheck.

---

*Cập nhật: 2026-12-23 — đồng bộ theo code `scripts/discord-support/*` và `docker-compose.yml` hiện tại.*
