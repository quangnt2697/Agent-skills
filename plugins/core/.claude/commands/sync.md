---
description: "Đồng bộ, fetch và pull mã nguồn mới nhất của dự án hoặc microservices trong group về máy cục bộ an toàn"
---

Lệnh đồng bộ nhanh mã nguồn: TẬP TRUNG DUY NHẤT VÀO CHỨC NĂNG PULL CODE.

## 1. Phân Tích Cờ Tham Số
Trích xuất các cờ từ câu lệnh:
- `-p <tên>`, `--project <tên>`, `project: <tên>`: Tên alias dự án trong `config/projects.json` hoặc đường dẫn thư mục.
- `-b <nhánh>`, `--branch <nhánh>`, `branch: <nhánh>`: Chỉ pull riêng nhánh chỉ định (mặc định: pull **toàn bộ các nhánh local** của repo).
- `--keep-local`: Giữ nguyên thay đổi local (bỏ qua repo dirty và nhánh diverged/ahead thay vì reset theo remote).
- `--stash`: Tự động stash thay đổi dở dang trước khi pull và pop lại (nếu conflict vẫn giữ nguyên stash trong `git stash list`).
- `--force`: Cưỡng bức reset cả với repo công cụ `agent-skills`.
- `--dry-run`: Chỉ kiểm tra độ lệch commit mà không pull/reset thật.
- `--primary-only`: Chỉ đồng bộ các nhánh chính (`main`, `master`, `uat`, `dev`, `develop`).
- `--all`: Đồng bộ toàn bộ các dự án trong cấu hình.
- `--list`: Liệt kê danh sách các dự án có trong cấu hình.
- `--json`: Xuất kết quả dạng JSON có cấu trúc.

## 2. Thực Thi Kéo Code Trực Tiếp
Agent BẮT BUỘC chỉ thực thi lệnh kéo code qua script:
```bash
node ${AGENT_SKILLS_HOME:-.}/scripts/sync/repo-sync.js $ARGUMENTS
```
Tuyệt đối KHÔNG phân tích sâu kiến trúc, không đọc logic nghiệp vụ, không sinh spec hay test — chỉ tập trung kéo code mới nhất về máy cục bộ và xuất kết quả.

## 3. Báo Cáo Kết Quả
In trực tiếp bảng báo cáo Markdown từ kết quả thực thi của script: Tên repo, Branch, Trạng thái (Pulled, Up-to-date, Dirty Skipped, Diverged), Commit SHA và ghi chú.

## 🔒 Scope Boundaries & Immutable Hard Stops (Bắt buộc tuân thủ 100%)

1. **CHỈ LÀM (TIER 2b - EXTERNAL-WRITE):** Lệnh này CHỈ làm nhiệm vụ fetch/pull mã nguồn của các repositories cấu hình về máy cục bộ an toàn và in bảng báo cáo trạng thái.
2. **TUYỆT ĐỐI CẤM (STRICT FORBIDDEN):** TUYỆT ĐỐI CẤM `git commit`, `git merge`, `git push`, phân tích logic nghiệp vụ, viết spec, viết test hoặc sửa đổi code ứng dụng. Với repo dự án, mặc định ưu tiên lấy code mới nhất từ remote (không giữ thay đổi local, trừ khi có `--keep-local`/`--stash`); riêng repo công cụ `agent-skills` yêu cầu có cờ `--force` mới reset thay đổi local.
3. **ĐIỀU KIỆN DỪNG (HARD STOP):** In bảng báo cáo pull code xong là DỪNG LẠI NGAY.
