# Hướng Dẫn Setup & Cấu Hình Discord Support Bot (DNSE Developers)

Tài liệu này hướng dẫn từng bước tạo Bot trên Discord Developer Portal, cấp quyền tối thiểu, lấy ID kênh/role từ server **DNSE Developers**, và khởi chạy service hỗ trợ khách hàng (Phase 1).

---

## 1. Tạo Discord Application & Bot Token

1. Truy cập [Discord Developer Portal — Applications](https://discord.com/developers/applications) và đăng nhập.
2. Nhấn **New Application**, đặt tên (ví dụ: `DNSE Support Bot`) → **Create**.
3. Vào mục **Bot** ở thanh menu trái:
   - Nhấn **Reset Token** → **Copy** lưu lại token này để điền vào `DISCORD_BOT_TOKEN` trong `.env`.
   - **QUAN TRỌNG — Bật Privileged Gateway Intents:** Cuộn xuống mục **Privileged Gateway Intents**, bật **`MESSAGE CONTENT INTENT`** → nhấn **Save Changes**. *(Nếu quên bật mục này, bot sẽ không đọc được nội dung câu hỏi và Gateway báo lỗi `4014 Disallowed intent`)*.

---

## 2. Mời Bot vào Server `DNSE Developers` với Quyền Tối Thiểu

1. Vào mục **OAuth2** → **URL Generator**.
2. Ở phần **Scopes**, tick chọn:
   - `bot`
3. Ở phần **Bot Permissions**, chỉ tick đúng các quyền tối thiểu sau (không cấp Administrator):
   - `View Channels`
   - `Send Messages`
   - `Send Messages in Threads`
   - `Read Message History`
4. Copy URL được sinh ra ở cuối trang → dán vào trình duyệt → chọn server **`DNSE Developers`** → **Authorize**.
5. Đảm bảo Bot đã được phép xem và gửi tin trong 2 kênh:
   - **`forum-discussion`** (Forum Channel)
   - **`#help`** (Text Channel)

---

## 3. Lấy Các ID Cần Thiết Trên Discord

Trước tiên, bật **Developer Mode** trên ứng dụng Discord của bạn:
- Mở **User Settings** (biểu tượng bánh răng) → **Advanced** → bật **Developer Mode**.

Sau đó chuột phải để **Copy ID** theo bảng sau:

| Biến trong `.env` | Cách lấy trên Discord | Bắt buộc |
|---|---|:---:|
| `DISCORD_GUILD_ID` | Chuột phải vào tên server **`DNSE Developers`** → **Copy Server ID** | Khuyên dùng |
| `DISCORD_FORUM_CHANNEL_ID` | Chuột phải vào kênh **`forum-discussion`** → **Copy Channel ID** | Có |
| `DISCORD_HELP_CHANNEL_ID` | Chuột phải vào kênh **`#help`** → **Copy Channel ID** | Có |
| `DISCORD_STAFF_ROLE_IDS` | **Server Settings** → **Roles** → chuột phải Role nội bộ (VD: `DNSE Staff`, `Admin`, `Dev`) → **Copy Role ID** (nhiều role cách nhau bởi dấu `,`) | Rất quan trọng |
| `DISCORD_STAFF_USER_IDS` | Chuột phải vào tài khoản nhân viên DNSE (nếu không gán Role riêng) → **Copy User ID** | Tùy chọn |

> 💡 **Lưu ý:** `DISCORD_STAFF_ROLE_IDS` giúp bot phân biệt **nhân viên nội bộ** với **khách hàng**, tránh việc nhân viên trả lời trong `#help` bị bot nhầm là câu hỏi mới.

---

## 4. Cấu Hình `.env` và `config/discord-support.json`

### Bước 4.1: Điền biến môi trường trong `.env`
Mở `.env` ở thư mục gốc và bổ sung nhóm biến mục `4b`:

```dotenv
DISCORD_BOT_TOKEN=MTIz...thay_bang_token_that
DISCORD_GUILD_ID=123456789012345678
DISCORD_FORUM_CHANNEL_ID=123456789012345678
DISCORD_HELP_CHANNEL_ID=123456789012345678
DISCORD_STAFF_ROLE_IDS=111111111111111111,222222222222222222
SLACK_SUPPORT_WEBHOOK_URL=https://hooks.slack.com/services/T.../B.../...
```
*(Nếu bỏ trống `SLACK_SUPPORT_WEBHOOK_URL`, bot tự dùng `SLACK_WEBHOOK_URL` sẵn có).*

### Bước 4.2: Tùy chỉnh phân công ping thành viên Slack
Tạo file cấu hình riêng (đã nằm trong `.gitignore`, không bị commit nhầm):

```bash
cp config/discord-support.json.example config/discord-support.json
```

Mở `config/discord-support.json` và điền `slackUserId` (dạng `U01234567` — lấy từ Profile Slack → `...` → **Copy member ID**) cho từng nhóm chủ đề:
- `market-data`: Dữ liệu thị trường, 3 bước giá, WebSocket, MDDS...
- `openapi-trading`: OpenAPI, đặt lệnh, signature, rate limit...
- `account-auth`: Token, API Key, gói dữ liệu, hợp đồng...
- `defaultSlackUserId` / `fallbackRoundRobinSlackUserIds`: Người nhận mặc định hoặc danh sách xoay vòng khi câu hỏi không khớp từ khóa.

---

## 5. Quy Tắc An Toàn & Chống Rò Rỉ Dữ Liệu (Safety Guard)

Mọi nội dung Bot gửi ra Discord cho khách hàng **luôn tự động đi qua** `scripts/discord-support/safety-guard.js`:
- **Cấm tuyệt đối** lộ API Key, Secret, JWT, Bearer/Basic Token, Cookie, OTP, Password, CCCD/CMND.
- **Cấm tuyệt đối** lộ email nội bộ (`@dnse.com.vn`), số điện thoại cá nhân, URL nội bộ/UAT (`localhost`, `*-uat.*`, Metabase, Jira, Squash, GitLab), đường dẫn máy chủ (`/Users/...`, `/workspace/...`), và raw stack trace.
- Nếu phát hiện bất kỳ chuỗi nhạy cảm nào, bot tự thay thế bằng `[THÔNG TIN ĐƯỢC BẢO MẬT]` hoặc chuyển về câu xác nhận an toàn mặc định.

---

## 6. Kiểm Tra & Chạy Thử

```bash
# 1. Kiểm tra cấu hình (không kết nối mạng)
npm run discord:check

# 2. Khởi động Bot trực tiếp (dev/test nhanh)
npm run discord:bot

# 3. Chạy ngầm 24/7 bằng Docker Compose (Khuyên dùng)
npm run discord:up      # Khởi động container agent-skills-discord-bot (restart: unless-stopped)
npm run discord:logs    # Xem log realtime
npm run discord:down    # Tạm dừng container

# 4. Nạp & tra cứu Knowledge Base (Phase 2)
npm run discord:kb:ingest      # Quét references/ & config/kb/docs/ vào SQLite FTS5
npm run discord:kb:confluence  # Quét tài liệu Confluence đã cấu hình
npm run discord:kb:scan        # Quét lịch sử Q&A trên Discord
npm run discord:kb:ask         # Test hỏi đáp trực tiếp trên KB
```

Khi thấy log:
```text
🤖 Discord Support Bot đã sẵn sàng (DNSE Support Bot)
   • Forum Channel ID: ...
   • Help Channel ID : ...
```
Bạn có thể thử tạo 1 bài viết test trong `forum-discussion` hoặc nhắn 1 câu hỏi trong `#help` bằng tài khoản không có Role Staff để kiểm tra:
1. Bot reply xác nhận *"Đã ghi nhận câu hỏi..."* đúng chỗ trên Discord.
2. Slack nhận được Card thông báo kèm link Discord + ping thành viên phụ trách.
