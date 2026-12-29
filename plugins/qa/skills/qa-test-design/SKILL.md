---
name: qa-test-design
description: "Thiết kế bộ artifacts kiểm thử phi-mã-nguồn gồm Checklist kiểm thử thực thi (checklist.md) và kịch bản BDD Gherkin (.feature) từ đặc tả nghiệp vụ. Dùng khi cần lập test plan, phân tích ma trận 6 trục, tạo checklist hoặc viết kịch bản BDD trước khi lập trình automation."
metadata:
  version: "1.0.0"
  short-description: "Thiết kế Checklist kiểm thử và kịch bản BDD Gherkin từ spec..."
---

# Kỹ Năng Thiết Kế Kiểm Thử QA (qa-test-design)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** `workspace/issues/{issueKey}/spec/final.md`; dữ liệu chứng khoán tra từ Metabase UAT/TimescaleDB (read-only). Thiếu input thì DỪNG và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `checklist.md` và `{issueKey}.feature` tồn tại, ánh xạ 1-1 qua `@CL-xxx`, `qa-validate.js` exit 0, không bịa mã chứng khoán.

## ⚠️ RANH GIỚI NHIỆM VỤ & KHI NÀO DÙNG

| ✅ qa-test-design LÀM | ❌ qa-test-design KHÔNG LÀM |
|---|---|
| Đọc `spec/final.md`, phân tích test profile & ma trận 6 trục | Viết code Python/Pytest/Playwright (`conftest.py`, `services/`, `pages/`) |
| Tra cứu dữ liệu thật UAT (read-only) vào `data-grounding.json` | Chạy test lên server hoặc debug lỗi hệ thống backend |
| Thiết kế `checklist.md` + BDD `{issueKey}.feature` và chạy `qa-validate.js` | Tự sửa spec/assertion gốc hoặc viết báo cáo kết quả chạy test |

- **Dùng khi:** Đã có `workspace/issues/{issueKey}/spec/final.md`, cần tạo `checklist.md` + `{issueKey}.feature` trước `qa-auto-design` hoặc `qa-squash-push`. *(Với ticket ≥ 2 profile hoặc luồng khớp lệnh ORS/ký quỹ, có thể bật `/plan`.)*
- **Khi KHÔNG sử dụng:** Chưa có spec rõ ràng → Dùng `ba-spec` / `ba-interview-me`. Đã có `.feature` và cần viết code test → Dùng `qa-auto-design`.

## 1. Định tuyến 6 Test Profiles & Ma trận 7 Trục Bao phủ

Nhận diện profile từ `spec/testability-manifest.json`, `spec/tracking-plan.json` hoặc `spec/final.md`:

| Mã Profile | Phạm vi áp dụng | Trọng tâm Kiểm thử & Tài nguyên |
|---|---|---|
| **QA-PROFILE-API** | REST / GraphQL / OpenAPI | Input Field Inventory (14 loại field), Schema, OWASP API Security (Auth/IDOR/Mass Assignment/TOCTOU), Idempotency, `Decimal`, mã lỗi ([input-validation-matrix.md](references/input-validation-matrix.md), [security-testing-scenarios.md](references/security-testing-scenarios.md)) |
| **QA-PROFILE-WS** | WebSocket / MDDS | WS Frame/Field Validation (Loại 13), OWASP/CSWSH/Topic IDOR/Token Revoke, ngưỡng Normal/VIP/Ultimate, reconnect ([05-market-data-mdds.md](../../../../references/securities/05-market-data-mdds.md)) |
| **QA-PROFILE-UI** | Web Trading & Mobile App (iOS/Android) | Hiển thị theo phiên, validation, khóa double-click, đồng bộ UI↔API, Web Security (XSS/CSRF/Storage/Bypass) & Mobile Security MASVS (Biometric/DeepLink/Storage/Pinning) ([security-testing-scenarios.md](references/security-testing-scenarios.md)) |
| **QA-PROFILE-STATE** | Vòng đời lệnh / ORS / Margin | Pending→New→Partial→Filled/Cancelled/Rejected, giữ/giải tỏa sức mua, TOCTOU ([03-order-lifecycle-and-ors.md](../../../../references/securities/03-order-lifecycle-and-ors.md), [06-traditional-margin.md](../../../../references/securities/06-traditional-margin.md), [07-deal-based-margin.md](../../../../references/securities/07-deal-based-margin.md)) |
| **QA-PROFILE-DATA** | TimescaleDB v3/v2 / OpenAPI DB | Parity 11 topics KRX MDDS, value drift, ưu tiên v3 fallback v2 (`recon_guide.md`, `db-timescale-reconciler`) |
| **QA-PROFILE-TRACKING** | App/Web Client Tracking (Snowplow / Iglu `io_encapital_*`) | **Chỉ bật khi tồn tại `spec/tracking-plan.json` (hoặc `testability-manifest.json` có `tracking.enabled: true`); ngược lại MẶC ĐỊNH SKIP.** Kiểm thử trigger timing, Iglu schema chống Bad Rows, non-fire/dedupe, PII masking, parity Web/iOS/Android ([qa-testing-checklist.md](references/qa-testing-checklist.md)) |

