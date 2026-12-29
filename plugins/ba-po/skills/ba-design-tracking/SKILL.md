---
name: ba-design-tracking
description: "Thiết kế kế hoạch theo dõi thao tác người dùng (Client Tracking Plan) trên App/Web theo chuẩn Snowplow & Iglu Schema (io_encapital_abc_xyz), xuất file tách riêng spec/tracking-plan.json và kiểm định chống Bad Rows / rò rỉ PII. Dùng khi tiêu đề task có từ khóa tracking, theo dõi thao tác, lấy dữ liệu thao tác, snowplow, iglu hoặc khi cần thiết kế riêng kế hoạch tracking client."
metadata:
  version: "1.0.0"
  short-description: "Thiết kế Client Tracking Plan chuẩn Snowplow/Iglu (io_encapital_abc_xyz)..."
---

# ba-design-tracking

> 🛡️ **Grounding (grounding-contract):** Mọi tên sự kiện Snowplow (`io_encapital_*`), Iglu URI, tham số payload và điều kiện kích hoạt BẮT BUỘC bám sát yêu cầu Jira/Confluence, UI Flow hoặc Iglu registry hiện hữu. Thiếu thông tin thì hỏi qua `ba-interview-me` hoặc gắn `# NEEDS-SPEC`, **KHÔNG tự bịa schema/enum**. Chỉ báo hoàn thành khi `spec/tracking-plan.json` tồn tại và `validate-tracking-plan.js` trả về exit code 0.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop khi chạy độc lập (khi được ủy quyền từ `ba-spec`/`ba-refine`, trả kết quả về skill cha) · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** `issueKey`, tiêu đề task (Jira summary / Confluence title), phạm vi nền tảng (`WEB`, `IOS`, `ANDROID`), và User Flow / AC từ Jira hoặc `spec/final.md` / `spec/refined-draft.md`.
- **Bằng chứng hoàn thành:** File tách riêng `workspace/issues/{issueKey}/spec/tracking-plan.json` tồn tại, pass `validate-tracking-plan.js` (exit code 0), và đã cập nhật block `tracking` trong `workspace/issues/{issueKey}/spec/testability-manifest.json` (nếu có).

## Tổng quan (Overview)

Thiết kế Client Tracking Plan cho Web/Mobile App theo chuẩn **Snowplow + Iglu JSON Schema (`io_encapital_abc_xyz`)** nhằm giúp DEV triển khai đúng schema (không rơi vào Snowplow Bad Rows, không rò rỉ PII) và giúp QA kiểm thử tự động 100% điểm chạm thao tác qua `QA-PROFILE-TRACKING`.

## Khi nào sử dụng (When to Use)

- **Kích hoạt tự động từ `ba-spec` / `ba-refine` (Title Trigger Gate):** Khi **tiêu đề task** (không phân biệt hoa/thường, có dấu/không dấu) chứa ít nhất 1 từ khóa: `tracking`, `theo dõi thao tác`, `lấy dữ liệu thao tác`, `ghi nhận thao tác`, `log thao tác`, `đo lường thao tác`, `snowplow`, `iglu`, `event tracking`, `user tracking`.
- **Gọi độc lập:** Khi người dùng gọi trực tiếp `/ba-design-tracking {issueKey}` để tạo mới hoặc bổ sung kế hoạch tracking cho task đã có spec.

**Khi KHÔNG sử dụng:**
- Tiêu đề task **KHÔNG** chứa các từ khóa tracking nêu trên khi chạy qua `ba-spec` hoặc `ba-refine` → **MẶC ĐỊNH SKIP 100%** (không hỏi interview về tracking, không tạo `spec/tracking-plan.json`, không bật `QA-PROFILE-TRACKING`).
- Task thuần Backend/DB không có tương tác hoặc bắn event từ phía client.

## Chuẩn Snowplow & Iglu Schema Bắt Buộc

Xem chi tiết tại [snowplow-iglu-guide.md](references/snowplow-iglu-guide.md). 4 quy tắc bất biến:
1. **Quy ước đặt tên Event / Entity:** `io_encapital_<module>_<action>` (dạng `io_encapital_abc_xyz`, chữ thường `a-z`, số `0-9`, `_`, tối thiểu 2 phân đoạn sau `io_encapital_`).
2. **Định dạng Iglu Schema URI:** `iglu:io.encapital/<module>_<action>/jsonschema/<M-R-A>` (mặc định `1-0-0` cho schema mới; tăng SchemaVer khi sửa schema cũ).
3. **Chống Snowplow Bad Rows:** Mọi trường trong `params` phải khai báo rõ kiểu JSON Schema (`string`, `integer`, `number`, `boolean`, `array`, `object`), `required` (`true`/`false`), và ràng buộc (`enum`, `nullable`, `maxLength`).
4. **Cấm rò rỉ PII:** Tuyệt đối cấm gửi plaintext `pin`, `otp`, `password`, `cccd`, `id_card`, `access_token`, `refresh_token`, `secret_key`, `cvv` trong cả `params` lẫn `commonContexts`.

