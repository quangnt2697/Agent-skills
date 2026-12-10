---
name: cr-code-simplification
description: "Đơn giản hóa, simplify code cho rõ ràng, giảm bớt sự phức tạp thừa thãi, tối ưu hóa mã nguồn và test mock nhưng không thay đổi hành vi logic. Dùng khi code chạy tốt nhưng khó đọc, khó bảo trì."
metadata:
  version: "1.0.0"
  short-description: "Đơn giản hóa, simplify code cho rõ ràng, giảm bớt sự phức tạp..."
  disable-auto-invoke: true
---

# Kỹ năng: Đơn giản hóa Code (Code Simplification)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 3 (REFACTOR MUTATION) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Đường dẫn file hoặc diff cụ thể cần đơn giản hóa. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** Test chạy trước và sau đều exit code 0 (hành vi không đổi); diff thực tế được trình bày.

## ⚠️ Ranh Giới Nhiệm Vụ (Strict Boundary - Tier 3)
- ✅ **Làm:** Tinh gọn, bỏ lặp (DRY), tách guard clauses, dọn test fixtures/POM trong phạm vi được giao; chạy test trước & sau khi sửa.
- ❌ **Không làm:** Đổi hành vi nghiệp vụ (Zero Behavioral Drift), thêm tính năng mới, sửa signature API, xóa error handling, hoặc tự ý commit/merge.

## Tổng quan
Đơn giản hóa code là giảm độ phức tạp nhận thức (cognitive load) trong khi giữ nguyên 100% hành vi input/output/side-effects. Thước đo thành công là: *"Thành viên mới đọc vào có hiểu nhanh hơn bản gốc không?"*.

## Khi nào cần sử dụng
- Sau khi tính năng hoặc bộ test đã chạy pass nhưng hàm dài, lồng nhau sâu, hoặc test mock/fixture quá cồng kềnh.
- **KHÔNG dùng khi:** Code đã sạch, bạn chưa hiểu rõ logic gốc, hoặc sắp rewrite toàn bộ module.

## Quy Trình & Nguyên Tắc Cốt Lõi
1. **Chạy test baseline** xác nhận pass trước khi chạm vào code.
2. **Hiểu trước, leo 7-Rung Ladder sau** (YAGNI → Tái sử dụng → Stdlib → Minimum code), chỉ refactor đúng phạm vi vừa sửa.
3. **Giữ nguyên Never-Cut List** đối với test code (`assert`, `teardown`, boundary `[P0]`, error path) và giữ nguyên error handling/null checks ở app code.
4. 📖 **Tài liệu chi tiết (Level 3):** [simplification-guide.md](references/simplification-guide.md) — Quy ước comment test (`# test-intent`, `# simplify`, `# boundary`), 7-Rung Ladder và hướng dẫn theo app code / QA test.

## Những lời Biện hộ Thường gặp
- *"Code chạy tốt rồi, không cần sửa"* / *"Gộp luôn refactor vào PR tính năng"* / *"Test fail thì sửa test chút là xong"* / *"Ít dòng hơn là đơn giản hơn"* → Chi tiết phản bác xem [simplification-guide.md](references/simplification-guide.md#4-các-biện-hộ-thường-gặp).

## Dấu hiệu Cảnh báo (Red Flags)
- Phải sửa lại test để cho pass sau khi refactor (dấu hiệu đã làm đổi hành vi).
- Xóa `try/except`, kiểm tra null, hoặc validation để code trông ngắn hơn.
- Refactor lan sang các file/module ngoài phạm vi hoặc trộn chung PR tính năng mới.

## Xác minh (Verification)
- [ ] Toàn bộ test suite pass trước và sau khi sửa **mà không sửa dòng test assertion nào**.
- [ ] `git diff` chỉ nằm trong phạm vi file được giao; không xóa error handling hay cleanup.
- [ ] Giải thích rõ đã bỏ gì, giữ gì, và vì sao an toàn.
- Kích hoạt trực tiếp qua `/cr-code-simplify`.