Quét mỗi `[BR-xx]` và `[AC-x.y]` qua **Ma trận 7 Trục** (chi tiết tại [qa-testing-checklist.md](references/qa-testing-checklist.md), [input-validation-matrix.md](references/input-validation-matrix.md), [security-testing-scenarios.md](references/security-testing-scenarios.md)):
1. **Lớp 1 (`@happy-path`, `@persona`):** Phân khúc Normal/VIP/Ultimate, tiểu khoản 1 vs 6 ([08-persona-matrix.md](../../../../references/securities/08-persona-matrix.md)).
2. **Lớp 2 (`@boundary`, `@bva`):** Biên giá (Sàn-1, Sàn, TC, Trần, Trần+1, Tick size), biên KL (0, lẻ 1–99, chẵn 100, MAX, MAX+100), độ dài chuỗi, `min/max` số học, kích thước mảng, hạn mức connector/stream.
3. **Lớp 3 (`@domain-matrix`):** Sàn (HOSE/HNX/UPCoM/Phái sinh) × Phiên (ATO/Liên tục/ATC/PLO/Nghỉ) × Trạng thái mã (Normal/CR/CA/RES/SUS) qua `Scenario Outline`.
4. **Lớp 4 (`@validation`, `@negative`, `@edge-case`):** **BẮT BUỘC** lập bảng `Input Field Inventory` cho 100% trường request API/WS và phủ đủ quy tắc theo **14 loại input field** (Omitted/Null/Empty, Type Confusion, Format/Regex, Overflow/Precision, Enum/Date Range, Array/Nested/Pagination, Headers/WS Frame, Cross-Field) — mỗi case đơn trường chỉ làm hỏng đúng 1 trường trên nền payload hợp lệ.
5. **Lớp 5 (`@state-concurrency`):** Hủy/sửa sai trạng thái, concurrency vét sức mua, idempotency (trùng key cùng/khác payload).
6. **Lớp 6 (`@resilience`):** Mất kết nối WS, reconnect tự động, Watchdog timeout, SLA.
7. **Lớp 7 (`@security`):** **BẮT BUỘC** cho mọi bề mặt **API / WS / Web / Mobile** (tham chiếu [security-testing-scenarios.md](references/security-testing-scenarios.md) đồng bộ với `security-code-audit`): API (Auth/IDOR/BFLA/Mass Assignment/Injection/TOCTOU/SSRF/CORS/Error Leak/GraphQL DoS), WS (CSWSH/Origin/Topic IDOR/Mid-session Revoke/Frame Flooding), Web (XSS/CSRF/Clickjacking/Cookie-Storage/Client Bypass/Open Redirect), Mobile (Biometric-PIN Bypass/Local Storage-Logcat/FLAG_SECURE/Deep Link-WebView/TLS Pinning/Lifecycle).

## 2. Quy trình 3 Giai đoạn Thực thi Ngay