## Quy Trình 4 Bước Thực Thi

1. **Kiểm Tra Trigger & Grounding:** Kiểm tra Title Trigger Gate (skip ngay nếu gọi từ `ba-spec`/`ba-refine` mà không khớp). Quét Jira/Confluence/Figma/codebase client để lấy danh sách event `io_encapital_*` và SchemaVer hiện hữu.
2. **Ánh Xạ User Flow → Điểm Chạm Tracking (`TRK-xx`):** Rà soát đủ 5 loại trigger (`screen_view`, `click`, `form_submit`, `api_result`, `impression`), gán mã `TRK-01`, `TRK-02`... nối trực tiếp vào `linkedAC` (`AC-x.y`).
3. **Phát Hiện Gap & Phỏng Vấn (`ba-interview-me`):** Hỏi làm rõ nếu thiếu tên schema `io_encapital_*`, thời điểm bắn, quy tắc chống trùng (`dedupeRule`), điều kiện không bắn (`nonFireConditions`) hoặc tập `enum`; chưa chốt được thì ghi `# NEEDS-SPEC`.
4. **Xuất `spec/tracking-plan.json`, Kiểm Định & Đồng Bộ Handoff:**
   - Xuất `workspace/issues/{issueKey}/spec/tracking-plan.json` theo [tracking-plan-template.json](assets/tracking-plan-template.json) và chạy Hard Gate:
     ```bash
     node ${AGENT_SKILLS_HOME:-.}/plugins/ba-po/skills/ba-design-tracking/assets/validate-tracking-plan.js \
       "workspace/issues/{issueKey}/spec/tracking-plan.json"
     ```
   - Đồng bộ `ba-spec` (chèn bảng `TRK-xx` vào Mục 8.3 & AC Tracking vào Mục 9 của `spec/final.md`) hoặc `ba-refine` (chỉ ghi phần nghiệp vụ vào `## ☀️ Success Criteria & Tracking` của `refined.md` giữ Zero Technical Noise; giữ Iglu JSON tách riêng trong `spec/tracking-plan.json`). Cập nhật block `tracking` vào `spec/testability-manifest.json`.

## Tài Nguyên Mở Rộng
- [snowplow-iglu-guide.md](references/snowplow-iglu-guide.md) · [tracking-plan-template.json](assets/tracking-plan-template.json) · [validate-tracking-plan.js](assets/validate-tracking-plan.js)
- [data-analytics-guidelines.md](../../../../references/data-analytics-guidelines.md) — Cẩm nang đầy đủ về thuật ngữ dữ liệu, thiết kế metric/KR, Probe Analysis, A/B test và chọn biểu đồ (đọc on-demand khi cần phần phân tích/KPI).

## Những lời Biện minh Thường gặp (Common Rationalizations)

| Biện minh | Thực tế |
|---|---|
| "Task thường cũng tiện tay thiết kế tracking luôn cho đủ" | Gây phình spec và nhiễu phỏng vấn. Tiêu đề không có từ khóa tracking thì bắt buộc SKIP 100%. |
| "Đặt đại tên event `click_order` cho nhanh, dev tự đổi sau" | Sai chuẩn Iglu `io_encapital_<module>_<action>` gây lỗi Snowplow Bad Rows và đứt gãy pipeline dữ liệu. |
| "Gộp luôn JSON Schema vào Jira description của `ba-refine`" | Vi phạm nguyên tắc Zero Technical Noise của `ba-refine`. Bắt buộc tách riêng sang `spec/tracking-plan.json`. |

## Dấu hiệu Cảnh báo (Red Flags)

- Tự ý kích hoạt tracking dù tiêu đề task không có từ khóa tracking (khi chạy từ `ba-spec`/`ba-refine`).
- Tự bịa tên schema `io_encapital_*` hoặc tập `enum` không có trong nguồn mà không hỏi `ba-interview-me` / không gắn `# NEEDS-SPEC`.
- Bỏ qua chạy `validate-tracking-plan.js` hoặc để lọt trường PII (`otp`, `pin`, `cccd`, `access_token`) vào payload/context.

## Xác Minh (Verification)
- [ ] `workspace/issues/{issueKey}/spec/tracking-plan.json` tồn tại và pass `validate-tracking-plan.js` (exit 0).
- [ ] 100% event đúng chuẩn `io_encapital_<module>_<action>` + `iglu:io.encapital/.../jsonschema/M-R-A`, không chứa PII plaintext, và đã đồng bộ `testability-manifest.json`.
