# Quy trình Thiết kế Kịch bản BDD (qa-test-design)

## 1. 7 Nguyên Tắc Vàng Khi Thiết Kế Test
1. **Nghiệp Vụ Là Trung Tâm (Domain-Driven):** Mọi test case cho chứng khoán, fintech bắt buộc tuân thủ quy tắc thị trường (biên độ trần/sàn, bước giá, cờ phiên). Tham chiếu [Cẩm nang nghiệp vụ chứng khoán](../../../../../references/securities-domain-rules.md).
2. **Ngôn Ngữ Miền Thuần Nghiệp Vụ (Ubiquitous Language):** Tuyệt đối KHÔNG đưa biến code, tên file cấu hình (như `MAX_CONNECTOR`, `.env`, `WS_URL`) hay selector automation (`xpath`, `url`) vào Gherkin.
3. **Dữ Liệu Cụ Thể Có Grounding (EE Backstage Style):** Feature file dùng giá trị cụ thể có ảnh hưởng kết quả, lấy từ UAT/`data-grounding.json`, đặt trong data table hoặc `Examples`; token tượng trưng (`TAI_HAN_MUC`, `VUOT_HAN_MUC`, `TRONG_NGUONG`, `VUOT_NGUONG`) chỉ dùng trong `checklist.md`/`data-grounding.json`, không đưa vào feature file.
4. **Chuẩn BVA 3 Giá Trị (3-Value BVA):** Giá trị tài chính, khối lượng, tiền phải test đủ bộ: `{Boundary - ε, Boundary, Boundary + ε}`.
5. **Tham Số Hóa Đa Sàn / Đa Mã (Multi-Symbol Parameterization):** Khi kiểm thử tính năng liên quan đến từ 2 sàn hoặc 2 mã chứng khoán có đặc thù phiên/khung giờ/topic khác nhau, **BẮT BUỘC** phải tách riêng Scenario độc lập hoặc sử dụng `Scenario Outline` kèm bảng `Examples` tham số hóa chi tiết. **CẤM TUYỆT ĐỐI** viết scenario gộp chung làm mờ ranh giới thời gian và kênh dữ liệu.
5b. **Quy Tắc Nội Dung EE Chung Cho Cả 2 Feature File:** Một scenario = một hành vi; tên nêu rõ hành vi; Given→When→Then; mô tả ý định thay vì click UI (UI text trong ngoặc kép); mục tiêu 3–5 steps (tối đa 10); dùng data table/`Scenario Outline`; không dùng `#` comment trong scenario; ngoại lệ chỉ khi thao tác chính là đối tượng test hoặc thêm cặp When/Then trong cùng luồng.
6. **Grounding Dữ Liệu Định Danh Thật:** Mọi dữ liệu định danh (accountNo, symbol, orderId) dùng trong test happy-path/precondition (loại a) phải được tra cứu từ môi trường UAT thật và ghi nhận vào `data-grounding.json`. Nếu không thể, BẮT BUỘC gắn thẻ `[DATA-ASSUMED]` cảnh báo.
7. **Cổng Kiểm Tra Tự Động:** File `.feature` bắt buộc chạy qua script `qa-validate.sh` và tự sửa lỗi cú pháp (Self-fix Loop ≤ 1 vòng duy nhất) trước khi bàn giao.

## 2. Quy Trình 3 Giai Đoạn Thiết Kế

### Giai đoạn 1: Thiết kế Checklist Thực thi (`checklist.md`)
- **Nguồn:** Đọc `workspace/issues/{issueKey}/spec/final.md`.
- **Kiểm kê trường đầu vào (API / WS):** Bắt buộc lập bảng `## Input Field Inventory` liệt kê 100% trường request và áp dụng đủ **14 loại quy tắc validate** trong [input-validation-matrix.md](input-validation-matrix.md).
- **Bảo mật 4 nền tảng (API / WS / Web / Mobile):** Áp dụng đầy đủ danh mục `[P0]`/`[P1]` trong [security-testing-scenarios.md](security-testing-scenarios.md) khớp với `TEST_PROFILE` của task.
- **Phân loại:** Phân bổ vào 7 chiều kiểm thử chuẩn (Bảo mật 4 nền tảng, Validate theo từng loại Field, Quy tắc nghiệp vụ, Toàn vẹn dữ liệu, Đường dẫn chuẩn, Ranh giới BVA, Ngoại lệ & Resilience).
- **Nguyên tắc:** Mỗi item viết bắt đầu bằng động từ hành động, lượng hoá rõ, gán nhãn `[P0]`, `[P1]`, hoặc `[P2]` và ánh xạ `@AC-xx`.
- **Output:** `workspace/issues/{issueKey}/test/checklist.md`

### Giai đoạn 2: Thiết kế Kịch bản BDD Gherkin (Bản tiếng Việt + Bản Backstage nếu cần)