- **Giai đoạn 1 — Thiết kế `checklist.md`:**
  - Đọc `spec/final.md` (+ `testability-manifest.json` và `spec/tracking-plan.json` nếu có), ghi dòng đầu `<!-- TEST_PROFILE: ... -->`.
  - Với task **API / WS**, **BẮT BUỘC** tạo mục `## Input Field Inventory` liệt kê 100% trường đầu vào (vị trí, kiểu, required, min/max/regex/enum, liên trường) trước khi viết item kiểm thử ([input-validation-matrix.md](references/input-validation-matrix.md)).
  - Gán ID `CL-001`, ưu tiên `[P0]` (Boundary/Security/Tiền/Race/Required Validation) · `[P1]` (Happy/Negative UX/Format/Type Confusion) · `[P2]` (Phụ/Resilience), gắn tag **`@AC-xx`** để truy vết đủ Happy + Negative + Boundary + Security cho mỗi bề mặt API/WS/Web/Mobile. Nếu `QA-PROFILE-TRACKING` được bật, phủ 100% `TRK-xx` trong `spec/tracking-plan.json` kèm tag `@TRK-xx` và `@tracking`.
- **Giai đoạn 1.5 — Data Grounding UAT ([data-grounding.md](references/data-grounding.md)):**
  - Tra cứu dữ liệu THẬT từ Metabase/TimescaleDB UAT (mã CK, tài khoản, mã lệnh) và ghi vào `workspace/issues/{issueKey}/test/fixtures/data-grounding.json`.
  - Nếu ticket có keyword đối chiếu dữ liệu (`"chính xác"`, `"trúng khớp"`, `"consistency"`, `"so sánh"`), ghi thêm reference values (`"kind": "accuracy-reference"`) và gắn nhóm `@data-accuracy`.
- **Giai đoạn 2 — Thiết kế Feature File (1 hoặc 2 bản song song):**
  - **Bản chuẩn (tiếng Việt, giữ nguyên):** `workspace/issues/{issueKey}/test/{issueKey}.feature` — map 1-1 với `checklist.md` qua `@CL-xxx`, gắn tag bắt buộc `@smoke`/`@regression`, `@happy-path`/`@negative`/`@edge-case`/`@validation`/`@security`, `@api`/`@websocket`/`@web-ui`/`@mobile`, `@JIRA-{issueKey}`, `@domain-securities`, và `@AC-xx` (mỗi AC phủ đủ Happy, Negative, Boundary để pass `qa-validate.js`).
  - **Quy tắc nội dung dùng chung cho cả 2 bản (theo EE Backstage):** một scenario = một hành vi; Given→When→Then; mô tả ý định không mô tả click UI (UI text trong ngoặc kép); 3–5 steps (tối đa 10); dùng data table/`Scenario Outline` + `Examples`; dữ liệu cụ thể có ảnh hưởng kết quả (grounded UAT), **không dùng token tượng trưng**; không `#` comment trong scenario (ngoại lệ file tiếng Việt: `# [DATA-ASSUMED]` ngay trên `Scenario:`; file Backstage dùng `dataAssumption` trong manifest). Ngoại lệ: thao tác chính là đối tượng test hoặc thêm cặp When/Then trong cùng luồng.
  - **Nếu task cần Backstage/Playwright BDD — tạo thêm bản tiếng Anh:** `workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` (phẳng, **không** có `features/` hay tầng `<module>/`) + `test/backstage/backstage-manifest.json`. Tag scenario theo PDF: `@tc-<id>` (scenario đã có trên Backstage, giữ nguyên, không sửa/xóa) hoặc `@tc-PENDING` (scenario mới, chờ Backstage cấp mã / `yarn bdd:tc:fix`); không tự bịa số `tc-`; không đưa `@CL/@AC/@JIRA` vào file Backstage (traceability ghi manifest + file tiếng Việt). Hai file phải cùng tập scenario/thứ tự/data. Chi tiết: [backstage-bdd-guidelines.md](references/backstage-bdd-guidelines.md).
  - Gom các ca validate input theo từng nhóm trường (Omitted/Null, Type/Format, BVA/Cross-Field, Injection/Mass Assignment) và các ca bảo mật bằng `Scenario Outline` + `Examples` (≥ 2 dòng/bảng, mỗi dòng kiểm thử đúng 1 biến lỗi trên nền hợp lệ). Nếu có `QA-PROFILE-TRACKING`, gắn thêm `@tracking` + `@TRK-xx` và tách `Scenario Outline` theo `<platform>` (`WEB`/`IOS`/`ANDROID`).
  - **CẤM** biến code, XPath, SQL, `.env` keys; tách hoặc dùng `Scenario Outline` + `Examples` khi có ≥ 2 sàn/mã CK khác phiên. Với GraphQL: thiết kế đủ 4 nhóm `@graphql-full-query`, `@graphql-partial-query`, `@graphql-no-query`, `@graphql-invalid-query` ([gherkin-patterns.md](references/gherkin-patterns.md)). Mọi `Then` lấy nguyên văn AC/Jira; thiếu thì ghi `# NEEDS-SPEC` và DỪNG.
