# Quick-Start Checklist — qa-test-design

> **Mục đích:** Tờ nhắc cực ngắn. Đọc trước khi bắt đầu thiết kế test.
> Xem chi tiết kỹ thuật tại [workflow.md](workflow.md) và [qa-testing-checklist.md](qa-testing-checklist.md) khi cần.

---

## ⚠️ RANH GIỚI NHIỆM VỤ — Chỉ thiết kế artifacts, KHÔNG viết code test

| ✅ LÀM | ❌ KHÔNG LÀM |
|---|---|
| Thiết kế checklist.md + .feature | Viết conftest.py, test_*.py, services/ |
| Chạy qa-validate.sh (cú pháp Gherkin) | Chạy test thực sự hoặc debug hệ thống |
| Bàn giao cho qa-auto-design | Tự động push Squash TM (→ dùng qa-squash-push) |

---

## BƯỚC 0 — Kiểm Tra Đầu Vào (30 giây)

```bash
# Kiểm tra spec đã tồn tại chưa
ls workspace/issues/{issueKey}/spec/final.md
```

Nếu chưa có spec → Dừng, yêu cầu dùng `ba-spec` hoặc `ba-interview-me` trước.

---

## BƯỚC 1 — Khởi Tạo Thư Mục (tự động)

```bash
bash ${AGENT_SKILLS_HOME:-.}/plugins/qa/skills/qa-test-design/assets/qa-init.sh {issueKey} --type=api,ws
```

Tạo sẵn: `test/conftest.py`, `test/fixtures/` (nạp fixtures lắp ghép theo type), `test/steps/` và `test/result/`

---

## BƯỚC 2 — Đọc Spec & Nhận Diện Domain

- Đọc `workspace/issues/{issueKey}/spec/final.md`
- Nếu domain **chứng khoán/fintech** → đọc thêm [securities-domain-rules.md](../../../../../references/securities-domain-rules.md)
- Xác định loại task:

| Spec mô tả gì? | Kỹ thuật áp dụng |
|---|---|
| Giới hạn số, khối lượng, giá | BVA 3 giá trị (dưới/tại/trên biên) |
| Phân loại đầu vào (loại tài khoản, loại lệnh) | Equivalence Partitioning (EP) |
| Luồng nghiệp vụ nhiều bước | State Transition Testing |
| Quy tắc kết hợp (VD: tier × quota) | Decision Table |

### ⚠️ Nhận Diện Loại API (BẮT BUỘC trước khi viết checklist)

Xác định rõ loại API từ spec Jira theo bảng dưới. Sai loại → checklist thiếu nhóm test.

| Dấu hiệu nhận diện trong Jira/Spec | Loại API | Tag Gherkin bắt buộc | Nhóm kịch bản bắt buộc |
|---|:---:|---|---|
| Mô tả `GET/POST/PUT/DELETE`, `endpoint`, `HTTP status`, `Request Body`, `Response JSON`, `curl` | **REST API** | `@api @rest` | Happy path, Negative (4xx/5xx), Security (auth), BVA (input params) |
| Mô tả `query { }`, `mutation { }`, `GraphQL`, `operation`, `selection set`, `__schema`, `variables` | **GraphQL** | `@api @graphql` | Full query, Partial query, Empty/No query, Invalid query (4 nhóm bắt buộc) |
| Mô tả `WebSocket`, `subscribe`, `event`, `stream`, `channel`, `msgpack` | **WebSocket** | `@websocket` | Connect/Auth, Event payload, Disconnect, Data isolation |
| Mô tả cả REST lấn GraphQL trong cùng task | **Mixed** | `@api @rest @graphql` | Bắt buộc cover đủ nhóm kịch bản của cả 2 loại |
| Tồn tại `spec/tracking-plan.json` (hoặc `manifest.tracking.enabled = true`) | **Client Tracking (Snowplow)** | `@tracking @TRK-xx` | Trigger/Naming `io_encapital_*`, Iglu schema & Bad Rows, Parity Web/iOS/Android, Non-fire/Dedupe, Error, PII masking *(không có file thì SKIP)* |

