# Hướng Dẫn Chi Tiết & Biện Hộ (`meta-session-checkpoint`)

> Tài liệu mở rộng cho `meta-session-checkpoint` — mẫu `.agents/workspace_state.md` và bảng phản bác biện hộ.

## 1. Template Chuẩn `.agents/workspace_state.md`

```markdown
# Workspace Checkpoint — <YYYY-MM-DD HH:mm>

## Facts (Quyết định & Cấu hình đã chốt)
- Nhánh hiện tại: `<branch>`
- File đã sửa/tạo: `path/to/file1`, `path/to/file2` (nêu tên hàm/class chính, KHÔNG paste code)
- Quyết định kiến trúc / ràng buộc môi trường: ...

## Progress (Tiến độ & Lỗi đang gặp)
- ✅ Đã xong: ...
- ⏳ Đang dở: ...
- ❌ Lỗi hiện tại (nếu có): `<nguyên văn dòng lỗi / exit code>`

## Next Steps (Hành động thực thi ngay khi /load-checkpoint)
1. Chạy chính xác lệnh / sửa file: `<lệnh hoặc file cụ thể>`
2. ...
```

## 2. Những Lời Biện Hộ Thường Gặp

| Lời biện hộ | Thực tế |
|---|---|
| "Cứ copy hết code vào cho chắc." | Checkpoint phình to làm mất tác dụng nén ngữ cảnh; chỉ ghi file path và symbol name. |
| "Ghi Next Steps chung chung là được." | "Làm tiếp phần còn lại" không chạy được ngay; Next Steps phải là hành động cụ thể. |
| "Không cần ghi Facts, đọc code là ra." | Quyết định kiến trúc & ràng buộc môi trường không nằm trong code; mất Facts là mất phần đắt nhất. |
| "Task đang lỗi, sửa xong rồi hẵng lưu." | Đúng lúc đang lỗi mới cần checkpoint nhất — phải chép nguyên văn mã lỗi. |
| "Chế độ TẢI xong nên hỏi lại user cho chắc." | Trái với Action Over Chat; đọc xong Next Steps là thực thi luôn (trừ 5 trường hợp đóng của `autonomy-contract.md`). |
| "Lưu luôn bài học vào file này cho tiện." | File này bị ghi đè ở lần `/save-checkpoint` kế tiếp — bài học dài hạn phải dùng `meta-continuous-learning`. |
