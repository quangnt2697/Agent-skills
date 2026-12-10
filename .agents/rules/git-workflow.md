# Git Workflow — Branch-based Development

## Quy tắc Cốt lõi
- ❌ **KHÔNG BAO GIỜ** commit trực tiếp vào `main` / `master`.
- ✅ Mọi thay đổi code đều thực hiện trên nhánh riêng (`feature/*`, `fix/*`, `refactor/*`, `test/*`, `docs/*`).
- ✅ **Verify nhiều lần, commit một lần:** Chỉ commit và merge vào `main` SAU KHI toàn bộ test/lint/build pass và user approve.

## Quy trình 4 Bước
1. **Tạo nhánh:** `git checkout -b <type>/{issueKey|slug}` (VD: `feature/JIRA-456`, `fix/null-pointer-login`).
2. **Code & Verify (KHÔNG commit giữa chừng):** Viết code, chạy `npm test` / `pytest` / build / lint.
3. **Trình bày Kết quả & Xin duyệt:** Báo rõ tên nhánh, danh sách file đổi, kết quả verify thực tế, và hỏi xác nhận trước khi commit/merge.
4. **Commit & Merge (sau khi user approve):**
   ```bash
   git add .
   git commit -m "[{issueKey}] {Short description}"
   git checkout main && git merge --no-ff <branch>
   ```

## Xử lý Tình huống
- **Task lớn:** Có thể tách sub-branch từ main feature branch rồi merge tuần tự.
- **Conflict khi `git rebase main`:** DỪNG NGAY và hỏi user chọn cách resolve (thủ công / ưu tiên branch / ưu tiên main).
- **Rollback:** Nếu đã merge dùng `git revert <commit-hash>`; nếu chưa merge dùng `git checkout main && git branch -D <branch>`.

## Anti-patterns Cần Tránh
- Commit lắt nhắt sau từng file hoặc message chung chung (`WIP`, `fix`, `update`).
- Tự ý `git push --force` lên `main` hoặc merge khi chưa có user approve.
