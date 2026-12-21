# Bộ Quy Tắc Sinh Kịch Bản Kiểm Thử Bảo Mật Cho 4 Nền Tảng (API · WS · Web · Mobile)

> **Mục đích:** Chuyển hóa chuẩn kiểm toán bảo mật của `security-code-audit` (OWASP Top 10, OWASP API Security Top 10, OWASP MASVS, WebSocket Security & Fintech TOCTOU) thành bộ quy tắc sinh **Checklist (`[P0]`/`[P1]`)** và **Kịch bản BDD Gherkin (`.feature`)** có thể kiểm chứng trực tiếp trên môi trường UAT/Staging cho 4 bề mặt: **API (REST/GraphQL)**, **WebSocket (WS)**, **Web UI**, và **Mobile App (iOS/Android)**.
>
> **Quy tắc Grounding & Evidence Hygiene:**
> - **KHÔNG** bịa payload độc hại phá hủy dữ liệu UAT (chỉ dùng payload kiểm định an toàn, non-destructive).
> - **TUYỆT ĐỐI KHÔNG** chạy kiểm thử bảo mật lên Production.
> - **KHÔNG** ghi token thật, mật khẩu, OTP, API secret hay PII plaintext vào `checklist.md`, `.feature`, hay log báo cáo.

---

## 1. Ma Trận Kích Hoạt Theo Test Profile (Tránh Sinh Thừa, Chống Bỏ Sót)

Khi đọc `spec/final.md` (và `testability-manifest.json`), xác định nền tảng mục tiêu để áp dụng đúng bộ quy tắc bảo mật bắt buộc:

| Test Profile / Nền tảng | Tag Gherkin bắt buộc | Bộ kiểm thử bảo mật bắt buộc áp dụng |
|---|---|---|
| **QA-PROFILE-API** (REST / GraphQL) | `@security @api` (`@rest` / `@graphql`) | Mục **2 (API Security)** + toàn bộ `@security` từ [input-validation-matrix.md](input-validation-matrix.md) |
| **QA-PROFILE-WS** (WebSocket / MDDS) | `@security @websocket` | Mục **3 (WebSocket Security)** + Loại 13 trong [input-validation-matrix.md](input-validation-matrix.md) |
| **QA-PROFILE-UI** — Web | `@security @web-ui` | Mục **4 (Web UI Security)** + API Security cho các endpoint gọi ngầm từ màn hình |
| **QA-PROFILE-UI** — Mobile (iOS/Android) | `@security @mobile` | Mục **5 (Mobile App Security)** + API/WS Security cho backend mà app tiêu thụ |
| **QA-PROFILE-STATE** (Tiền / Lệnh / Margin) | `@security @state-concurrency` | Bắt buộc bổ sung **TOCTOU / Double-Spend / Idempotency / Client Price Tampering** (Mục 2.6) |

---

## 2. Quy Tắc Kiểm Thử Bảo Mật Cho API (REST & GraphQL — OWASP API Top 10)

### Bảng Checklist Bắt Buộc (`checklist.md`)

