---
name: repo-group-sync
description: "Đồng bộ, fetch và pull mã nguồn mới nhất của các dự án hoặc microservices trong group về máy cục bộ theo chuẩn remote (không giữ thay đổi local, nghiêm cấm commit/merge). Sử dụng khi cần cập nhật code trước khi phân tích spec, viết test, review code hoặc chạy pipeline e2e-delivery."
metadata:
  version: "1.0.0"
  short-description: "Đồng bộ, fetch và pull mã nguồn mới nhất của các dự án hoặc..."
  disable-auto-invoke: true
---

# Kỹ Năng: Đồng Bộ Mã Nguồn Dự Án (repo-group-sync)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2b (EXTERNAL-WRITE) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Alias dự án/group trong `config/projects.json` hoặc đường dẫn repo mục tiêu. Thiếu input thì DỪNG và hỏi lại, không tự suy đoán.
- **Bằng chứng hoàn thành:** Output thực tế từ `scripts/sync/repo-sync.js` (exit code, trạng thái từng repo/nhánh); repo dirty được báo `DIRTY_SKIPPED`.

## Tổng quan & Khi nào sử dụng

Tự động hóa đồng bộ đa repo theo chuẩn remote bằng `scripts/sync/repo-sync.js`: làm sạch working tree local (không giữ thay đổi local trên repo dự án) → `git fetch --all --prune` → cập nhật **toàn bộ nhánh local** theo remote (`--ff-only`, hoặc `reset --hard @{u}` nếu diverged/ahead — **NGHIÊM CẤM tuyệt đối `git commit` và `git merge`**) → trả về nhánh ban đầu → xuất bảng Markdown tổng hợp. Riêng repo công cụ `agent-skills` luôn được bảo vệ giữ thay đổi local trừ khi truyền `-p agent-skills --force`.

- **Dùng khi:** Cần cập nhật code mới nhất từ remote trước `/qa-code2spec`, `/qa-full-pipeline`, `/e2e-delivery`, review MR hoặc khi user yêu cầu pull/sync repo.
- **Khi KHÔNG sử dụng:** Cần `git commit`, `git merge` hoặc `git push` (CẤM TUYỆT ĐỐI); nếu đang có thay đổi local cần giữ lại trên repo dự án, phải truyền rõ `--keep-local` hoặc `--stash`.

## Thực thi Ngay (Deterministic Script-First)

Chạy trực tiếp CLI của hệ thống thay vì gõ tay từng lệnh git rời rạc:

```bash
node ${AGENT_SKILLS_HOME:-.}/scripts/sync/repo-sync.js [flags]
```

**Quy trình tự động bên trong `repo-sync.js`:**
1. **Định vị Repo:** Tra alias `-p <name>` từ `config/projects.json` + `PROJECT_SCAN_DIRS` (quét đệ quy tối đa 3 cấp, dừng tại `.git`, loại trừ `node_modules`/`venv`/`workspace`) hoặc dùng CWD.
2. **Làm sạch Working Tree (Ưu tiên Remote):** Mặc định trên repo dự án sẽ bỏ thay đổi chưa commit (`git reset --hard HEAD && git clean -fd`) để đồng bộ sạch theo remote; dùng `--keep-local` để bỏ qua repo dirty (`DIRTY_SKIPPED`) hoặc `--stash` để stash/pop (nếu conflict vẫn giữ stash trong `git stash list`, báo `STASH_CONFLICT`). Repo công cụ `agent-skills` tự động bật chế độ giữ local trừ khi có `--force`.
3. **Fetch & Đồng bộ toàn bộ nhánh (Cấm commit/merge):** Chạy `git fetch --all --prune`, duyệt **toàn bộ nhánh local** (`refs/heads/*`, trừ `-b <nhánh>` hoặc `--primary-only`): kéo `--ff-only`, hoặc `git reset --hard @{u}` khi nhánh local bị `diverged`/`ahead` (trừ `--dry-run`, `--keep-local`, `--stash`).
4. **Khôi phục & Báo cáo:** Checkout về nhánh/commit ban đầu và xuất bảng Markdown (hoặc JSON khi có `--json`).

### Hệ thống Cờ Hỗ Trợ
| Cờ | Biến thể | Ý nghĩa |
|---|---|---|
| `-p <name>` | `--project <name>`, `project: <name>` | Alias dự án trong `config/projects.json` hoặc đường dẫn |
| `-b <name>` | `--branch <name>`, `branch: <name>` | Chỉ đồng bộ nhánh chỉ định (checkout từ origin nếu chưa có ở local) |
| `--keep-local` / `--stash` | — | Giữ thay đổi local (skip dirty) / Auto-stash và pop lại |
| `--dry-run` / `--primary-only` | — | Chỉ xem delta / Chỉ pull nhánh chính (`main`/`master`/`uat`/`dev`/`develop`) |
| `--all` / `--list` / `--json` | — | Sync tất cả alias / Liệt kê dự án / Xuất JSON có cấu trúc |

**Ví dụ:** `/sync -p order-service` · `/sync -p 3.1 --stash` · `npm run sync -- -p order-service`

## Red Flags, Ngụy biện & Xác minh

- **Ngụy biện sai:** *"Chạy `git pull` thường hay chỉ pull nhánh hiện tại là đủ"* → Tạo merge commit rác hoặc lệch code khi chuyển nhánh `dev`/`uat`/`master`; *"Quét hết máy cho tiện"* → Phải cô lập theo alias/repo.
- **Red Flags:** Tự ý `git commit`, `git merge` hoặc `git push` vào bất kỳ repo nào; tự ý reset repo công cụ `agent-skills` khi chưa có `--force`; bỏ qua kiểm tra remote tracking.
- [ ] Mọi repo mục tiêu có trong bảng báo cáo kèm trạng thái và Commit SHA thật khớp với remote.
- [ ] Không phát sinh bất kỳ `git commit` hay `git merge` nào trên các repo được đồng bộ.