**Cách nhận diện nhanh — scan keyword trong Jira description:**
```
REST  : "endpoint", "status code", "curl", "Request Body", "HTTP"
GraphQL: "query {", "mutation {", "graphql", "operation name", "variables", "__typename"
WS    : "subscribe", "event", "channel", "stream", "disconnect"
```

> ℹ️ **Nếu không xác định được loại:** Hỏi user trước khi tiếp tục. Đây là Critical Input — sai loại sẽ dẫn đến thiết kế test sai toàn bộ.

---

## BƯỚC 3 — Thiết Kế `checklist.md`

- Ghi dòng đầu `<!-- TEST_PROFILE: ... -->` (VD: `QA-PROFILE-API`, `QA-PROFILE-WS`, `QA-PROFILE-UI`).
- Với API/WS: **BẮT BUỘC** tạo bảng `## Input Field Inventory` kiểm kê 100% trường đầu vào và tra ma trận **14 loại input field** tại [input-validation-matrix.md](input-validation-matrix.md).
- Với mọi bề mặt (API / WS / Web / Mobile): **BẮT BUỘC** đối chiếu danh mục bảo mật `[P0]`/`[P1]` tại [security-testing-scenarios.md](security-testing-scenarios.md).

Phân bổ vào **7 chiều** (mỗi item: động từ hành động + lượng hóa + nhãn `CL-xxx` + `@AC-xx` + `P0/P1/P2`):

```markdown
<!-- TEST_PROFILE: QA-PROFILE-API -->
## Input Field Inventory (API / WS)
| # | Field | Vị trí | Kiểu | Required | Ràng buộc | Liên trường |
|---|---|---|---|---|---|---|

## Bảo mật [P0] (API / WS / Web / Mobile)
- [P0] CL-001 @AC-01 Xác minh hệ thống từ chối khi thiếu/sai/hết hạn token (401) và chặn IDOR/Mass Assignment/Injection

## Validate Đầu Vào Theo Từng Loại Field [P0/P1]
- [P0] CL-002 @AC-01 Xác minh từ chối khi thiếu/null từng trường required và sai quy tắc liên trường
- [P1] CL-003 @AC-01 Xác minh từ chối sai kiểu dữ liệu (Type Confusion), sai format/regex/precision/overflow

## Quy tắc nghiệp vụ [P0]
- [P0] CL-004 @AC-01 Xác minh <rule cụ thể từ spec>

## Toàn vẹn dữ liệu [P1]
- [P1] CL-005 @AC-01 Xác minh response schema đúng cấu trúc JSON định nghĩa

## Đường dẫn chuẩn (Happy Path) [P0]
- [P0] CL-006 @AC-01 Xác minh <luồng chính thành công>

## Ngoại lệ & Lỗi [P1]
- [P1] CL-007 @AC-01 Xác minh <xử lý lỗi cụ thể>

## Ranh giới BVA [P0/P1]
- [P0] CL-008 @AC-01 Xác minh tại biên trên (TAI_HAN_MUC), vượt biên (VUOT_HAN_MUC) và dưới biên (DUOI_HAN_MUC)
```

---

## BƯỚC 3.5 — Data Grounding

- Xác định các loại **(a) Dữ liệu định danh/precondition** cần thiết (account, symbol, orderId...).
- Truy vấn lấy giá trị thật từ UAT theo chuỗi ưu tiên (n8n `getSecuritiesFixture`, Metabase SQL `metabaseRunSql`, API GET).
- Zero-mutation: TUYỆT ĐỐI không gọi các lệnh thay đổi dữ liệu (POST, UPDATE, DELETE).
- Lưu kết quả vào `workspace/issues/{issueKey}/test/fixtures/data-grounding.json`.
- Ghi chú: Nếu timeout/lỗi, chuyển sang fallback và nhớ gắn nhãn `[DATA-ASSUMED]` khi viết Gherkin ở Bước 4.

### ⚠️ Verify Tính Chính Xác Dữ Liệu Response (Response Data Accuracy — BẮT BUỘC khi Jira yêu cầu)

