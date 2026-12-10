---
name: meta-continuous-learning
description: "Kỹ năng Siêu cấp giúp Agent tự động đúc kết bài học, sai lầm, và cách giải quyết từ một phiên làm việc dài để tạo thành Rule lưu trữ cho tương lai. Dùng khi vừa hoàn thành một task khó, vừa sửa xong một bug tốn nhiều vòng thử-sai, hoặc khi người dùng gọi `/learn` / `/save-session`."
metadata:
  version: "1.0.0"
  short-description: "Kỹ năng Siêu cấp giúp Agent tự động đúc kết bài học, sai lầm,..."
---

# Kỹ năng Tự Học & Đúc Kết Kinh Nghiệm (Continuous Learning)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Nội dung thật của phiên làm việc vừa xảy ra. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `lessons-learned.md` được đọc lại sau khi ghi: dài hơn trước và nội dung cũ còn nguyên.

## Tổng quan
Biến tri thức rút ra sau phiên debug/tích hợp phức tạp thành **Chỉ thị (Directive)** ngắn gọn lưu tại `{PROJECT_ROOT}/.agents/rules/lessons-learned.md` (tự nạp mọi phiên sau) và đánh chỉ mục vào SQLite FTS5 (`memory-store.js`), đồng thời phát hiện lỗi quy trình trong `SKILL.md` để đề xuất cải tiến.

## Khi nào sử dụng kỹ năng này?
- Khi gọi `/learn` hoặc `/save-session`, hoặc vừa giải quyết xong bug/cấu hình nhiều vòng thử-sai cần ghi nhớ cho tương lai.
- **KHÔNG dùng khi:** Chỉ lưu trạng thái tạm để làm tiếp phiên sau → dùng `meta-session-checkpoint`; tối ưu context hiện tại → dùng `meta-context`.

## Quy trình Thực thi (4 Bước)
1. **Phân tích sự kiện:** Tách Vấn đề → Sai lầm → Nguyên nhân gốc rễ → Giải pháp đúng.
2. **Chuẩn hóa Chỉ thị:** Đủ 3 phần **Ngữ cảnh**, **Chỉ thị** (`LUÔN LUÔN` / `TUYỆT ĐỐI KHÔNG`), và **Reference** (lệnh/snippet cụ thể).
3. **Ghi nhận (Append + Index):** Đọc rồi append vào `{PROJECT_ROOT}/.agents/rules/lessons-learned.md` (không ghi đè) + lưu tag vào `node scripts/lib/memory-store.js add --type lesson ...`.
4. **Tự tiến hóa Skill (Semi-Auto):** Nếu lỗi do thiếu sót trong `SKILL.md`, trình bày đề xuất diff và **DỪNG chờ user Approve** trước khi sửa.
- 📖 **Chi tiết mẫu & hướng dẫn:** [learning-guide.md](references/learning-guide.md)

## Những lời Biện hộ Thường gặp
- *"Bug đặc thù không gặp lại"* / *"Nhớ được mà"* / *"Copy log lỗi vào là đủ"* / *"Ghi chung chung cho an toàn"* → Phản bác chi tiết tại [learning-guide.md](references/learning-guide.md#2-những-lời-biện-hộ-thường-gặp).

## Dấu hiệu Cảnh báo (Red Flags)
- ❌ Viết kiểu kể chuyện thay vì chỉ thị hành động cụ thể kèm Ngữ cảnh & Reference.
- ❌ Ghi đè làm mất bài học cũ trong `lessons-learned.md`, hoặc lưu bài học dài hạn vào `.agents/workspace_state.md`.
- ❌ Tự sửa `SKILL.md` mà chưa được user Approve ở Bước 4.

## Xác minh (Verification)
- [ ] `.agents/rules/lessons-learned.md` tồn tại, dài hơn trước, giữ nguyên toàn bộ bài học cũ và có đủ Ngữ cảnh + Chỉ thị + Reference.
- [ ] Đã kết luận rõ lỗi do input hay do quy trình skill (nếu sửa skill thì chỉ đề xuất diff, chưa ghi đè).
- [ ] `git status` xác nhận không sửa code ứng dụng.
