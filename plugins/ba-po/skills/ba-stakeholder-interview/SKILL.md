---
name: ba-stakeholder-interview
description: "Phỏng vấn đa đối tượng liên quan (CEO, Product Manager, Tech Lead, Compliance, End User), thu thập yêu cầu từ nhiều góc nhìn và gỡ rối (resolve) mâu thuẫn nghiệp vụ. Dùng khi cần phỏng vấn stakeholders hoặc giải quyết xung đột yêu cầu; không dùng để refactor code hay gỡ rối kỹ thuật."
metadata:
  version: "1.0.0"
  short-description: "Phỏng vấn đa đối tượng liên quan (CEO, Product Manager, Tech..."
---

# Kỹ Năng Phỏng Vấn Stakeholders (ba-stakeholder-interview)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Danh sách stakeholder và chủ đề cần phỏng vấn. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** Câu trả lời thật của từng bên được ghi kèm nguồn; mâu thuẫn được liệt kê, không tự dung hòa.

## Loading Constraints
- Yêu cầu **live user / stakeholder** có kênh hỏi đáp; không chạy tự động trong subagent ẩn hoặc chế độ non-interactive.

## 1. Khi nào dùng?
- Dự án có nhiều bên tham gia với các mục tiêu và ràng buộc khác nhau (Kinh doanh, Kỹ thuật, Vận hành, Tuân thủ).
- Cần ghi nhận nhu cầu, ràng buộc (budget, compliance, timeline) và tổng hợp thành Ma trận Stakeholders (Stakeholder Matrix).
- Xuất hiện mâu thuẫn về độ ưu tiên tính năng giữa các phòng ban cần hòa giải (Conflict Resolution).

**Khi KHÔNG sử dụng:**
- Chỉ phỏng vấn 1 người dùng trực tiếp để làm rõ ý định cá nhân → Dùng `ba-interview-me`.
- Yêu cầu đã được các bên phê duyệt chính thức và bàn giao thành Spec.

## 2. Quy trình Thực hiện 5 Bước
- **Bước 1 (Xác định Đối tượng - Stakeholder Mapping):** Lập danh sách các bên liên quan theo sơ đồ Quyền lực/Mức độ quan tâm (Power vs Interest).
- **Bước 2 (Chuẩn bị Câu hỏi Chuyên biệt):** Thiết lập bộ câu hỏi riêng cho từng vai trò (Kinh doanh quan tâm ROI, Kỹ thuật quan tâm Scale, Compliance quan tâm Pháp lý).
- **Bước 3 (Tiến hành Thu thập & Phỏng vấn):** Ghi nhận nhu cầu, mối lo ngại và các giả định ngầm của từng bên.
- **Bước 4 (Tổng hợp & Hòa giải Xung đột):** Đối chiếu các điểm mâu thuẫn, tìm phương án dung hòa (Trade-off Matrix) và chốt lại yêu cầu thống nhất.
- **Bước 5 (Xác nhận & Ký duyệt):** Chia sẻ bản tổng hợp phản hồi và lấy xác nhận đồng thuận từ các bên.

## 3. Tài nguyên mở rộng (Level 3 - Chỉ mở khi cần)
- 📖 **Tài liệu phương pháp & Bộ câu hỏi (references/):**
  - [workflow.md](references/workflow.md): Hướng dẫn chi tiết 5 bước, kỹ thuật giải quyết mâu thuẫn và mẫu Stakeholder Matrix.
  - [questions.md](references/questions.md): Bộ câu hỏi mẫu chuẩn hóa cho từng vai trò (CEO/Executive, PM, Tech Lead, CSKH, Pháp chế).

## 4. Ví dụ mẫu (Few-shot Example)
> ⚠️ **LƯU Ý MINH HỌA:** Dữ liệu dưới đây là ví dụ định dạng (formatting template). TUYỆT ĐỐI KHÔNG sao chép số liệu mẫu vào kết quả thực tế.

- **Input:** Khảo sát yêu cầu tính năng: "Tự động kích hoạt đòn bẩy Margin cho tài khoản mới".
- **Output:** Ma trận tóm tắt Stakeholders:
  | Nhóm Stakeholder | Nhu cầu chính | Mối lo ngại / Ràng buộc | Hướng giải quyết |
  |---|---|---|---|
  | **Kinh doanh (Sales/BD)** | Tăng tỷ lệ mở tài khoản và khối lượng vay | Thủ tục eKYC quá phức tạp làm rơi rụng khách | Tối giản bước nộp hồ sơ trực tuyến |
  | **Quản trị Rủi ro (Risk)** | Đảm bảo an toàn vốn vay | Khách hàng mới chưa đủ lịch sử tín dụng | Thiết lập hạn mức margin ban đầu thấp (dưới 50 triệu) |
  | **Pháp chế (Compliance)** | Tuân thủ quy định UBCK | Bắt buộc có hợp đồng điện tử có chữ ký số | Tích hợp ký số qua OTP trước khi giải ngân |

---
