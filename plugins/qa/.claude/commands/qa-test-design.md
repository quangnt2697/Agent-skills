---
description: "Thiết kế test artifacts — checklist kiểm thử thực thi và BDD Gherkin feature files"
---

Kích hoạt skill qa-test-design theo vai trò QA/SDET.
Tuân thủ quy trình 3 giai đoạn: Thiết kế Checklist (checklist.md) → Thiết kế Kịch bản BDD Gherkin (bản tiếng Việt + bản Backstage nếu cần) → Xác minh cú pháp (qa-validate.js) & Bàn giao.
KHÔNG được bỏ qua Giai đoạn 1 — checklist là nguồn sự thật duy nhất cho phạm vi kịch bản.

## Nguồn đầu vào

1. **Ưu tiên cao nhất:** Đọc file `workspace/issues/{issueKey}/spec/final.md` nếu tồn tại.
   - File này là **single source of truth** sau khi import từ Jira, đã qua phân tích và interview.
   - Sử dụng trực tiếp các sections: Business Rules, Acceptance Criteria, User Flow, Form & Input, Edge Cases, API endpoints... làm đầu vào cho checklist.
   - Nhận diện loại task từ header `**Loại task:**` (APP/WEB/API) để điều chỉnh chiều kiểm thử phù hợp.
2. **Nếu không có final.md:** Hỏi user cung cấp spec, PRD, hoặc mô tả yêu cầu.

## Quy trình

1. **Giai đoạn 1: Thiết kế Checklist thực thi:**
   - Ghi header `<!-- TEST_PROFILE: ... -->` (`QA-PROFILE-API`, `QA-PROFILE-WS`, `QA-PROFILE-UI`, `QA-PROFILE-STATE`, ...).
   - Với API / WebSocket: **BẮT BUỘC** lập bảng `## Input Field Inventory` kiểm kê 100% trường đầu vào và áp dụng đầy đủ **14 loại quy tắc validate** trong `plugins/qa/skills/qa-test-design/references/input-validation-matrix.md`.
   - Với mọi bề mặt **API / WS / Web / Mobile**: **BẮT BUỘC** đối chiếu danh mục bảo mật `[P0]`/`[P1]` trong `plugins/qa/skills/qa-test-design/references/security-testing-scenarios.md`.
   - Phân nhóm theo **7 chiều kiểm thử** (Bảo mật 4 nền tảng P0, Validate theo từng loại Field P0/P1, Quy tắc nghiệp vụ P0, Toàn vẹn dữ liệu P1, Đường dẫn chuẩn P0, Ranh giới BVA P0/P1, Ngoại lệ & Resilience P2).
   - Viết từng item bắt đầu bằng động từ hành động, lượng hoá cụ thể, gán nhãn `CL-xxx`, `@AC-xx` và `P0/P1/P2`.
   - Lưu tại `workspace/issues/{issueKey}/test/checklist.md`.
2. **Giai đoạn 2: Thiết kế Kịch bản BDD Gherkin (1 hoặc 2 file song song):**
   - **Bản chuẩn tiếng Việt:** ánh xạ 1-1 từ checklist sang scenarios Given/When/Then trong 1 file `workspace/issues/{issueKey}/test/{issueKey}.feature`; giữ tags `@CL-xxx`, `@AC-xx`, `@JIRA-{issueKey}`, `@smoke/@regression`, `@happy-path/@negative/@edge-case`, `@validation`, `@security`.
   - **Quy tắc nội dung EE dùng chung cho cả 2 bản:** một scenario = một hành vi; Given→When→Then; mô tả ý định thay vì click UI (UI text trong ngoặc kép); mục tiêu 3–5 steps (tối đa 10); dùng data table/`Scenario Outline` + `Examples`; dữ liệu cụ thể có ảnh hưởng kết quả grounded UAT (không dùng token tượng trưng `TAI_HAN_MUC`/`VUOT_HAN_MUC` trong feature); không `#` comment trong scenario (ngoại lệ file tiếng Việt: `# [DATA-ASSUMED]` ngay trên `Scenario:`).
   - **Bản Backstage (khi task cần Backstage/Playwright BDD):** tạo thêm `workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` (tiếng Anh, path phẳng không có `features/`) + `workspace/issues/{issueKey}/test/backstage/backstage-manifest.json` (`features[]`). Tag scenario: `@tc-<id>` (existing, immutable) hoặc `@tc-PENDING` (new, đúng chữ hoa); không tự bịa số `tc-`; không đưa `@CL/@AC/@JIRA` vào file Backstage; cùng tập scenario/thứ tự/data với bản tiếng Việt. Chi tiết: `plugins/qa/skills/qa-test-design/references/backstage-bdd-guidelines.md`.
   - Sử dụng `Scenario Outline` + `Examples` (≥ 2 dòng/bảng, mỗi dòng chỉ làm sai đúng 1 trường trên nền hợp lệ) cho ma trận `@validation` và `@security`.
