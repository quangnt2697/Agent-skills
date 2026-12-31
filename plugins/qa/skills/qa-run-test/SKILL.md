---
name: qa-run-test
description: "Chạy test automation hiện có (Pytest), regression test, chạy lại test sau khi fix bug. ĐO LƯỜNG trung thực, KHÔNG sửa lỗi. Báo cáo kết quả nguyên văn (Pass/Fail/Error/Timeout) và đề xuất skill xử lý nếu có lỗi. Dùng khi cần chạy test automation, regression test, hoặc thẩm định kết quả sau fix bug. Trigger bằng /qa-run-test."
metadata:
  version: "1.0.0"
  short-description: "Chạy test automation hiện có (Pytest), regression test, chạy..."
  disable-auto-invoke: true
---

# Kỹ Năng Thực Thi Kiểm Thử Tự Động (qa-run-test)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 3 (EXECUTION MEASURE) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Mã test đã tồn tại và n8n runner online. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `run-status.json`, `junit.xml`, `test-output.log`, `report.md` do runner ghi; agent không tự tạo hay sửa.

## 1. Mục đích: ĐO LƯỜNG, Không Sửa
- Chỉ dùng khi đã có sẵn mã kiểm thử. Mục tiêu là thu thập kết quả trung thực nhất.
- Lỗi (test fail, hạ tầng, script sai) là **dữ liệu**, agent tuyệt đối không được tự ý sửa để "làm xanh" báo cáo.

**Khi KHÔNG sử dụng:**
- Chưa có mã kiểm thử hoặc cần sinh mới mã test từ file Gherkin → Dùng `qa-auto-design`.
- Cần chạy toàn bộ luồng E2E từ spec đến report trong 1 lệnh duy nhất → Dùng `qa-full-pipeline`.
- Cần điều tra sửa lỗi hệ thống (root cause fix) → Bàn giao cho Developer xử lý.

## 2. Bảng Vi Phạm (Agent CẦN LÀM / KHÔNG LÀM)

| Khi gặp… | Agent **LÀM** | Agent **KHÔNG LÀM** |
|---|---|---|
| Test fail / timeout | In `verdict`, tên test, lỗi nguyên văn; đề xuất skill xử lý | Sửa assertion, tăng `--timeout`, bỏ test, thêm `skip`/`xfail` |
| Lỗi import/syntax | Trả `errorCode` + dòng lỗi đầu tiên + file:dòng | Sửa `conftest.py`, `services/`, `pytest.ini`; tạo file thiếu |
| Thiếu package/plugin | Trả `PLUGIN_MISSING` + tên package | `pip install`, thay đổi `requirements.txt` |
| Thiếu `.env`/biến | Trả `ENV_MISSING` + tên biến | Tự tạo `.env`, tự điền giá trị, copy template |
| n8n không chạy | Trả `RUNNER_UNAVAILABLE` | Chạy pytest trực tiếp bằng Bash để vượt rào |
| Không có test | Trả `NO_TESTS_COLLECTED` | Gọi `qa-auto-design` tự động; tự viết test |
| Kết quả bất thường | Trả `REPORT_INCONSISTENT` hoặc `ALL_SKIPPED` | Chạy lại nhiều lần để chọn lần kết quả "đẹp" |
| Bất kỳ lỗi nào | **Dừng**, kết thúc lượt bằng đúng 1 đề xuất skill tiếp theo | Tự chạy lại, tự sửa code, tự điều tra backend |

## 3. Quy Trình Thực Thi 4 Bước

- **Bước 1: Preflight**
  - Xác định mục tiêu từ tham số (hoặc mặc định `workspace/issues/{issueKey}/test/steps/`).
  - Kiểm tra nhanh chống tắt/skip test trong `test/steps/` qua `node ${AGENT_SKILLS_HOME:-.}/scripts/validators/check-silencing-guard.js --path workspace/issues/{issueKey}/test/steps/` (nếu phát hiện `skip`/`xfail` không lý do → ghi cảnh báo trong tóm tắt, không tự ý sửa).
  - N8n runner sẽ tự động ghi đè kết quả tại `result/`; agent không ghi file ra ngoài `result/` và không tự tạo/sửa `report.md`.
