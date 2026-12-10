---
name: meta-session-checkpoint
description: "Kỹ năng Siêu cấp giúp Agent nén lại toàn bộ ngữ cảnh (context) từ một phiên làm việc dài thành Checkpoint nhỏ gọn, hoặc khôi phục lại trạng thái từ Checkpoint đó. Dùng khi chat history đã quá dài, khi muốn tạm dừng công việc để hôm sau làm tiếp, hoặc khi người dùng gọi `/save-checkpoint` / `/load-checkpoint`."
metadata:
  version: "1.0.0"
  short-description: "Kỹ năng Siêu cấp giúp Agent nén lại toàn bộ ngữ cảnh (context..."
---

# Kỹ năng Nén & Khôi phục Ngữ cảnh (Session Checkpoint)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Lịch sử phiên làm việc thực. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `.agents/workspace_state.md` tồn tại với đủ 3 nhóm Facts/Progress/Next Steps.

## Tổng quan
Nén trạng thái phiên làm việc dài thành checkpoint gọn tại `{PROJECT_ROOT}/.agents/workspace_state.md` gồm 3 nhóm **Facts · Progress · Next Steps** để phiên sau tiếp tục ngay lập tức. File này là trạng thái tạm thời (bị ghi đè mỗi lần lưu); bài học dài hạn phải dùng `meta-continuous-learning`.

## Khi nào sử dụng kỹ năng này?
- Khi gọi `/save-checkpoint` hoặc `/load-checkpoint`, chat history quá dài gây chậm/quên ngữ cảnh, hoặc cần tạm dừng sang phiên mới.
- **KHÔNG dùng khi:** Đúc kết rule dài hạn → `meta-continuous-learning`; tối ưu context ngay trong phiên → `meta-context`; kiểm tra truy vết → `meta-cross-validation`.

## Quy trình 2 Chế Độ
- **Chế độ LƯU (`/save-checkpoint`):** Tổng hợp 3 nhóm **Facts** (file path, symbol, quyết định chốt), **Progress** (đã xong/dở dang + nguyên văn lỗi nếu có), **Next Steps** (hành động cụ thể chạy được ngay) → ghi đè `{PROJECT_ROOT}/.agents/workspace_state.md` và nhắc user gọi `/load-checkpoint` ở phiên mới.
- **Chế độ TẢI (`/load-checkpoint`):** Đọc `{PROJECT_ROOT}/.agents/workspace_state.md`, tóm tắt ngắn Facts + Progress, và **thực thi ngay** bước đầu tiên trong Next Steps (không dừng hỏi thừa, trừ 5 trường hợp đóng của `autonomy-contract.md`).
- 📖 **Template & Hướng dẫn chi tiết:** [checkpoint-guide.md](references/checkpoint-guide.md)

## Những lời Biện hộ Thường gặp
- *"Copy hết code vào cho chắc"* / *"Next Steps ghi chung chung"* / *"Đang lỗi để sửa xong mới lưu"* / *"Tải xong hỏi lại user"* → Xem phản bác tại [checkpoint-guide.md](references/checkpoint-guide.md#2-những-lời-biện-hộ-thường-gặp).

## Dấu hiệu Cảnh báo (Red Flags)
- ❌ Ghi checkpoint ra đường dẫn khác `.agents/workspace_state.md` hoặc nhét khối code dài thay vì file paths.
- ❌ Next Steps mơ hồ ("tiếp tục làm") hoặc Progress thiếu nguyên văn mã lỗi.
- ❌ Chế độ TẢI dừng lại hỏi user *"có muốn tiếp tục không?"* thay vì hành động ngay.

## Xác minh (Verification)
- **LƯU:** `.agents/workspace_state.md` tồn tại, đủ 3 mục Facts/Progress/Next Steps, không chứa khối code dài, Next Steps là lệnh/hành động cụ thể.
- **TẢI:** Đã đọc file (nếu thiếu thì báo hướng dẫn `/save-checkpoint`, không tự bịa), tóm tắt trạng thái và thực thi ngay bước đầu tiên trong Next Steps.
