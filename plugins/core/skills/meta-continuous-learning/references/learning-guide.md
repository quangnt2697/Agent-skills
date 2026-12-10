# Quy Trình Đúc Kết & Biện Hộ (`meta-continuous-learning`)

> Tài liệu mở rộng cho `meta-continuous-learning` — hướng dẫn chi tiết 4 bước phân tích, mẫu ghi `.agents/rules/lessons-learned.md` và bảng phản bác biện hộ.

## 1. Quy Trình Thực Thi 4 Bước

### Bước 1: Phân tích Sự kiện
Đọc lại transcript hoặc config/code vừa giải quyết xong, trích xuất 4 điểm:
1. **Vấn đề ban đầu (The Problem):** Lỗi/task gì?
2. **Sai lầm (The Mistakes):** Đã thử những cách sai nào?
3. **Nguyên nhân gốc rễ (Root Cause):** Vì sao cách cũ sai?
4. **Giải pháp đúng (The Solution):** Cấu hình/lệnh/mẫu code chính xác là gì?

### Bước 2: Chuẩn hóa Thành Chỉ Thị (Directive)
Một bài học chuẩn phải gồm đủ 3 phần:
- **Ngữ cảnh (Context):** Khi nào áp dụng luật này?
- **Chỉ thị (Directive):** Phải làm gì / không được làm gì (dùng từ khóa mạnh: `LUÔN LUÔN`, `TUYỆT ĐỐI KHÔNG`).
- **Reference:** Command hoặc code snippet chạy được ngay.

*Ví dụ định dạng:*
```markdown
### Bài học ngày YYYY-MM-DD: [Chủ đề]
- **Ngữ cảnh:** Khi thiết lập dịch vụ X trên môi trường Y.
- **Chỉ thị:** LUÔN LUÔN cấu hình tham số A = true; TUYỆT ĐỐI KHÔNG dùng B.
- **Reference:** `npm run ...` hoặc snippet cấu hình đúng.
```

### Bước 3: Ghi nhận vào Rules & Memory Store
1. Đọc `{PROJECT_ROOT}/.agents/rules/lessons-learned.md` (nếu đã có) rồi **Append** vào cuối (cấm ghi đè làm mất bài học cũ).
2. Lưu chỉ mục có tag vào SQLite FTS5 để tra cứu 3 tầng:
   ```bash
   node ${AGENT_SKILLS_HOME:-.}/scripts/lib/memory-store.js add --type lesson --tags "<tag>" --title "<tiêu đề>" --summary "<tóm tắt>" --detail "<chỉ thị + reference>"
   ```

### Bước 4: Tự Tiến Hóa Kỹ Năng (Semi-Auto)
- Tự hỏi: *"Lỗi này do thiếu input từ user hay do quy trình trong `SKILL.md` bị thiếu/sai?"*
- Nếu do lỗi quy trình `SKILL.md`: đọc file gốc, thiết kế bản diff đề xuất (`proposed-change.md` hoặc trình bày diff), **DỪNG** chờ user `Approve` trước khi sửa `SKILL.md`.

## 2. Những Lời Biện Hộ Thường Gặp

| Lời biện hộ | Thực tế |
|---|---|
| "Bug này quá đặc thù, lần sau không gặp lại đâu." | Triệu chứng đặc thù thường xuất phát từ ràng buộc môi trường sẽ còn gặp lại. Ghi ràng buộc đó. |
| "Tôi nhớ được mà, không cần ghi." | Phiên sau là context hoàn toàn mới, không có trí nhớ phiên trước. |
| "Để cuối dự án ghi một thể cho gọn." | Đến cuối dự án nguyên nhân gốc đã mờ, chỉ còn triệu chứng. |
| "Chỉ cần copy đoạn log lỗi vào là đủ." | Bài học phải trả lời "lần sau phải làm gì", không phải "lần trước hỏng thế nào". |
| "Lỗi là do user mô tả thiếu, không phải do skill." | Phải kiểm chứng Bước 4 trước khi kết luận; đổ cho input là cách né lỗi quy trình. |
| "Ghi bài học chung chung cho an toàn." | "Cẩn thận với config" không ngăn được lỗi; phải nêu đúng tham số và giá trị. |
