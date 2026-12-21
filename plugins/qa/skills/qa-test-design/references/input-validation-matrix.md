# Ma Trận Quy Tắc Validate Đầu Vào Theo Từng Loại Field (API & WebSocket)

> **Mục đích:** Chuẩn hóa và bắt buộc hóa cách thiết kế các kịch bản **Validation / Edge / Boundary / Negative** cho **TỪNG LOẠI INPUT FIELD** trong request REST API, GraphQL và WebSocket message — bảo đảm không bỏ sót trường nào khi sinh `checklist.md`, `{issueKey}.feature` và mã automation `test_*.py`.
>
> **Quy tắc Grounding:** Mọi mã lỗi (`errorCode`), HTTP status (`400`/`422`/`413`/`415`), hoặc giá trị biên nghiệp vụ (`min`/`max`/regex) PHẢI lấy từ `spec/final.md`, OpenAPI/GraphQL schema, hoặc mã nguồn backend thực tế. Nếu spec chưa nêu rõ giới hạn cho một trường, đánh dấu `# NEEDS-SPEC` cho trường đó thay vì tự bịa message lỗi.

---

## 1. Bước Bắt Buộc Trước Khi Viết Checklist: Input Field Inventory

Trước khi viết mục Checklist hay Scenario Gherkin cho bất kỳ endpoint API hoặc kênh WebSocket nào, QA **BẮT BUỘC** lập bảng **Input Field Inventory** ở đầu `checklist.md` (liệt kê 100% trường đầu vào từ Spec/Schema):

```markdown
## Input Field Inventory (API / WS Request Schema)

| # | Field | Vị trí | Kiểu dữ liệu | Required | Ràng buộc (Min/Max/Regex/Enum/Scale) | Quy tắc liên trường (Cross-Field) |
|---|---|---|---|---|---|---|
| 1 | `accountNo` | body | Identifier | Có | `^\d{10}$`, thuộc sở hữu token | Khớp quyền tiểu khoản 1/6 |
| 2 | `symbol` | body | Identifier (CK) | Có | 3–10 ký tự in hoa, tồn tại sàn | Quyết định biên độ giá & bước lô |
| 3 | `side` | body | Enum | Có | `BUY \| SELL` | `SELL` kiểm tra sức bán cổ phiếu |
| 4 | `orderType` | body | Enum | Có | `LO \| ATO \| ATC \| MP \| MTL` | `LO` bắt buộc `price`; `MP/ATO/ATC` bỏ qua/cấm `price` |
| 5 | `quantity` | body | Integer | Có | `min=100`, `max=500000`, chia hết `100` | Thay đổi theo sàn HOSE/HNX/UPCoM |
| 6 | `price` | body | Decimal (Price) | Điều kiện | `[floor, ceiling]`, chia hết `tick_size` | Bắt buộc khi `orderType=LO` |
| 7 | `fromDate` | query | Date (ISO-8601) | Không | `YYYY-MM-DD`, mặc định T-30 | `fromDate <= toDate`, tối đa 90 ngày |
```

> ⚠️ **Cổng chống bỏ sót:** 100% trường có trong bảng `Input Field Inventory` phải ánh xạ sang tối thiểu **1 nhóm test validation** (`@validation @negative` / `@edge-case` / `@boundary`) trong `checklist.md` và `{issueKey}.feature`.

---

## 2. Quy Tắc Chung Cho Mọi Field (Baseline Matrix)

Áp dụng trước khi đi vào từng kiểu dữ liệu cụ thể:

| Trạng thái trường | Kịch bản bắt buộc | Kỳ vọng chuẩn (theo Spec) |
|---|---|---|
| **Required (`required: true`)** | (1) Bỏ hẳn key khỏi payload/query (**Omitted**)<br>(2) Gửi giá trị **`null`**<br>(3) Gửi giá trị rỗng (`""` / `[]` / `{}`) | `400`/`422` + mã lỗi chỉ rõ tên trường bị thiếu (không trả `500`) |
| **Optional (`required: false`)** | (1) Bỏ hẳn key → kiểm tra **giá trị mặc định (default value)**<br>(2) Gửi **`null`** → chấp nhận dùng default hoặc từ chối rõ ràng theo spec<br>(3) Gửi giá trị sai kiểu / vượt biên | (1) `200`/`201` áp đúng default;<br>(3) `400`/`422` (không âm thầm bỏ qua lỗi sai kiểu) |
| **Type Confusion (Nhầm kiểu JSON)** | Gửi kiểu sai: số thay chuỗi, chuỗi số `"100"` thay int, `true`/`false` thay int, `{}`/`[]` thay primitive | `400`/`422` Type Mismatch (đặc biệt cảnh giác JSON `boolean` khi backend là Python vì `isinstance(True, int)` là `True`) |
| **Duplicate / Unknown Field** | (1) Gửi thêm trường lạ không có trong schema (`"unknownField": "x"`)<br>(2) Gửi trường nhạy cảm bị cấm (**Mass Assignment**: `role`, `status`, `isAdmin`, `feeRate`, `balance`) | (1) Từ chối (`400`) nếu strict schema hoặc bỏ qua an toàn;<br>(2) **TUYỆT ĐỐI KHÔNG** ghi đè thuộc tính nhạy cảm |

---

## 3. Ma Trận Quy Tắc Chi Tiết Theo 14 Loại Input Field (API & WS)

### Loại 1: `String` (Free-text, Tên, Ghi chú, Mô tả, Từ khóa tìm kiếm)
- **Độ dài (BVA 3 giá trị):** `""` (empty), `"   "` (chỉ khoảng trắng), `minLength - 1`, `minLength`, `maxLength`, `maxLength + 1`, chuỗi cực dài (VD: `10,000` ký tự — chống DoS/buffer).
- **Khoảng trắng & Chuẩn hóa:** Leading/trailing spaces (`"  abc  "`), tab/newline (`"a\tb\nc"`), nhiều khoảng trắng liên tiếp.
- **Unicode & Ký tự đặc biệt:** Tiếng Việt có dấu (`"Nguyễn Văn Ánh"`), Emoji (`"📈🚀"`), ký tự điều khiển / Null-byte (`"abc\u0000def"`), RTL override (`"\u202E"`), ký tự zero-width (`"\u200B"`).
- **An ninh / Injection (`@security`):** HTML/XSS (`"<script>alert(1)</script>"`, `"<img src=x onerror=alert(1)>"`), SQLi (`"' OR '1'='1' --"`, `"'; DROP TABLE orders;--"`), NoSQLi (`{"$ne": null}`), CRLF Header Injection (`"test\r\nX-Injected: true"`).
- **Type Confusion:** Gửi `12345`, `true`, `[]`, `{}`.

### Loại 2: `Identifier / Code / Symbol / UUID / AccountNo / OrderId`
- **Định dạng (Pattern/Regex):** Đúng chuẩn (VD: UUID v4, mã CK `VNM`/`41I1G9000`, tiểu khoản `0001170086`), sai độ dài (`min - 1`, `max + 1`), sai ký tự (`"VN@M"`, `"123-abc!"`, chứa khoảng trắng `" VNM "`).
- **Phân biệt hoa/thường:** Chữ thường (`"vnm"`), chữ hỗn hợp (`"VnM"`) — kiểm tra hệ thống chuẩn hóa hay từ chối theo spec.
- **Tồn tại & Quyền sở hữu:**
  - ID không tồn tại (`"9999999999"`, `"00000000-0000-0000-0000-000000000000"`, `"ZZZZZ"`) → `404` / lỗi nghiệp vụ `NOT_FOUND` (KHÔNG `500`).
  - ID thuộc người dùng / tiểu khoản khác (**IDOR / BOLA** — `@security`) → `403` / `404`.
- **Path / Query Injection:** Path traversal (`"../admin"`, `"%2e%2e%2f"`), ký tự phân tách URL (`"id/extra"`, `"id?x=1"`).

### Loại 3: `Integer / Whole Number` (Khối lượng, Lô, Số lượng, Count, ID số)
- **Biên số học (BVA):** `0`, `-1`, `min - 1`, `min`, `max`, `max + 1`.
- **Tràn số (Overflow / Underflow):** `2147483648` (`INT32_MAX + 1`), `-2147483649`, `9223372036854775808` (`INT64_MAX + 1`).
- **Bước nhảy / Chia hết (Step / Lot Size — Chứng khoán):** `lot_size - 1` (`99`), `lot_size` (`100`), `lot_size + 1` (`101`), `VUOT_HAN_MUC_SAN` (VD: `500,001` trên HOSE).
- **Sai kiểu / Type Confusion:** Số thập phân (`100.5`, `100.0`), chuỗi số (`"100"`), chuỗi không phải số (`"abc"`), ký hiệu khoa học (`"1e5"`), `boolean` (`true`/`false`), `NaN`/`Infinity`.