| Mã nhóm | Danh mục (OWASP API) | Mức | Điều kiện kích hoạt | Kịch bản kiểm thử bắt buộc |
|---|---|---:|---|---|
| **SEC-API-01** | **Authentication Failures** (API2) | `[P0]` | Mọi API cần auth | Thiếu header `Authorization`/`x-api-key`, token rỗng, token sai chữ ký/alg=`none`, token hết hạn, token đã revoke sau logout, HMAC signature bị chỉnh payload hoặc timestamp replay quá hạn |
| **SEC-API-02** | **BOLA / IDOR** (API1) | `[P0]` | Mọi API có `accountNo`, `orderId`, `dealId`, `userId`, `id` | Dùng token User A truy cập/sửa/hủy tài nguyên thuộc User B (qua path, query, body, và **nested resolver** trên GraphQL) → bắt buộc `403` hoặc `404`, tuyệt đối không trả dữ liệu User B |
| **SEC-API-03** | **BFLA / Privilege Escalation** (API5) | `[P0]` | API phân quyền role/tier | User thường (`normal`) gọi endpoint `admin`/`broker`/`vip`/`ultimate`, hoặc đổi HTTP method (`GET` → `PUT`/`PATCH`/`DELETE`) → `403`/`405` |
| **SEC-API-04** | **BOPLA / Mass Assignment & Data Exposure** (API3) | `[P0]` | Mọi API `POST`/`PUT`/`PATCH` & Response chứa PII | (a) Chèn field đặc quyền ngoài schema (`role`, `tier`, `status`, `isVerified`, `feeRate`, `balance`) → server bỏ qua hoặc `400`, giá trị DB không đổi;<br>(b) Response không lộ `passwordHash`, `secretKey`, `pin`, `otp`, `internalId` nhạy cảm |
| **SEC-API-05** | **Injection** (SQLi / NoSQLi / Command / CRLF) | `[P0]` | Mọi API nhận input string/query/sort/filter | Gửi chuỗi thăm dò an toàn (`' OR '1'='1' --`, `{"$ne": null}`, `a\r\nX-Inject: 1`, `sortBy=id;SELECT 1`) → từ chối `400`/`422` hoặc thoát ký tự an toàn, không trả `500`, không rò rỉ dữ liệu ngoài phạm vi |
| **SEC-API-06** | **Fintech TOCTOU, Double-Spend & Client Tampering** (API6) | `[P0]` | Luồng đặt lệnh, rút/chuyển/ứng tiền, OTP, khuyến mãi | (a) Gửi song song `N` request đặt lệnh/rút tiền cùng lúc với số dư chỉ đủ cho 1 lệnh → chỉ 1 thành công, các lệnh sau bị từ chối;<br>(b) Replay OTP đã dùng → từ chối (single-use);<br>(c) Giả mạo `totalAmount`/`fee`/`marginRatio` ở payload client → server tự tính bằng `Decimal` hoặc từ chối;<br>(d) Gửi trùng `Idempotency-Key` khác payload → `409`/`422` |
| **SEC-API-07** | **Rate Limit, Resource & GraphQL DoS** (API4) | `[P1]` | Mọi API công khai / auth / search / GraphQL | (a) Burst vượt ngưỡng (đặc biệt Login/OTP) → `429 Too Many Requests` + `Retry-After` / khóa tạm;<br>(b) `limit=100000` bị chặn/clamp; payload quá lớn → `413`;<br>(c) **GraphQL:** Query lồng quá sâu (> giới hạn), batching nhiều mutation đặt lệnh/OTP trong 1 HTTP request, tắt Introspection (`__schema`) trên môi trường kiểm soát |
| **SEC-API-08** | **SSRF** (API7) | `[P0]` | API nhận URL callback / webhook / import | Truyền `http://127.0.0.1`, `http://localhost`, `http://169.254.169.254/latest/meta-data/`, IP private `10.x`/`192.168.x`, scheme `file://` → từ chối `400`/`422` |
| **SEC-API-09** | **CORS, Headers & Error Leakage** (API8) | `[P1]` | Mọi REST/GraphQL endpoint | (a) Gửi `Origin: https://evil.example` → response KHÔNG phản chiếu `Access-Control-Allow-Origin: https://evil.example` cùng `Allow-Credentials: true`;<br>(b) Lỗi `4xx`/`5xx` không lộ stack trace, câu SQL, đường dẫn file server;<br>(c) Endpoint tài chính có `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` |

---

## 3. Quy Tắc Kiểm Thử Bảo Mật Cho WebSocket (`QA-PROFILE-WS`)

### Bảng Checklist Bắt Buộc (`checklist.md`)