3. **Giai đoạn 3: Xác minh Cú pháp & Bàn giao:**
   - Chạy `node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js --checklist workspace/issues/{issueKey}/test/checklist.md workspace/issues/{issueKey}/test/{issueKey}.feature` (kiểm định cú pháp, traceability, `@security` 4 nền tảng, `Input Field Inventory` & `@validation` API/WS) và tự sửa lỗi cú pháp (Self-fix Loop ≤ 1 vòng duy nhất).
   - Nếu có bản Backstage: chạy `node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js --backstage workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` (kiểm tra path, `@tc-*`, manifest, nội dung EE); không chạy `qa-auto-design`/`qa-squash-push` trên file Backstage.
   - Bàn giao 2-3 artifacts và hướng dẫn chạy `/qa-auto-design {issueKey}` để sinh code hoặc `/qa-squash-push {issueKey}` để đẩy lên Squash TM.

## Output

- Checklist: `workspace/issues/{issueKey}/test/checklist.md`
- Kịch bản BDD: `workspace/issues/{issueKey}/test/{issueKey}.feature`
- (Nếu có Backstage) `workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` + `workspace/issues/{issueKey}/test/backstage/backstage-manifest.json`

## Quy tắc

1. Checklist và file `.feature` bản chuẩn **BẮT BUỘC** viết bằng tiếng Việt; riêng file Backstage viết bằng tiếng Anh (Notes tiếng Việt trong manifest). Sử dụng thuật ngữ chuyên ngành chứng khoán, fintech, ngân hàng, tài chính.
2. Mỗi scenario trong file `.feature` bản chuẩn phải truy vết được về 1 item trong checklist; file Backstage ánh xạ `linkedCL`/`linkedAC` trong `backstage-manifest.json`.
3. KHÔNG tạo code automation và KHÔNG tự động push Squash TM — việc đó thuộc về `/qa-auto-design` và `/qa-squash-push`.
4. BẮT BUỘC sinh 1 file checklist + 1 file `.feature` tiếng Việt; tạo thêm tối đa 1 file Backstage + manifest khi task cần Backstage/Playwright BDD.

## 🔒 Scope Boundaries & Immutable Hard Stops (Bắt buộc tuân thủ 100%)

1. **CHỈ LÀM (TIER 2 - ARTIFACT-ONLY):** Lệnh này CHỈ làm nhiệm vụ thiết kế `checklist.md`, `{issueKey}.feature` và (nếu cần) `backstage/<camelCase>.feature` + `backstage/backstage-manifest.json` trong thư mục `workspace/issues/{issueKey}/test/`.
2. **TUYỆT ĐỐI CẤM (STRICT FORBIDDEN):** 
   - TUYỆT ĐỐI CẤM viết mã test tự động (Python/Playwright/Pytest, conftest.py, services/, pages/).
   - TUYỆT ĐỐI CẤM tự ý push lên Squash TM hoặc thực thi test lên server.
   - CẤM can thiệp vào bất kỳ file mã nguồn nào ngoài thư mục `workspace/issues/{issueKey}/test/`.
3. **ĐIỀU KIỆN DỪNG (HARD STOP):** Sau khi chạy `qa-validate.js` kiểm tra cú pháp Gherkin thành công, DỪNG LẠI NGAY và xuất trình kết quả. CẤM tự động kích hoạt `/qa-auto-design` hay `/qa-squash-push`.