### Loại 4: `Decimal / Float / Monetary / Price / Rate / Percentage`
- **Biên giá trị (BVA):** `0`, `-0.01`, `min - tick`, `min`, `max`, `max + tick`.
- **Chứng khoán (JIT `price_type`):** `UNDER_FLOOR_1_TICK`, `AT_FLOOR`, `AT_REF`, `AT_CEILING`, `OVER_CEILING_1_TICK`, và **sai bước giá (`tick_size`)** (VD: HOSE giá `< 10,000` bước `10`; `10,000–49,950` bước `50`; `>= 50,000` bước `100` — xem [securities-domain-rules.md](../../../../../references/securities-domain-rules.md)).
- **Precision & Scale (Độ chính xác thập phân):**
  - Đúng số chữ số thập phân tối đa (VD: `12.34` với scale 2).
  - Vượt số chữ số thập phân cho phép (VD: `12.345` hoặc `0.0000001`).
  - **Floating-point Trap:** Giá trị nhạy làm tròn (`0.1 + 0.2`, `19.99 * 100`) — xác nhận backend dùng `Decimal`/`BigNumber`, không sai lệch 1 đồng.
- **Đặc biệt & Type Confusion:** Chuỗi số (`"25000.5"`), số có dấu phẩy (`"25,000"`), `NaN`, `Infinity`, `-Infinity`, scientific notation (`1e-10`, `1e308`), số rất lớn (`999999999999999.99`), `boolean`.

### Loại 5: `Boolean` (`isMargin`, `autoRenew`, `includeHistory`, ...)
- **Giá trị hợp lệ:** `true`, `false` (Symmetric Coverage — kiểm tra cả 2 nhánh logic!).
- **Thiếu / Null:** Omitted (xác minh default value), `null`.
- **Type Confusion:** Chuỗi `"true"`, `"false"`, `"1"`, `"yes"`, `""`; số nguyên `1`, `0`, `2`; mảng `[]`; object `{}`.

### Loại 6: `Enum / Constant / Closed Set` (`side`, `orderType`, `exchange`, `status`, `channel`, `action`)
- **Symmetric Coverage:** Phủ **100% giá trị hợp lệ** trong danh sách đóng bằng `Scenario Outline`.
- **Giá trị ngoài danh sách:** `"UNKNOWN_VALUE"`, `"INVALID"`, chuỗi rỗng `""`, `null`, khoảng trắng `" BUY "`.
- **Phân biệt hoa/thường:** `"buy"` khi spec yêu cầu `"BUY"`.
- **Sai kiểu:** Số `0`/`1`, `true`, `[]`.
- **Ngữ cảnh nghiệp vụ (Contextual Enum):** Giá trị thuộc enum nhưng **cấm trong ngữ cảnh hiện tại** (VD: `orderType = MTL` cho mã thuộc diện cảnh báo/kiểm soát; `ATO` trên sàn HNX/UPCoM; chuyển trạng thái ngược vòng đời).

### Loại 7: `Date / DateTime / Timestamp / Date Range`
- **Định dạng (Format):** Chuẩn ISO-8601 (`YYYY-MM-DD`, `YYYY-MM-DDTHH:mm:ss+07:00`, `Z`), sai định dạng (`DD/MM/YYYY`, `MM-DD-YYYY`, `"2026/02/01"`, `"not-a-date"`).
- **Ngày không tồn tại & Năm nhuận:** `2026-02-30`, `2026-04-31`, `2026-13-01`, `2026-00-10`, năm không nhuận `2025-02-29` (❌) vs năm nhuận `2024-02-29` (✅).
- **Timezone & Timestamp:**
  - Chênh lệch múi giờ `UTC` vs `UTC+7` (`+07:00`) sát ranh giới nửa đêm `23:59:59+07:00` / `00:00:00+07:00`.
  - Unix timestamp: `0`, số âm `-1`, nhầm đơn vị giây (`10 chữ số`) với mili-giây (`13 chữ số`), tương lai cực xa (`9999-12-31`).