| Mã nhóm | Danh mục WS Security | Mức | Kịch bản kiểm thử bắt buộc |
|---|---|---:|---|
| **SEC-WS-01** | **Transport & Handshake Auth** | `[P0]` | Kết nối thiếu token, token rỗng/sai/hết hạn/revoked → từ chối handshake (`401`/`403`) và đóng kết nối ngay; từ chối `ws://` cleartext nếu chính sách bắt buộc `wss://` |
| **SEC-WS-02** | **CSWSH & Origin Validation** | `[P0]` | Gửi handshake kèm header `Origin: https://evil.example` (đặc biệt khi dùng cookie/session auth) → server từ chối kết nối (`403`) |
| **SEC-WS-03** | **Topic IDOR / Subscription Hijacking** | `[P0]` | (a) User A gửi `subscribe` tới kênh private (`order_events`, `balance`, `portfolio`) với `accountNo` của User B → từ chối rõ ràng và không nhận bất kỳ event nào của User B;<br>(b) User bậc `normal` subscribe kênh đặc quyền `vip`/`ultimate` → từ chối;<br>(c) Subscribe wildcard trái phép (`*`, `#`, `order_events.*`) → từ chối |
| **SEC-WS-04** | **Mid-Session Token Revocation** | `[P0]` | Khi kết nối WS đang mở, thu hồi token (logout / đổi mật khẩu / hết TTL) → server chủ động đóng socket (VD: close code `4001`/`1008`) hoặc ngừng đẩy dữ liệu riêng tư |
| **SEC-WS-05** | **Cross-Tenant Data Isolation** | `[P0]` | User A và User B cùng kết nối và lắng nghe cùng loại kênh; kích hoạt giao dịch trên User B → chỉ User B nhận event, User A nhận 0 event rò rỉ |
| **SEC-WS-06** | **Pre-Auth Command & Protocol Abuse** | `[P1]` | Gửi lệnh `subscribe`/giao dịch trước khi xác thực hoàn tất → bị từ chối hoặc đóng socket |
| **SEC-WS-07** | **Frame Fuzzing, Max Frame & Flooding DoS** | `[P1]` | (a) Gửi frame vượt `maxFrameSize` → từ chối / đóng socket (`1009`);<br>(b) Gửi JSON hỏng/binary rác/ký tự điều khiển → trả error chuẩn, không crash server hay lộ stack trace;<br>(c) Mở kết nối hoặc spam message vượt `VUOT_HAN_MUC`/`VUOT_NGUONG` → `RATE_LIMIT_EXCEEDED` / chủ động ngắt kết nối |

---

## 4. Quy Tắc Kiểm Thử Bảo Mật Cho Web UI (`QA-PROFILE-UI` — Browser)

### Bảng Checklist Bắt Buộc (`checklist.md`)

| Mã nhóm | Danh mục Web Security | Mức | Kịch bản kiểm thử bắt buộc |
|---|---|---:|---|
| **SEC-WEB-01** | **XSS (Reflected / Stored / DOM)** | `[P0]` | Nhập payload an toàn (`<script>window.__xss=1</script>`, `<img src=x onerror=window.__xss=1>`, `javascript:void(0)`) vào ô tìm kiếm, ghi chú, tên danh mục, và query param URL → nội dung được render dạng plain-text đã escape, `window.__xss` là `undefined`, không tạo DOM node thực thi |
| **SEC-WEB-02** | **Session, Cookie & Client Storage Hygiene** | `[P0]` | (a) Cookie phiên có đủ cờ `HttpOnly`, `Secure`, `SameSite=Lax|Strict`;<br>(b) `localStorage`, `sessionStorage` và URL query string KHÔNG chứa mật khẩu, PIN, OTP, API secret hay CCCD plaintext;<br>(c) Sau khi Logout nhấn nút Back trình duyệt không xem lại được trang tài chính nhạy cảm (`Cache-Control: no-store`) và mọi thao tác đều bị chuyển về Login;<br>(d) Hết thời gian không thao tác (idle timeout) tự động khóa/đăng xuất phiên |
| **SEC-WEB-03** | **CSRF & Clickjacking** | `[P0]` | (a) Gửi yêu cầu thao tác nhạy cảm từ origin khác thiếu CSRF token / sai `Origin` → bị từ chối (`403`);<br>(b) Response header có `X-Frame-Options: DENY`/`SAMEORIGIN` hoặc `Content-Security-Policy: frame-ancestors 'none'` chống nhúng iframe |
| **SEC-WEB-04** | **Client-Side Validation Bypass & Forced Browsing** | `[P0]` | (a) Chỉnh DOM bỏ thuộc tính `disabled`/`readonly`/`maxlength`/`min`/`max` rồi submit → Backend vẫn từ chối dữ liệu vi phạm;<br>(b) User thường truy cập trực tiếp URL màn hình quản trị/đặc quyền (`/admin/...`) → bị chặn `403` hoặc redirect về trang không đủ quyền |
| **SEC-WEB-05** | **Open Redirect** | `[P1]` | Truy cập URL đăng nhập/callback kèm `?redirect=https://evil.example`, `?next=//evil.example` → hệ thống từ chối hoặc chỉ redirect về đường dẫn nội bộ hợp lệ |
| **SEC-WEB-06** | **Sensitive Input Masking & Double-Submit Guard** | `[P1]` | Trường mật khẩu/PIN/OTP dùng `type="password"` (ẩn ký tự), không rò rỉ trong URL/history; nhấn đúp nhanh nút xác nhận đặt lệnh/chuyển tiền chỉ phát sinh đúng 1 request |