- **Bước 2: Run (Chạy n8n Runner & Background Execution)**
  - Gọi webhook n8n chuẩn (không dùng shell bash):
    ```bash
    node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js triggerAsyncTest '{"issueKey":"{issueKey}","testFiles":"workspace/issues/{issueKey}/test/steps/"}'
    ```
  - Cờ chọn lọc an toàn (đặt trong JSON payload): `lastFailed: true` (`--lf`), `keyword` (`-k`), `maxfail` (mặc định `0` = chạy đủ để báo toàn bộ lỗi), `workers` (mặc định `1`), `timeoutPerTest`, `fixOnly: true` (tính `fixAttempts`/`loopGuard`). Cờ CLI: `--no-wait` (trả `runId` ngay), `--wait-timeout=<giây>` (giá trị ≤ 3600 được hiểu là giây; > 3600 giữ đơn vị ms) hoặc `--wait-timeout-ms=<ms>` (đơn vị mili-giây chính xác).
  - Runner tự áp dụng `--timeout`, `--junitxml`, timeout toàn suite (780s), redact log và ủy quyền sang **Host Runner Bridge** chạy Pytest/Playwright (`HEADLESS=true` mặc định) trực tiếp trên máy Host ngoài OS Sandbox — **TUYỆT ĐỐI KHÔNG** yêu cầu quyền `Full access` hay tự mở Chromium trực tiếp bằng Bash.
  - ⚡ **Chế độ Async 1 watcher process:** mặc định CLI tự chờ và in **1 JSON kết quả cuối** (không để agent poll lặp lại). Với suite >3 phút, chạy lệnh CLI với `run_in_background: true` để nhận thông báo khi xong, hoặc dùng `--no-wait` rồi đọc `test/result/run-status.json` một lần khi cần. Tuyệt đối không tự gọi tool kiểm tra trạng thái nhiều vòng.
- **Bước 3: Verify (Xác minh kết quả)**
  - Kết quả trả về gồm `verdict`, `errorCode`, `summary` (total/passed/failed/errors/skipped/duration) và `failures[]` theo Error Contract.
  - Phân loại 4 trạng thái: `PASS` (xanh), `FAIL` (có test trượt), `ERROR` (hỏng script/hạ tầng), `TIMEOUT` (có thể `CANCELLED`).
- **Bước 4: Report (Báo cáo) — Run → Report → DỪNG**
  - Node `qa-format-result`/Host Bridge đã tự sinh `report.md`, `run-status.json`, append `run-history.jsonl`.
  - **Agent KHÔNG tự viết/sửa lại `report.md`**. Chỉ đọc `run-status.json` (1 lượt) rồi in: verdict, bảng Total/Passed/Failed/Skipped/Duration, tối đa 10 test fail kèm `file:line` + 1 dòng lỗi gốc, đường dẫn `report.md`/`test-output.log`.
  - **DỪNG NGAY** và trả menu quyết định cho User: `[1] Điều tra bug (--triage)` · `[2] Sửa nhanh lỗi script (--fix-only)` · `[3] Chạy lại test fail (--lf)`. Nếu `run-status.json` có `loopGuard.stop: true` (cùng `errorSignature` lặp lại sau 1 vòng sửa) → **DỪNG CỨNG**, không tự sửa tiếp.
  - **Không tự chạy Triage 4 pha** tại [systematic-triage.md](references/systematic-triage.md) trừ khi User yêu cầu rõ hoặc truyền `--triage`; không tự gọi `qa-auto-design`.

## 4. Verdict & Error Contract
Runner sẽ trả kết quả JSON với các mã lỗi như `COLLECT_IMPORT_ERROR`, `NO_TESTS_COLLECTED`, `TEST_FAILED`. 
Giao tiếp lỗi theo chuẩn Action-First:
```text
⛔ ERROR — COLLECT_IMPORT_ERROR
Dòng lỗi: ModuleNotFoundError: No module named 'dnse' (conftest.py:4)
Người nhận: qa-auto-design
Bước tiếp theo: Chạy `/qa-auto-design {issueKey}` để sửa script.
```

## 5. Quy Tắc Output File & Xác Minh (Verification)
> 📌 Do n8n runner tự ghi, agent không dùng file edit tool để sửa.
- `workspace/issues/{issueKey}/test/result/test-output.log` (Nguyên văn)
- `workspace/issues/{issueKey}/test/result/report.md` (Báo cáo tổng hợp)
- `workspace/issues/{issueKey}/test/result/junit.xml` (Số liệu cấu trúc)
- `workspace/issues/{issueKey}/test/result/run-status.json` (Error Contract)
- `workspace/issues/{issueKey}/test/result/run-history.jsonl` (lịch sử mọi lần chạy — chống lặp vòng)

---