Nhận diện task cần verify data accuracy khi Jira có bất kỳ từ khóa nào:
`"chính xác"`, `"trúng khớp"`, `"consistency"`, `"so sánh"`, `"match"`, `"dữ liệu đúng"`, `"verify data"`

Khi nhận diện → BẮT BUỘC thiết kế thêm nhóm kịch bản `@data-accuracy` trong checklist và feature:

```markdown
## Toàn vẹn dữ liệu [P0] — Data Accuracy
- [P0] Xác minh từng trường dữ liệu trong response API khớp với giá trị tương ứng trong Metabase UAT
- [P0] Xác minh không có trường nào trong response bị null/thiếu khi Metabase UAT có giá trị
- [P1] Xác minh dữ liệu mới nhất (freshness) — response khớp record mới nhất từ Metabase
```

Muốn Gherkin mẫu → xem [gherkin-patterns.md Section 10](gherkin-patterns.md#10-verify-data-accuracy-so-s%C3%A1nh-response-api-v%E1%BB%9Bi-metabase-uat).

---

## BƯỚC 4 — Viết `{issueKey}.feature`

**Quy tắc cứng khi viết Gherkin (áp dụng cả bản tiếng Việt và bản Backstage):**

- [ ] Đúng 1 khối `Feature:` duy nhất per file
- [ ] Feature có 3 dòng User Story (`As a / I want / So that`) nếu bản tiếng Việt
- [ ] Mỗi Scenario có tags trước dòng `Scenario:`
- [ ] Bản tiếng Việt (`test/{issueKey}.feature`) giữ tags: `@JIRA-{issueKey}` + `@CL-xxx` + `@AC-xx` + 1 trong `@smoke/@regression` + 1 trong `@happy-path/@negative/@edge-case` + `@security` (cho API/WS/Web/Mobile) + `@validation` (cho API/WS)
- [ ] Bản Backstage (`test/backstage/<camelCase>.feature`) chỉ dùng tag `@tc-<id>` (existing, immutable) hoặc `@tc-PENDING` (new); không tự bịa số `tc-`; không tự thêm `@CL/@AC/@JIRA`; path phẳng không có `features/`
- [ ] Không có từ kỹ thuật: `xpath`, `css`, `SQL`, `url`, `.env`, `os.getenv`
- [ ] Dùng giá trị cụ thể grounded UAT trong data table/`Examples`; không dùng token tượng trưng `TAI_HAN_MUC`/`VUOT_HAN_MUC` trong feature file
- [ ] Một scenario = một hành vi; mục tiêu 3–5 steps (tối đa 10); không step click/nhập UI thay vì mô tả ý định; UI text trong ngoặc kép
- [ ] Không dùng `#` comment trong scenario (ngoại lệ file tiếng Việt: `# [DATA-ASSUMED]` ngay trên `Scenario:`); file Backstage dùng `dataAssumption` trong manifest
- [ ] Không lặp chu kỳ Given → When → Then → **Given** (vi phạm GWT order)
- [ ] Nếu có bản Backstage: tạo thêm `test/backstage/<camelCase>.feature` + `test/backstage/backstage-manifest.json`; hai file cùng tập scenario/thứ tự/data; chạy `qa-validate.js --backstage <file>` PASS

Tham khảo mẫu theo task type: [gherkin-patterns.md](gherkin-patterns.md)

---

## BƯỚC 5 — Xác Minh Cú Pháp & Bàn Giao

```bash
node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-validate.js \
  --checklist "workspace/issues/{issueKey}/test/checklist.md" \
  "workspace/issues/{issueKey}/test/{issueKey}.feature"
```

✅ **`"status": "pass"`** → Gợi ý chạy `/qa-auto-design {issueKey}`
❌ **`"status": "fail"`** → Đọc `failures[]`, tự sửa lỗi cú pháp vừa sinh, chạy lại (tối đa 1 vòng duy nhất theo autonomy-contract.md); nếu vẫn lỗi thì DỪNG và báo user