---

## 5. Quy Tắc Kiểm Thử Bảo Mật Cho Mobile App (`QA-PROFILE-UI` — iOS & Android · OWASP MASVS)

### Bảng Checklist Bắt Buộc (`checklist.md`)

| Mã nhóm | Danh mục Mobile Security (MASVS) | Mức | Kịch bản kiểm thử bắt buộc |
|---|---|---:|---|
| **SEC-MOB-01** | **Auth, Biometrics & PIN/OTP Bypass** | `[P0]` | (a) Nhập sai mật khẩu/PIN vượt ngưỡng → khóa tạm thời và yêu cầu xác thực bổ sung;<br>(b) Hủy hoặc xác thực FaceID/TouchID thất bại → KHÔNG cho vượt qua màn hình khóa/đăng nhập;<br>(c) Giao dịch nhạy cảm (đặt lệnh/rút tiền/đổi thiết bị) bắt buộc SmartOTP/PIN, replay OTP cũ bị từ chối;<br>(d) Logout thu hồi phiên trên server (dùng lại token cũ từ thiết bị khác bị `401`) |
| **SEC-MOB-02** | **Local Data Storage & Logcat/Console Hygiene** | `[P0]` | (a) Kiểm tra dữ liệu cục bộ (`SharedPreferences`/Keystore/UserDefaults/Keychain/SQLite/Cache) KHÔNG lưu plaintext mật khẩu, PIN, OTP, số CCCD, token nhạy cảm;<br>(b) Log thiết bị (`adb logcat` / iOS Console) không in ra token, mật khẩu, PIN, OTP;<br>(c) Sau khi Logout xóa sạch toàn bộ cache/dữ liệu phiên cục bộ |
| **SEC-MOB-03** | **Screen Capture, App Switcher & Clipboard** | `[P1]` | (a) Màn hình nhạy cảm (PIN, OTP, số dư, eKYC) kích hoạt chống chụp màn hình (`FLAG_SECURE` trên Android) và che mờ nội dung khi đưa app vào App Switcher (iOS/Android);<br>(b) Trường mật khẩu/PIN/OTP không cho sao chép hoặc tự làm sạch clipboard |
| **SEC-MOB-04** | **Deep Link, Universal Link & WebView Security** | `[P0]` | (a) Mở app qua Deep Link chứa tham số độc hại (`app://order?accountNo=OTHER_USER`, `redirect=javascript:...`, `symbol=<script>...`) → bắt buộc validate & kiểm tra quyền phiên hiện tại;<br>(b) WebView nhúng trong app chỉ tải URL thuộc allowlist domain tin cậy, từ chối `file://` / `javascript:` và không để lộ token trong URL query |
| **SEC-MOB-05** | **Network Transport & Certificate Pinning** | `[P0]` | (a) Mọi kết nối API/WS bắt buộc HTTPS/WSS (chặn HTTP cleartext);<br>(b) Với app có yêu cầu SSL/Certificate Pinning: chứng chỉ giả/proxy không tin cậy bị từ chối kết nối (fail-closed) |
| **SEC-MOB-06** | **App Lifecycle, Double-Tap & Device Integrity** | `[P1]` | (a) Đưa app xuống Background vượt quá thời gian idle timeout rồi quay lại Foreground → bắt buộc xác thực lại (PIN/Biometric);<br>(b) Double-tap liên tiếp vào nút Xác nhận đặt lệnh/chuyển tiền chỉ tạo 1 giao dịch;<br>(c) Nếu spec có chính sách thiết bị Root/Jailbreak/Emulator → hiển thị cảnh báo hoặc chặn đúng đặc tả |

---

## 6. Mẫu Kịch Bản Gherkin Chuẩn Cho 4 Nền Tảng (Security Patterns)

> ⚠️ **Lưu ý:** Thay thế tên endpoint, mã lỗi và đối tượng bằng dữ liệu thật từ `spec/final.md` và `data-grounding.json`. Không để lộ biến code/URL hardcode vào `.feature`.

