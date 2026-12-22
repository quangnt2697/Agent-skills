---
name: qa-full-pipeline
description: "Điều phối toàn bộ quy trình kiểm thử QA end-to-end từ phân tích đặc tả, thiết kế test, sinh mã automation đến thực thi và xuất báo cáo trong 1 lệnh duy nhất. Dùng khi cần thực hiện toàn trình quy trình QA cho một task Jira hoặc feature mới."
metadata:
  version: "1.0.0"
  short-description: "Điều phối toàn bộ quy trình kiểm thử QA end-to-end từ phân tí..."
  disable-auto-invoke: true
---

# Kỹ Năng Điều Phối Toàn Trình QA (qa-full-pipeline)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 3 (PIPELINE ORCHESTRATOR) · Auto-Mode Pipeline (chỉ dừng tại 5 trường hợp trong [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md)) · Mặc định không dừng hỏi giữa các phase.

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** `issueKey`; n8n đang chạy. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** Artifact của từng bước tồn tại; `report.md` do runner ghi, agent không tự viết.

## Loading Constraints
- Chỉ chạy ở **main session orchestrator** (không gọi lồng từ subagent); chỉ được phép dừng hỏi user đúng 5 trường hợp trong [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## 1. Khi nào dùng?
- Đã nhận bàn giao file đặc tả nghiệp vụ `workspace/issues/{issueKey}/spec/final.md` từ BA/PO.
- Cần tự động chạy xuyên suốt toàn bộ chuỗi: Thiết kế Checklist & Gherkin (`qa-test-design`) ➔ Sinh mã kiểm thử (`qa-auto-design`) ➔ Thực thi và xuất báo cáo (`qa-run-test`) ➔ Truy vết + đồng bộ Squash TM (`qa-squash-push`, chỉ khi test pass).

**Khi KHÔNG sử dụng:**
- Chưa có `final.md` từ BA/PO → Cần chạy `/ba-spec {issueKey}` trước.
- Chỉ muốn thực hiện riêng lẻ một bước (chỉ viết Gherkin hoặc chỉ chạy test).

## 2. Quy trình 5 Phase Điều phối
- **Phase 0 (Pre-flight Validation):** Kiểm tra sự tồn tại của `final.md`, nạp biến môi trường `.env`, thiết lập trạng thái pipeline.
- **Phase 1 (Test Design - `qa-test-design`):** Sinh `checklist.md`, sinh `{issueKey}.feature`, chạy `qa-validate.js` (exit 0 mới được đi tiếp).
- **Phase 2 (Test Automation - `qa-auto-design`):** Khảo sát codebase (Recon/AST outline), chia micro-task theo từng file POM/Service/Test (nếu >5 scenarios), sinh mã phân tầng + thẩm định cú pháp (`pytest --collect-only`), sau đó chạy **Kiểm định 2 chặng (Two-Stage Gate)**: (2a) *Spec Compliance & Grounding* (khớp 1-1 AC/Gherkin, không tự bịa assertion) → (2b) *Code Quality & Reuse* (`Never-Cut List`, `qa-lint.js`).
- **Phase 3 (Test Execution - `qa-run-test`):** Gọi `triggerAsyncTest` (1 watcher process, timeout suite 780s); Host Bridge ghi `report.md`/`run-status.json` (counts + failures từ `junit.xml`) và append `run-history.jsonl`. Khi FAIL/ERROR/TIMEOUT: **DỪNG, báo bảng kết quả + test fail cho User quyết định**; tối đa 1 vòng sửa qua `--fix-only` khi User yêu cầu, không tự chạy lại vòng lặp. Mọi quyết định tự chủ không thuộc 5 trường hợp dừng ghi vào `rulings[]` (`Ruling Ledger`) của `.pipeline-state.json`.
- **Phase 4 (Summary & Traceability):** Chạy `trace-check.js --stage=all` (skill `meta-cross-validation`) sinh `workspace/issues/{issueKey}/trace/matrix.md` theo mã BR/AC. Nếu pass rate ≥ 90% và không có `--no-squash` → đẩy `.feature` lên Squash TM (`qa-squash-push`).

## 3. Cú pháp và Tham số Lệnh
- `/qa-full-pipeline {issueKey}`: Chạy tự động xuyên suốt từ Phase 0 đến Phase 4 (tuân thủ Autonomy Contract).
- `/qa-full-pipeline {issueKey} --step`: Dừng lại sau mỗi phase để người dùng duyệt kết quả.
- `/qa-full-pipeline {issueKey} --resume=phase2`: Tiếp tục chạy từ một phase cụ thể nếu trước đó bị gián đoạn.
- `/qa-full-pipeline {issueKey} --no-automation`: Chỉ chạy Phase 0-1 (dừng ở `checklist.md` & `.feature`).
- `/qa-full-pipeline {issueKey} --no-squash`: Không đẩy Squash TM.

## ⚡ Quy Tắc Output File (Output File Rules — Bắt buộc tuân thủ)

> 📌 **1 skill call = 1 lần ghi. Gọi lại skill → ghi đè toàn bộ file output của từng phase.**

| Phase | File Output | Đường dẫn chuẩn | Hành vi khi gọi lại |
|---|---|---|---|
| Phase 1 (Test Design) | checklist.md | `workspace/issues/{issueKey}/test/checklist.md` | **Ghi đè** |
| Phase 1 (Test Design) | Gherkin feature | `workspace/issues/{issueKey}/test/{issueKey}.feature` | **Ghi đè** |
| Phase 2 (Automation) | Test code | `workspace/issues/{issueKey}/test/steps/*.py` | **Ghi đè** từng file |
| Phase 3 (Execution) | Test log | `workspace/issues/{issueKey}/test/result/test-output.log` | **Ghi đè** |
| Phase 3 (Execution) | Report | `workspace/issues/{issueKey}/test/result/report.md` | **Ghi đè** |
| Phase 4 (Summary) | Traceability | `workspace/issues/{issueKey}/trace/matrix.md` | **Ghi đè** |

## 4. Tài nguyên mở rộng (Level 3 - Chỉ mở khi cần)
- 📖 **Tài liệu quy trình & Điều phối (references/):**
  - [qa-operational-rules.md](references/qa-operational-rules.md): Quy chuẩn vận hành QA bắt buộc (BVA/EP, Traceability, API/WS SDK, Log Schema).
  - [workflow.md](references/workflow.md): Chi tiết 5 Phase, Phase Gates, cơ chế Resume, Red Flags và Verification checklist.
  - [pipeline-states.md](references/pipeline-states.md): Quản lý file trạng thái pipeline và xử lý ngoại lệ.

## 5. Ví dụ mẫu (Few-shot Example)
> ⚠️ **LƯU Ý MINH HỌA:** Dữ liệu dưới đây là ví dụ định dạng (formatting template). TUYỆT ĐỐI KHÔNG sao chép số liệu mẫu vào kết quả thực tế.

- **Input:** `/qa-full-pipeline STK-101`
- **Output:**
  ```markdown
  ### 🏁 QA Full Pipeline Hoàn Tất: STK-101
  - **Phase 1 (Test Design):** Đã tạo 12 mục checklist và 5 scenarios BDD.
  - **Phase 2 (Automation):** Đã sinh 5 hàm test Pytest đạt chuẩn POM.
  - **Phase 3 (Execution):** 5/5 PASSED (100%), độ trễ trung bình 120ms.
  - **Phase 4 (Bàn giao):** Ma trận truy vết 1-1 hoàn chỉnh tại `workspace/issues/STK-101/trace/matrix.md`.
  ```

---
