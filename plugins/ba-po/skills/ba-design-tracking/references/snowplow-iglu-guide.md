# Hướng Dẫn Thiết Kế Client Tracking Theo Chuẩn Snowplow & Iglu (`io_encapital_abc_xyz`)

Tài liệu tham chiếu dùng chung cho `ba-design-tracking`, `ba-spec`, `ba-refine` và `qa-test-design`.

---

## 1. Quy Tắc Nhận Diện Task Tracking (Title Trigger Rule)

Mặc định **SKIP 100%** để tránh làm nặng các task nghiệp vụ thông thường. Chỉ kích hoạt khi **tiêu đề task** (Jira Summary / Confluence Title) chứa ít nhất 1 từ khóa sau (không phân biệt hoa/thường, có dấu/không dấu):

| Nhóm từ khóa | Ví dụ khớp |
|---|---|
| Tiếng Anh | `tracking`, `event tracking`, `user tracking`, `client tracking`, `snowplow`, `iglu` |
| Tiếng Việt | `theo dõi thao tác`, `lấy dữ liệu thao tác`, `ghi nhận thao tác`, `log thao tác`, `đo lường thao tác` |

- **Ví dụ KÍCH HOẠT:** `[APP] Tracking thao tác đặt lệnh nhanh`, `[WEB] Theo dõi thao tác người dùng tại màn hình Bảng giá`, `Lấy dữ liệu thao tác mở tài khoản eKYC`.
- **Ví dụ BỎ QUA (SKIP):** `[APP] Đặt lệnh mua cổ phiếu lô lẻ`, `[WEB] Sửa lỗi hiển thị giá trần sàn HOSE`.

---

## 2. Quy Ước Đặt Tên Snowplow & Iglu Schema

Hệ thống tracking sử dụng **Snowplow** với chuẩn tự mô tả **Iglu JSON Schema**:

| Thành phần | Quy ước chuẩn | Ví dụ hợp lệ | Ví dụ KHÔNG hợp lệ |
|---|---|---|---|
| **Vendor** | `io.encapital` | `io.encapital` | `com.company`, `encapital` |
| **Event / Schema Name** | `io_encapital_<module>_<action>` (`snake_case`, chữ thường + số + `_`, tối thiểu 2 phân đoạn sau `io_encapital_`) | `io_encapital_order_submit`, `io_encapital_market_symbol_click`, `io_encapital_ekyc_step_view` | `OrderSubmit`, `io.encapital.order`, `order_submit`, `io_encapital_click` (thiếu module) |
| **Iglu Schema URI** | `iglu:io.encapital/<module>_<action>/jsonschema/<M-R-A>` | `iglu:io.encapital/order_submit/jsonschema/1-0-0` | `iglu:io.encapital/order_submit/1.0.0` |
| **Event Type** | `self_describing_event` (unstruct event) + optional `contexts` | `self_describing_event` | — |

### Quy tắc SchemaVer (`MODEL-REVISION-ADDITION`)
- **`1-0-0`**: Tạo schema mới hoàn toàn.
- **`1-0-1` (Addition)**: Thêm field mới tùy chọn (`required: false`) hoặc mở rộng tập `enum` — tương thích ngược.
- **`1-1-0` (Revision)**: Sửa đổi tương thích một phần (có thể ảnh hưởng dữ liệu lịch sử).
- **`2-0-0` (Model)**: Thay đổi phá vỡ (xóa field, đổi kiểu dữ liệu, đổi field optional thành required).

---

## 3. Phân Loại 5 Trigger Chuẩn Trên App / Web

| `triggerType` | Ý nghĩa | Thời điểm bắn chuẩn | Lưu ý chống trùng (`dedupeRule`) |
|---|---|---|---|
| `screen_view` | Mở màn hình (App) / truy cập trang hoặc chuyển tab (Web) | Khi màn hình/tab render hoàn tất và hiển thị nội dung chính | Không bắn lại khi chỉ re-render state nhỏ hoặc xoay màn hình |
| `click` | Người dùng chạm/click nút, CTA, banner, item | Ngay tại thời điểm user click phần tử hợp lệ | Debounce thao tác double-tap/spam click |
| `form_submit` | Gửi biểu mẫu sau khi vượt qua client-side validation | Khi form pass validation và bắt đầu gửi request | Nếu validation client fail → **KHÔNG** bắn event submit thành công |
| `api_result` | Kết quả xử lý từ Backend (thành công hoặc lỗi) | Sau khi nhận response từ BE (200/4xx/5xx/timeout) | 1 lần duy nhất cho 1 kết quả giao dịch |
| `impression` | Hiển thị popup, modal, bottom sheet, banner cảnh báo | Khi component hiển thị rõ trên viewport | Chỉ bắn 1 lần mỗi phiên hiển thị popup |

---

## 4. Chống Snowplow Bad Rows & Bảo Mật PII

### 4.1. Phòng chống Snowplow Bad Rows
Snowplow Enrich sẽ từ chối (đẩy vào **Bad Rows**) nếu payload vi phạm Iglu JSON Schema. Khi thiết kế `params` trong `tracking-plan.json`, bắt buộc chốt rõ:
- `type`: Chỉ dùng kiểu JSON Schema hợp lệ (`string`, `integer`, `number`, `boolean`, `array`, `object`).
- `required`: `true` hoặc `false`.
- `nullable`: Chỉ rõ trường có được gửi `null` hay không (nếu `nullable: false` và `required: false`, client phải bỏ key thay vì gửi `null`).
- `enum` / `maxLength`: Ghi rõ tập giá trị hợp lệ (VD: `["BUY", "SELL"]`, `["HOSE", "HNX", "UPCOM"]`) và độ dài tối đa cho chuỗi tự do.

### 4.2. Danh sách trường PII bị cấm gửi Plaintext
TUYỆT ĐỐI KHÔNG đưa các trường sau vào payload Snowplow ở dạng plaintext (nếu bắt buộc định danh phải hash 1 chiều và gắn `piiMasked: true`):
- `pin`, `otp`, `smart_otp`, `password`, `passcode`
- `cccd`, `cmnd`, `id_card`, `passport_number`
- `access_token`, `refresh_token`, `jwt`, `secret_key`, `api_key`, `cvv`

---

## 5. Ranh Giới Hiển Thị Giữa `ba-refine` và `ba-spec`

| Skill | Nội dung trong Markdown Spec | File tách riêng `spec/tracking-plan.json` |
|---|---|---|
| **`ba-refine`** | Chỉ ghi phần **thuần nghiệp vụ** trong `## ☀️ Success Criteria & Tracking` của `refined.md` (giữ nguyên tắc Zero Technical Noise khi push Jira, không nhúng JSON Schema). | ✅ Xuất đầy đủ Iglu Schema `io_encapital_*` để bàn giao DEV/QA. |
| **`ba-spec`** | Ghi bảng tóm tắt `TRK-xx` (Event Name `io_encapital_*`, Trigger, Params chính, Linked AC) tại **Mục 8.3** và AC Tracking tại **Mục 9** của `spec/final.md`. | ✅ Xuất đầy đủ Iglu Schema `io_encapital_*` + cập nhật `testability-manifest.json`. |