### 6.1. API Security (BOLA/IDOR · Mass Assignment · TOCTOU)

```gherkin
@regression @security @negative @api @JIRA-{issueKey} @CL-SEC-01 @AC-01
Scenario: Chặn truy cập tài nguyên của tài khoản khác (IDOR / BOLA)
  Given Nhà đầu tư A đã xác thực hợp lệ với tiểu khoản của mình
  And Tồn tại lệnh giao dịch thuộc quyền sở hữu của Nhà đầu tư B
  When Nhà đầu tư A gửi yêu cầu xem hoặc hủy lệnh thuộc tiểu khoản của Nhà đầu tư B
  Then Hệ thống từ chối truy cập với mã HTTP "403" hoặc "404"
  And Phản hồi không chứa bất kỳ thông tin dữ liệu nào của Nhà đầu tư B

@regression @security @negative @validation @api @JIRA-{issueKey} @CL-SEC-02 @AC-01
Scenario Outline: Chống gán đè trường đặc quyền ngoài đặc tả (Mass Assignment)
  Given Nhà đầu tư đã xác thực hợp lệ
  When Nhà đầu tư gửi yêu cầu tạo hoặc cập nhật dữ liệu kèm trường đặc quyền "<forbidden_field>" có giá trị "<injected_value>"
  Then Hệ thống từ chối yêu cầu hoặc bỏ qua hoàn toàn trường "<forbidden_field>"
  And Thuộc tính "<forbidden_field>" của tài khoản trên hệ thống không bị thay đổi

  Examples:
    | forbidden_field | injected_value |
    | role            | ADMIN          |
    | tier            | ULTIMATE       |
    | feeRate         | 0              |
    | status          | APPROVED       |

@regression @security @edge-case @state-concurrency @api @JIRA-{issueKey} @CL-SEC-03 @AC-01
Scenario: Ngăn chặn rút hoặc đặt lệnh trùng vượt sức mua khi gửi đồng thời (TOCTOU)
  Given Tài khoản có sức mua khả dụng chỉ đủ cho đúng 1 lệnh giao dịch
  When Hệ thống nhận đồng thời 2 yêu cầu đặt lệnh giống nhau từ cùng tài khoản
  Then Chỉ duy nhất 1 yêu cầu được hệ thống chấp nhận xử lý
  And Yêu cầu còn lại bị từ chối do không đủ sức mua hoặc trùng khóa idempotency
  And Số dư tài khoản không bị âm sau khi cả 2 yêu cầu hoàn tất
```

### 6.2. WebSocket Security (CSWSH · Topic IDOR · Mid-Session Revoke)

```gherkin
@regression @security @negative @websocket @JIRA-{issueKey} @CL-SEC-04 @AC-02
Scenario: Từ chối kết nối WebSocket từ Origin không nằm trong danh sách cho phép (CSWSH)
  Given Client thiết lập yêu cầu bắt tay WebSocket với Origin không tin cậy
  When Client gửi yêu cầu thiết lập kết nối tới kênh dữ liệu
  Then Máy chủ từ chối bắt tay với mã HTTP "403" và không thiết lập phiên WebSocket

@regression @security @negative @websocket @JIRA-{issueKey} @CL-SEC-05 @AC-02
Scenario Outline: Chặn đăng ký kênh riêng tư của tài khoản khác hoặc kênh vượt phân hạng
  Given Nhà đầu tư A bậc "normal" đã kết nối WebSocket thành công
  When Nhà đầu tư A gửi yêu cầu đăng ký kênh "<channel_case>" với tham số "<target_param>"
  Then Máy chủ trả về lỗi từ chối phân quyền kênh
  And Nhà đầu tư A không nhận được bất kỳ sự kiện nào từ kênh đó

  Examples:
    | channel_case        | target_param      |
    | kênh lệnh riêng tư  | TAI_KHOAN_USER_B  |
    | kênh đặc quyền VIP  | TOP_10_ORDERBOOK  |
    | kênh wildcard cấm   | order_events.*    |

@regression @security @edge-case @websocket @JIRA-{issueKey} @CL-SEC-06 @AC-02
Scenario: Ngắt luồng dữ liệu riêng tư khi phiên đăng nhập bị thu hồi giữa chừng
  Given Nhà đầu tư đã kết nối WebSocket và đang theo dõi kênh lệnh cá nhân
  When Phiên xác thực của nhà đầu tư bị đăng xuất hoặc thu hồi token
  Then Máy chủ chủ động đóng kết nối WebSocket hoặc ngừng đẩy sự kiện riêng tư
```

