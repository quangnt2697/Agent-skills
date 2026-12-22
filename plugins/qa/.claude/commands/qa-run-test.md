---
description: "Chạy test automation hiện có bằng n8n runner. KHÔNG sửa code, KHÔNG tự chạy CLI. ĐO LƯỜNG trung thực kết quả."
---

CHỈ thực thi test scripts thông qua webhook n8n. KHÔNG tự chạy lệnh pytest bằng bash/CLI. KHÔNG sinh code automation mới. KHÔNG sửa code nếu test fail.

$ARGUMENTS có thể chứa Jira issue key (VD: G3PTP-16825) hoặc đường dẫn thư mục.

## Nguyên Tắc Cốt Lõi: ĐO LƯỜNG Trung Thực — KHÔNG Tự Sửa Lỗi

1. **Chuẩn bị & Gọi Runner (Bắt buộc):**
   - Định vị target `workspace/issues/{issueKey}/test/steps/`. Không đọc spec. Không sửa file.
   - BẮT BUỘC gọi webhook bằng lệnh:
     `node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js triggerAsyncTest '{"issueKey":"{issueKey}","testFiles":"workspace/issues/{issueKey}/test/steps/"}'`
   - Tuyệt đối không dùng `pytest` hay `bash` mở trình duyệt trực tiếp trong sandbox của Agent và KHÔNG yêu cầu người dùng cấp quyền `Full access`. Không dùng `tee`. Mọi cấu hình `--timeout`, `--junitxml` và Playwright `HEADLESS=true` do n8n + Host Bridge tự động thực thi trên máy Host.

2. **Trả Kết Quả Tức Thì & Dừng Theo Mô Hình Run → Report → Dừng:**
   - Hỗ trợ cờ chọn lọc trong payload/CLI: `lastFailed: true` (`--lf`), `keyword` (`-k`), `maxfail` (mặc định 0), `workers` (mặc định 1), `--no-wait`, `--triage`.
   - CLI `triggerAsyncTest` tự chờ trong 1 watcher process và in 1 JSON kết quả cuối (không lặp poll tool). Với suite >3 phút chạy lệnh CLI với `run_in_background: true` hoặc `--no-wait`.
   - Chỉ đọc `workspace/issues/{issueKey}/test/result/run-status.json` (1 lượt): in Verdict, Total/Passed/Failed/Skipped/Duration, tối đa 10 test fail (`file:line` + 1 dòng lỗi gốc), đường dẫn `report.md`/`test-output.log`.
   - **DỪNG NGAY** với menu cho User: `[1] Điều tra bug (--triage)` / `[2] Sửa nhanh lỗi script (--fix-only)` / `[3] Chạy lại test fail (--lf)`.
   - Chỉ chạy Triage 4 pha khi User yêu cầu hoặc có `--triage`; KHÔNG tự gọi `qa-auto-design`. Agent **không** tự viết lại hay ghi đè `report.md`.

3. **Giao Tiếp Lỗi (Error Contract):**
   - Nếu test fail hoặc có lỗi, trình bày `errorCode` + dòng lỗi đầu tiên đã được runner redact.
   - Đề xuất duy nhất 1 bước tiếp theo theo menu trên; `RUNNER_UNAVAILABLE` → User (`npm run n8n`).

## Quy Tắc Bắt Buộc

1. **CHẠY LỖI → TRẢ LỖI:** Tuyệt đối KHÔNG sửa assertion/logic để ép FAIL→PASS. KHÔNG tự sửa file conftest, cài thư viện bằng pip. Test FAIL hay ERROR là dữ liệu cần báo cáo.
2. **KHÔNG điều tra backend:** CẤM dùng `grep_search`, `view_file` lục lọi source code. CẤM gọi cURL.
3. **ĐỘC BẢN OUTPUT:** Các file trong `test/result/` do n8n tự tạo, cấm sửa bằng file edit tool.

## 🔒 Scope Boundaries & Immutable Hard Stops (Bắt buộc tuân thủ 100%)

1. **CHỈ LÀM (TIER 3 - TEST RUNNER):** Lệnh này CHỈ làm nhiệm vụ kích hoạt runner đo lường kết quả kiểm thử và báo cáo trung thực.
2. **TUYỆT ĐỐI CẤM (STRICT FORBIDDEN):** TUYỆT ĐỐI CẤM sửa đổi mã nguồn ứng dụng hoặc sửa test assertions khi test fail. CẤM tự ý cài đặt package hoặc lục lọi backend code.
3. **ĐIỀU KIỆN DỪNG (HARD STOP):** Báo cáo kết quả kiểm thử xong là DỪNG LẠI NGAY và đề xuất duy nhất 1 bước tiếp theo cho người dùng.