- **Giai đoạn 3 — GATE Thẩm định & Bàn giao:**
  1. Kiểm tra cú pháp & traceability (trên `checklist.md` và `{issueKey}.feature`):
     ```bash
     node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js --checklist workspace/issues/{issueKey}/test/checklist.md "workspace/issues/{issueKey}/test/{issueKey}.feature"
     ```
     Nếu có bản Backstage, kiểm tra thêm: `node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js --backstage "workspace/issues/{issueKey}/test/backstage/<camelCase>.feature"` (không chạy `qa-auto-design`/`qa-squash-push` trên file này).
  2. Kiểm tra quy tắc chứng khoán qua n8n (nếu n8n đang chạy):
     ```bash
     node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js lintDomainGherkin --file "workspace/issues/{issueKey}/test/{issueKey}.feature"
     ```
  3. Ghi ma trận traceability ra `workspace/issues/{issueKey}/trace/matrix.md` và SHA256 vào `.pipeline-state.json`. Gọi lại skill luôn **ghi đè** `checklist.md` và `{issueKey}.feature` (không tạo file `-v2` hay `-new`). Tự sửa cú pháp `.feature` tối đa 1 vòng nếu lỗi; sau khi pass thì **DỪNG** và gợi ý `/qa-auto-design {issueKey}`.

## 3. Tài nguyên Mở rộng (Chỉ mở khi cần)

- **Script & Checklist nhanh:** [qa-init.sh](assets/qa-init.sh) · [qa-validate.sh](assets/qa-validate.sh) · [quick-start-checklist.md](references/quick-start-checklist.md)
- **Tham khảo chuyên sâu:** [input-validation-matrix.md](references/input-validation-matrix.md) (14 loại input field API/WS) · [security-testing-scenarios.md](references/security-testing-scenarios.md) (Security 4 nền tảng API/WS/Web/Mobile) · [data-grounding.md](references/data-grounding.md) · [workflow.md](references/workflow.md) · [qa-testing-checklist.md](references/qa-testing-checklist.md) · [gherkin-patterns.md](references/gherkin-patterns.md) · [securities-domain-rules.md](../../../../references/securities-domain-rules.md) · [backstage-bdd-guidelines.md](references/backstage-bdd-guidelines.md)

## 4. Ví dụ mẫu (Few-shot Example)

> ⚠️ **LƯU Ý MINH HỌA:** Dữ liệu dưới đây là ví dụ định dạng (formatting template). TUYỆT ĐỐI KHÔNG sao chép số liệu mẫu vào kết quả thực tế.

```markdown
<!-- checklist.md (trích) -->
- [P0] CL-001 @AC-01 Xác minh hệ thống TỪ CHỐI lệnh mua khi giá vượt biên độ trần trên HOSE
```

```gherkin
@regression @boundary @negative @domain-securities @JIRA-STK-101 @CL-001 @AC-01
Scenario: Nhà đầu tư không đặt được lệnh mua khi giá vượt biên độ trần
  Given nhà đầu tư có đủ sức mua khả dụng cho lệnh dự kiến
  When nhà đầu tư đặt lệnh mua giới hạn như sau
    | mã  | giá   | khối lượng |
    | SSI | 31.00 | 100        |
  Then hệ thống từ chối lệnh với thông báo "{thông báo lỗi theo spec}"
```

## Xác minh & Phản biện Đối kháng (Verification)
- [ ] `workspace/issues/{issueKey}/test/checklist.md` và `{issueKey}.feature` tồn tại, map 1-1 qua `@CL-xxx`, `qa-validate.js` exit 0.
- [ ] Nếu có bản Backstage: `test/backstage/<camelCase>.feature` + `backstage-manifest.json` tồn tại, cùng scenario/data với bản tiếng Việt, `qa-validate.js --backstage` exit 0, tag `@tc-`/`@tc-PENDING` đúng quy tắc.
- [ ] Với ticket Fintech/Critical: rà lại `spec/final.md` theo Doubt Cycle 5 bước qua `meta-cross-validation` để không sót case negative/concurrency.