### 6.3. Web UI Security (XSS · Session/Storage · Client Bypass)

```gherkin
@regression @security @negative @web-ui @JIRA-{issueKey} @CL-SEC-07 @AC-03
Scenario Outline: Ngăn chặn thực thi mã độc XSS tại các trường nhập liệu và tham số URL
  Given Người dùng đã mở trang giao dịch hợp lệ trên trình duyệt
  When Người dùng nhập chuỗi kiểm thử XSS "<xss_payload>" vào trường tìm kiếm hoặc ghi chú và xác nhận
  Then Nội dung được hiển thị dưới dạng văn bản thuần đã mã hóa an toàn
  And Không có mã kịch bản nào được thực thi trên trình duyệt

  Examples:
    | xss_payload                          |
    | <script>window.__xss=1</script>      |
    | <img src=x onerror=window.__xss=1>   |
    | javascript:void(0)                   |

@regression @security @negative @web-ui @JIRA-{issueKey} @CL-SEC-08 @AC-03
Scenario: Bảo đảm vệ sinh phiên đăng nhập, bộ nhớ trình duyệt và chặn truy cập sau khi đăng xuất
  Given Người dùng đã đăng nhập và mở màn hình thông tin tài khoản
  When Người dùng kiểm tra thông tin phiên rồi thực hiện đăng xuất và nhấn quay lại trang trước trên trình duyệt
  Then Cookie phiên có đầy đủ cờ bảo vệ HttpOnly, Secure và SameSite
  And Bộ nhớ trình duyệt và đường dẫn URL không chứa mật khẩu, mã PIN hay mã OTP dạng rõ
  And Sau khi đăng xuất hệ thống không hiển thị dữ liệu nhạy cảm của phiên cũ và yêu cầu đăng nhập lại
```

### 6.4. Mobile App Security (Biometrics · Local Storage · Deep Link · Lifecycle)

```gherkin
@regression @security @negative @mobile @JIRA-{issueKey} @CL-SEC-09 @AC-04
Scenario: Không cho phép vượt màn hình xác thực khi hủy sinh trắc học hoặc sai PIN vượt ngưỡng
  Given Người dùng đang ở màn hình xác thực giao dịch trên ứng dụng di động
  When Người dùng hủy xác thực sinh trắc học hoặc nhập sai mã PIN vượt ngưỡng cho phép
  Then Ứng dụng không thực hiện giao dịch và khóa xác thực tạm thời theo chính sách bảo mật
  And Thông tin mã PIN và token xác thực không xuất hiện dạng rõ trong bộ nhớ đệm hoặc log thiết bị

@regression @security @negative @mobile @JIRA-{issueKey} @CL-SEC-10 @AC-04
Scenario Outline: Xác thực chặt tham số Deep Link và chặn điều hướng WebView ngoài vùng tin cậy
  Given Ứng dụng di động đang chạy ở phiên của Nhà đầu tư A
  When Ứng dụng được mở bằng liên kết sâu chứa tham số không hợp lệ "<malicious_deeplink_case>"
  Then Ứng dụng từ chối xử lý tham số không hợp lệ và không thực hiện giao dịch trái phép

  Examples:
    | malicious_deeplink_case                   |
    | tham chiếu tiểu khoản của người dùng khác |
    | đường dẫn WebView thuộc tên miền lạ       |
    | đường dẫn sử dụng giao thức javascript    |

@regression @security @edge-case @mobile @JIRA-{issueKey} @CL-SEC-11 @AC-04
Scenario: Yêu cầu xác thực lại khi đưa ứng dụng về nền vượt quá thời gian chờ và che màn hình nhạy cảm
  Given Người dùng đang xem màn hình số dư tài khoản trên ứng dụng di động
  When Người dùng chuyển ứng dụng xuống chế độ nền vượt quá thời gian chờ phiên
  Then Nội dung nhạy cảm được che mờ trong trình chuyển đổi ứng dụng
  And Khi mở lại ứng dụng hệ thống yêu cầu xác thực lại trước khi cho thao tác tiếp
```
