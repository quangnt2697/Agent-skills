---
description: "Thực hiện đánh giá code đa chiều dựa trên Persona (Dev hoặc QA). Bao phủ tính chính xác, khả năng đọc, kiến trúc, bảo mật, hiệu năng và độ bao phủ test."
---

Kích hoạt kỹ năng cr-review-code-and-quality.

Hãy thực hiện code review theo quy trình 3 pha chuẩn mực (Pre-filtering/Bundling -> Deep Review theo Persona -> Fact-Checking Filter):

1. NẾU LÀ QA PERSONA:
Tập trung vào:
- **Độ bao phủ Test & Chống Tắt Check:** Có miss test case / edge cases nào không? Có dấu hiệu skip test, tắt linter, catch rỗng hoặc xóa assertion không lý do không (`check-silencing-guard.js`)?
- **Tính chính xác:** Code có đúng với Acceptance Criteria / Tech-Spec không?
- **Chất lượng Test Code:** Nếu có automation test, dọn dẹp data (teardown) có sạch không? Test có độc lập không?
- **Rủi ro hồi quy:** Có cần bổ sung E2E / Integration test không?

2. NẾU LÀ DEV PERSONA:
Tập trung vào:
- **Kiến trúc & Clean Code:** Code mới có lặp lại (DRY), vi phạm SOLID không? Ranh giới module có bị phá vỡ không?
- **Hiệu năng:** Có bị N+1 query không? Các luồng dữ liệu đã tối ưu chưa? Có rò rỉ bộ nhớ không?
- **Bảo mật:** Dữ liệu đầu vào có được validate/sanitize chưa?
- **Dọn dẹp:** Xác định các "xác chết" (dead code) hoặc "magic numbers".

3. CỔNG PHẢN TƯ KIỂM CHỨNG (FACT-CHECKING & CONSTRAINTS):
- Nạp `CONSTRAINTS.md` ở repo đích (nếu có) và chạy `check-silencing-guard.js` trên diff để chặn hành vi tắt check/skip test không lý do.
- Loại bỏ các nhận xét sai lệch so với diff (Ground A & Ground B).
- Luôn trích xuất code nguyên văn từ diff (Existing Code) và đề xuất sửa đổi cụ thể để triệt tiêu lỗi lệch dòng.

Mọi đánh giá phải được phân loại (Nghiêm trọng, Bắt buộc, Đề xuất).
Xuất kết quả dưới định dạng có cấu trúc bao gồm vị trí (file:line) và khuyến nghị sửa chữa cụ thể vào `workspace/issues/{issueKey}/trace/code-review-report.md` (hoặc `workspace/adhoc/code-review/trace/code-review-report.md`).

## 🔒 Scope Boundaries & Immutable Hard Stops (Bắt buộc tuân thủ 100%)

1. **CHỈ LÀM (TIER 1 - READ-ONLY):** Lệnh này CHỈ làm nhiệm vụ đọc, phân tích mã nguồn/diff và xuất báo cáo đánh giá chất lượng.
2. **TUYỆT ĐỐI CẤM (STRICT FORBIDDEN):** TUYỆT ĐỐI CẤM gọi tool `edit_file` hoặc `write_file` để sửa đổi mã nguồn sản phẩm của developer. CẤM tự ý commit hoặc merge.
3. **ĐIỀU KIỆN DỪNG (HARD STOP):** Sau khi hoàn thành xuất báo cáo review, DỪNG LẠI NGAY và bàn giao cho người dùng. CẤM tự động kích hoạt bất kỳ lệnh downstream nào khác.