- **Biên thời gian nghiệp vụ:** Quá khứ vượt hạn lưu trữ, ngày tương lai (khi không cho phép), ngày nghỉ lễ/cuối tuần hoặc ngoài giờ giao dịch.
- **Cross-Field Range (`fromDate` & `toDate`):**
  - `fromDate > toDate` → ❌ từ chối `400`.
  - `fromDate == toDate` → ✅ chấp nhận (biên 1 ngày).
  - `(toDate - fromDate) == maxRangeDays` (✅ `TAI_HAN_MUC`) vs `maxRangeDays + 1` (❌ `VUOT_HAN_MUC`).
  - Chỉ truyền `fromDate` thiếu `toDate` và ngược lại.

### Loại 8: `Array / List / Batch` (`symbols[]`, `orderIds[]`, `items[]`)
- **Kích thước mảng (BVA):** `[]` (rỗng), `1` phần tử (`minItems`), đúng `maxItems` (`TAI_HAN_MUC`), `maxItems + 1` (`VUOT_HAN_MUC`), mảng cực lớn (chống DoS).
- **Chất lượng phần tử bên trong:**
  - Phần tử trùng lặp (`["VNM", "VNM"]`) — kiểm tra dedupe hay báo lỗi theo spec.
  - Phần tử `null` (`["VNM", null]`), chuỗi rỗng (`[""]`), hoặc sai kiểu (`[123, {}]`).
  - **Hỗn hợp hợp lệ + không hợp lệ (Partial/Atomic Batch):** `[valid_item, invalid_item]` → xác minh hệ thống rollback toàn bộ (atomic) hay trả `207 Multi-Status`/partial error đúng đặc tả.
- **Type Confusion:** Gửi giá trị đơn `"VNM"` hoặc object `{}` thay vì mảng `["VNM"]`.

### Loại 9: `Nested Object / JSON Payload / Filter / Metadata`
- **Cấu trúc JSON:** Body rỗng hoàn toàn, `{}` (empty object), JSON vỡ cú pháp (thiếu dấu `}`, trailing comma `{ "a": 1, }`), gửi `[]` hoặc string thay vì `{}`.
- **Nested Required / Boundary:** Áp dụng đệ quy Luật Loại 1–8 cho mọi trường bên trong object con (`buyer.accountNo`, `filter.priceRange.min`).
- **Extra / Unknown & Security Fields:**
  - Trường lạ ngoài schema (`"extraField": 1`).
  - **Mass Assignment (`@security`):** Tiêm trường đặc quyền (`"role": "ADMIN"`, `"tier": "ULTIMATE"`, `"status": "APPROVED"`, `"fee": 0`).
  - **Prototype Pollution (`@security`):** `"__proto__"`, `"constructor"`, `"prototype"`.
- **Deep Nesting & Payload Size:** JSON lồng sâu bất thường (> 20 tầng) hoặc vượt giới hạn kích thước request → từ chối `400`/`413` (không treo CPU/OOM).

### Loại 10: `Format-Specific` (Email, Phone, URL, IP, File Upload / Base64)
- **Email:** Thiếu `@`, thiếu domain (`a@`), hai dấu `@` (`a@@b.com`), khoảng trắng, không có TLD, quá `254` ký tự, CRLF injection (`a@b.com\r\nBcc:evil@x.com`).
- **Số điện thoại (VN / E.164):** Thiếu/thừa chữ số (`9` hoặc `12` số cho SĐT VN), đầu số không tồn tại (`0001234567`), chứa chữ/ký tự đặc biệt (`090abc1234`), biến thể `+84` vs `0`.
- **URL / Callback / Redirect (`@security`):**
  - Định dạng sai, quá dài.
  - **Scheme độc hại:** `javascript:alert(1)`, `data:text/html,...`, `file:///etc/passwd`, `ftp://...`.
  - **SSRF:** `http://127.0.0.1`, `http://localhost`, `http://[::1]`, `http://169.254.169.254/latest/meta-data/`, IP nội bộ `10.0.0.1`, `192.168.1.1`.
  - **Open Redirect:** `//evil.com`, `https://trusted.com@evil.com`.