- **Bản chuẩn (tiếng Việt, giữ nguyên):** đúng 1 file `workspace/issues/{issueKey}/test/{issueKey}.feature`; giữ tag và luồng `qa-validate.js`/`qa-auto-design`/`qa-squash-push` hiện tại.
- Chứa 1 khối `Feature:` kèm 3 dòng User Story (As a / I want / So that) nếu bản tiếng Việt.
- Ánh xạ 1-1 từ Checklist sang Gherkin qua `@CL-xxx` và `@AC-xx`.
- Gắn tag bắt buộc: `@smoke`/`@regression`, `@happy-path`/`@negative`/`@edge-case`, `@validation` (cho API/WS), `@security` (cho API/WS/Web/Mobile), `@api`/`@websocket`/`@web-ui`/`@mobile`, `@JIRA-{issueKey}`, `@domain-securities`.
- Dùng `Scenario Outline` + `Examples` cho ma trận validate input (mỗi dòng kiểm thử 1 biến lỗi trên nền payload hợp lệ) và các vector bảo mật.
- Bọc payload JSON vào doc strings (`"""..."""`) nếu cần, không viết trên 1 dòng dài.
- **Quy tắc nội dung EE (áp dụng cả bản tiếng Việt):** one behavior/scenario; 3–5 steps mục tiêu; data table; giá trị cụ thể grounded; không step click UI; không token tượng trưng trong feature.
- **Bản Backstage (tiếng Anh, tạo thêm khi task cần):** `workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` (path phẳng, không `features/`) + `test/backstage/backstage-manifest.json`; cùng tập scenario/thứ tự/data với bản tiếng Việt; scenario tag `@tc-<id>` (existing, immutable) hoặc `@tc-PENDING` (new); xem [backstage-bdd-guidelines.md](backstage-bdd-guidelines.md).
- **Output:** `workspace/issues/{issueKey}/test/{issueKey}.feature` (+ `test/backstage/<camelCase>.feature` & `backstage-manifest.json` nếu có Backstage).

### Giai đoạn 3: Xác minh Cú pháp & Bàn giao
Chạy script kiểm tra định dạng Gherkin, traceability, security & validation coverage:
```bash
node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js --checklist "workspace/issues/{issueKey}/test/checklist.md" "workspace/issues/{issueKey}/test/{issueKey}.feature"
```
- Nếu lỗi: Kích hoạt Self-fix Loop (tối đa 1 vòng duy nhất theo `autonomy-contract.md`).
- Nếu pass: Gợi ý chạy `/qa-auto-design {issueKey}` hoặc `/qa-squash-push {issueKey}`.

## 3. Anti-patterns (Cấm kỵ)
❌ Nhảy thẳng vào viết Gherkin bỏ qua checklist.
❌ Tự động push Squash TM (đó là trách nhiệm của qa-squash-push).
❌ Để lộ biến kỹ thuật, selector UI, hoặc SQL vào kịch bản BDD.
❌ Viết chuỗi step click/nhập UI thay vì mô tả ý định nghiệp vụ + data table.
❌ Dùng giá trị cụ thể không có trong `data-grounding.json`/UAT hoặc dùng token tượng trưng (`TAI_HAN_MUC`) trong feature file.
❌ Đưa `@CL/@AC/@JIRA` vào file Backstage hoặc tự bịa/sửa `@tc-`.
❌ Tự bịa mã chứng khoán hoặc giá vi phạm biên độ sàn của Sở giao dịch.
❌ Viết scenario gộp chung nhiều sàn hoặc nhiều mã chứng khoán có đặc thù phiên/khung giờ/topic khác nhau vào cùng một Scenario thay vì tách riêng độc lập hoặc dùng `Scenario Outline` kèm `Examples`.

## 4. Cờ Đỏ Cảnh Báo (Red Flags)
- File `.feature` chứa cú pháp kỹ thuật: `#submit-btn`, `//button`, `SELECT *`.
- Scenarios quá dài (> 10 steps) hoặc lặp chu kỳ Given/When/Then.
- Thiếu các ca kiểm thử biên (BVA) hoặc negative cases.
- Bỏ qua bước xác minh `qa-validate.sh`.

## 5. Xác minh (Verification Checklist)
- [ ] Tồn tại `checklist.md` (có `<!-- TEST_PROFILE: ... -->`, bảng `Input Field Inventory` cho API/WS, đủ bảo mật 4 nền tảng phù hợp, gán P0/P1/P2).
- [ ] Đã thực hiện data grounding, có file `data-grounding.json` trong `test/fixtures/`.
- [ ] Tồn tại `{issueKey}.feature` (1 khối Feature, có User Story).
- [ ] Mọi Scenario ánh xạ 1-1 về checklist, có gắn tags chuẩn (`@security`, `@validation`, `@negative`, `@edge-case`, `@boundary`).
- [ ] Nội dung tuân thủ EE: một hành vi/scenario, 3–5 steps, data table, giá trị cụ thể grounded UAT; không token tượng trưng trong feature.
- [ ] Dữ liệu định danh đã được grounded vào UAT hoặc ghi assumption trong `data-grounding.json`/manifest.
- [ ] Sạch bóng biến code, selector, query SQL.
- [ ] Pass 100% khi chạy `qa-validate.js`.
- [ ] Nếu có bản Backstage: `test/backstage/<camelCase>.feature` + `backstage-manifest.json` tồn tại, cùng nội dung scenario/data; `qa-validate.js --backstage` exit 0; `@tc-`/`@tc-PENDING` đúng quy tắc.

---

---

## 6. Lưu Ý JIT `price_type` & Phạm Vi Kiểm Định Backstage
- Với scenario giá CK chạy Pytest regression khác ngày giao dịch, giữ cơ chế `price_type`/refresh `data-grounding.json` theo `qa-operational-rules.md`; dữ liệu cụ thể trong `.feature` không thay thế JIT.
- `qa-validate.js --backstage` chỉ chạy kiểm tra Backstage (path, tag, manifest, nội dung EE); các gate G1/G2/Tracking/Security/Validation chỉ chạy trên bản tiếng Việt `{issueKey}.feature`.