- **File Upload / Base64:**
  - File `0 byte`, đúng `maxSize` (`TAI_HAN_MUC`), vượt `maxSize + 1` (`VUOT_HAN_MUC` → `413`).
  - Extension cấm (`.exe`, `.sh`, `.svg`, `.html`), double extension (`avatar.jpg.php`), **MIME spoofing** (header `image/png` nhưng magic bytes là script/text).
  - Filename chứa Path Traversal (`../../etc/passwd`, `..\boot.ini`) hoặc null byte.
  - Chuỗi Base64 hỏng padding, ký tự ngoài alphabet, giải mã ra kích thước vượt ngưỡng (zip/base64 bomb).

### Loại 11: `Pagination / Sorting / Search Query Params`
- **`page` / `offset`:** `0`, `-1`, trang vượt tổng số trang (`page = 999999` → trả `[]` + `200`, không `500`), sai kiểu `"abc"`.
- **`limit` / `pageSize`:** `0`, `-1`, `1`, đúng `MAX_LIMIT` (`TAI_HAN_MUC`), vượt `MAX_LIMIT + 1` (`VUOT_HAN_MUC` → `400` hoặc clamp về `MAX_LIMIT` theo spec, chống DoS over-fetching).
- **`cursor`:** Cursor rỗng, sai Base64/format, cursor bị chỉnh sửa chữ ký, cursor đã hết hạn.
- **`sortBy` / `sortOrder`:**
  - `sortBy` không nằm trong allowlist cột cho phép, hoặc chứa SQLi (`"created_at; DROP TABLE users--"`, `"price ASC, (SELECT 1)"`).
  - `sortOrder` ngoài `ASC`/`DESC` (VD: `"UP"`, `""`, `123`).
- **Search query `q`:** Rỗng, chỉ khoảng trắng, ký tự wildcard SQL/Regex (`"%"`, `"_"`, `"*"`, `".*"`, `"(a+)+$"` — ReDoS), chuỗi quá dài.

### Loại 12: `Headers / Auth / Content-Type / Idempotency / HTTP Method`
- **Auth Headers (`Authorization`, `x-api-key`, `signature`, `timestamp`):** Thiếu header, rỗng, format sai (thiếu prefix `Bearer `), token/key sai, token hết hạn, token đã thu hồi (sau logout), chữ ký HMAC bị sửa payload, `timestamp` quá lệch cửa sổ chống replay.
- **Content-Type & Accept:** Thiếu `Content-Type`, gửi `text/plain` hoặc `application/xml` cho JSON API → `415 Unsupported Media Type`; `Accept` không hỗ trợ → `406`.
- **Idempotency-Key (API tạo lệnh/chuyển tiền):**
  - Thiếu key (nếu bắt buộc) → `400`.
  - Key rỗng / quá dài / sai định dạng UUID.
  - Gửi trùng key với **cùng payload** → trả kết quả idempotent (không tạo 2 giao dịch).
  - Gửi trùng key với **payload khác** → từ chối `409 Conflict` / `422`.
- **HTTP Method & Routing:** Gọi sai method (`GET` lên endpoint `POST`, `DELETE` không được phép) → `405 Method Not Allowed`; sai đường dẫn → `404`.

### Loại 13: `WebSocket Frame & Message Fields` (Client → Server)
Áp dụng cho mọi message JSON / MsgPack / Binary client gửi lên kênh WS:
- **`action` / `op` / `type`:** Thiếu trường, rỗng, action lạ (`"DROP_ALL"`), sai chữ hoa/thường.
- **`channel` / `topic` / `topics[]`:**
  - Thiếu/rỗng, kênh không tồn tại, vượt hạn mức số kênh/mã (`VUOT_HAN_MUC` → `TIER_QUOTA_EXCEEDED`).
  - **Wildcard trái phép (`@security`):** `"*"`, `"#"`, `"order_events.*"`, `"tick.*"` (nếu không cho phép).
  - **Sai quyền theo Tier (`@security`):** Tài khoản `normal` subscribe kênh đặc quyền `vip`/`ultimate`.
- **`accountNo` / `userId` trong WS Subscribe (`@security`):** Truyền `accountNo` của người dùng khác → phải từ chối (`403`/`UNAUTHORIZED_TOPIC`) và **không đẩy event chéo**.
- **Định dạng Frame & Thứ tự Giao thức:**
  - Gửi non-JSON / JSON cắt ngang / MsgPack corrupt / binary frame lên kênh text → server trả error frame rõ ràng (KHÔNG ngắt crash server).
  - Frame vượt `maxFrameSize` → server từ chối hoặc đóng socket với close code `1009` (Message Too Big).
  - Gửi `subscribe` hoặc command **trước khi hoàn tất auth handshake** → từ chối.
  - Duplicate subscribe cùng kênh (idempotent) và `unsubscribe` kênh chưa từng đăng ký (không lỗi 500).
  - Burst gửi message vượt ngưỡng (`VUOT_NGUONG`) → `RATE_LIMIT_EXCEEDED` + `retry_after`; spam cực hạn → server đóng kết nối.

### Loại 14: `Cross-Field & Conditional Validation` (Liên trường & Ngữ cảnh)
Những lỗi nghiêm trọng nhất thường không nằm ở 1 trường đơn lẻ mà ở **mối quan hệ giữa ≥ 2 trường**:
- **Required-if (Bắt buộc có điều kiện):** VD: `orderType = LO` → bắt buộc `price`; `paymentMethod = BANK` → bắt buộc `bankAccountNo`.
- **Forbidden-if / Mutually Exclusive (Xung đột):** Truyền đồng thời 2 trường loại trừ nhau (VD: vừa `offset` vừa `cursor`; vừa `orderType = MP` vừa `price != 0` nếu spec cấm).
- **So sánh tương đối (Relational):** `fromDate <= toDate`, `minPrice <= maxPrice`, `stopPrice` vs `limitPrice` (theo chiều Mua/Bán), `newQuantity > filledQuantity` khi sửa lệnh (`newQuantity == filledQuantity` → ❌ từ chối; `filledQuantity + 1` → ✅ chấp nhận).
- **Trạng thái đối tượng (State-dependent):** Hủy/sửa lệnh đang ở trạng thái `Filled`/`Cancelled`/`Rejected`; đặt lệnh ngoài khung giờ phiên hợp lệ.

---

## 4. Quy Tắc Đóng Gói Vào Checklist, Gherkin & Pytest (Chống Phình File, Phủ 100%)

Để phủ đủ 14 nhóm trên mà file `.feature` vẫn gọn, đọc mượt và ánh xạ 1-1 sang `test_*.py`:

1. **Trong `checklist.md`:**
   - Lập bảng **Input Field Inventory** ở đầu file.
   - Gom item theo nhóm `[P0]` (Required/Auth/Tiền/Cross-Field/Security) và `[P1]` (Format/Boundary/Type Confusion/Optional).
   - Mỗi item gắn `@CL-xxx` và `@AC-x.y` tương ứng.
2. **Trong `{issueKey}.feature`:**
   - **Dùng `Scenario Outline` + `Examples` theo từng nhóm trường / từng loại lỗi** (tách rõ bảng `Examples` cho: *(a) Thiếu/Null trường bắt buộc*, *(b) Sai kiểu & Format*, *(c) Giá trị biên BVA & Cross-Field*, *(d) Injection & Mass Assignment*).
   - Gắn đầy đủ tags: `@validation @negative` (hoặc `@validation @boundary` / `@validation @edge-case` / `@security`), `@CL-xxx`, `@AC-x.y`, `@api` hoặc `@websocket`.
   - Mỗi bảng `Examples` của `@validation` **tối thiểu ≥ 2 dòng kiểm thử thực chất** (khuyến nghị phủ đủ các lớp tương đương âm của trường đó).
3. **Trong `test_*.py` (`qa-auto-design`):**
   - Mỗi `Scenario Outline` `@validation` ánh xạ 1-1 sang `@pytest.mark.parametrize(..., ids=...)` kèm `@pytest.mark.validation` và `@pytest.mark.negative` (hoặc `@pytest.mark.edge_case`).
   - **CẤM gộp nhiều trường sai vào 1 request** khi test validation đơn trường (ví dụ: gửi vừa thiếu `symbol` vừa âm `quantity` sẽ che khuất lỗi của trường thứ 2 — mỗi test case chỉ làm hỏng **đúng 1 trường** trên nền payload hợp lệ, trừ nhóm Cross-Field!).
   - Bắt buộc assert đủ: `status_code`, cấu trúc error schema, `errorCode`/`message` khớp spec, và **không rò rỉ stack trace / câu SQL / dữ liệu nội bộ**.
