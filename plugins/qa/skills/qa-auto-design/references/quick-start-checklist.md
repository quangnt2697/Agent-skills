# Quick-Start Checklist — qa-auto-design

> **Mục đích:** Đây là tờ giấy nhắc cực ngắn. Đọc file này trước khi bắt đầu thiết kế test script.
> Xem chi tiết từng quy tắc tại các file `references/` tương ứng khi cần.

---

## ⚠️ RANH GIỚI NHIỆM VỤ — qa-auto-design CHỈ THIẾT KẾ, KHÔNG THỰC THI

| ✅ ĐƯỢC làm | ❌ KHÔNG làm |
|---|---|
| Viết `conftest.py`, `test_*.py`, `services/`, `pages/` | Chạy test thực sự trên server UAT |
| Chạy `pytest --collect-only` để kiểm tra cú pháp | Debug lỗi trả về của hệ thống backend |
| Tạo `.env` từ template | Điều tra root cause của API trả lỗi |
| Bàn giao kết quả cho `qa-run-test` | Sửa code thành PASS khi hệ thống sai |

---

## BƯỚC 0 — Reuse-First Codebase Scan (Bắt buộc — trước tất cả)

> 🔗 Áp dụng **7-Rung Ladder** (`cr-code-simplification`) rung 2 — *"Đã có trong codebase? Tái sử dụng."*
> 🛑 **Anti-Bloat:** Tối đa 5 folders gần nhất, chỉ scan `test/steps/`, early exit khi có match.
> 🚫 **Không pull code** — n8n đã pull đầu ngày.

```bash
# 1. Trích xuất prefix (VD: STK-201 -> STK)
PREFIX=$(echo "{issueKey}" | cut -d'-' -f1)

# 2. Tier 1: Quét tối đa 5 folder gần nhất cùng prefix
DIRS=$(ls -td workspace/${PREFIX}-*/test/steps 2>/dev/null | head -5)
grep -rnE "(class .*Service|@pytest\.fixture|class .*Page|def assert_)" $DIRS 2>/dev/null | head -20
# -> Match? DỪNG NGAY, dùng luôn.

# 3. Tier 2 (Fallback nếu Tier 1 rỗng): Top 5 folder gần nhất toàn workspace
RECENT_DIRS=$(ls -td workspace/*/test/steps 2>/dev/null | head -5)
grep -rnE "(class .*Service|@pytest\.fixture|def assert_)" $RECENT_DIRS 2>/dev/null | head -20

# 4. Tier 3: SDK Map chuẩn (Auth, Client core - luôn ưu tiên)
cat plugins/qa/skills/qa-auto-design/references/sdk-map.json
```

| Kết quả | Hành động |
|---|---|
| Tier 1/2: Tìm thấy class/fixture khớp | Import trực tiếp, không viết lại |
| Tier 1/2: Tìm thấy POM cùng màn hình | Kế thừa (extend), chỉ override locator đổi |
| Tier 3: Có trong sdk-map.json | Dùng SDK client chuẩn, không tự wrap thêm |
| Không thấy gì ở cả 3 tier | Viết mới, chuẩn hóa để tái dùng |

Ghi kết quả vào đầu `conftest.py`:
```python
# reuse-scan: Tier1/STK — kế thừa OrderService từ STK-090/test/steps/services/order_service.py
# reuse-scan: Tier3/SDK — dùng DNSEClient, không viết lại HMAC signing
# ponytail: Tier1 match — không viết lại assert_order_status
```

---

## BƯỚC 1 — Xác Định Loại Task (30 giây)

Đọc `{issueKey}.feature` và Jira description → xác định:

| Feature chứa từ nào? | Task Type | Template `.env` cần dùng | Quy tắc riêng |
|---|---|---|---|
| `API`, `REST`, `HTTP`, `endpoint`, `status_code`, `curl` | 🔌 REST API | `env-templates/api.env.example` | 7 assertions bắt buộc |
| `query {`, `mutation {`, `GraphQL`, `graphql`, `operation`, `variables` | 🔷 GraphQL | `env-templates/api.env.example` + `GRAPHQL_ENDPOINT` | 4 nhóm query + 8 assertions, xem [automation_rules.md Section 3.5](automation_rules.md) |
| `WebSocket`, `WS`, `subscribe`, `event`, `stream` | ⚡ WebSocket | `env-templates/ws.env.example` | `@pytest.mark.asyncio`, fail-fast timeout |
| `trang web`, `màn hình`, `click`, `Sidebar`, `Playwright` | 🌐 Web UI | `env-templates/web-ui.env.example` | POM, semantic locators |
| `màn hình di động`, `Mobile`, `Appium`, `app` | 📱 Mobile | `env-templates/web-ui.env.example` | SOM, Appium capabilities |
| `data-accuracy`, `accuracy-reference` trong `data-grounding.json` | 🔍 Data Accuracy | Cùng loại API chính | Verify field-level từ Metabase UAT, xem Quy tắc 3.6 |

> ⚠️ **Nếu feature chưa có tag `@graphql` hay `@rest` rõ ràng:** Scan thêm `checklist.md` dòng `API_TYPE:` (comment đầu file). Nếu vẫn không rõ → hỏi user trước.


---

## BƯỚC 2 — Recon Gate — Đọc SDK Map (2 phút)

```bash
# Đọc SDK Index — nằm cùng skill, tracked bởi git, có ở mọi dự án dùng agent-skills
cat plugins/qa/skills/qa-auto-design/references/sdk-map.json
```

- Xác định class Auth/Client cần import
- Ghi chú `file` và `usage` của từng module cần dùng

---

## BƯỚC 3 — Setup `.env` (1 phút)

```bash
cp plugins/qa/skills/qa-auto-design/references/env-templates/{type}.env.example \
   workspace/issues/{issueKey}/test/.env
```

Điền các giá trị còn thiếu (`BASE_URL`, `API_KEY`, `TEST_ORDER_SYMBOL`, v.v.).

---

## BƯỚC 4 — Tạo Cấu Trúc Thư Mục

Tuân thủ ma trận `folder_structure_blueprint.md`:

```
workspace/issues/{issueKey}/test/
├── pytest.ini            # ← luôn phải có
├── .env                  # ← copy từ template, đã điền
├── conftest.py           # ← copy từ assets/conftest_core.py (top-level)
├── steps/
│   ├── test_{feature}.py # ← file test chính
│   ├── services/         # ← CHỈ cho API/WS
│   ├── pages/            # ← CHỈ cho Web UI
│   └── models/           # ← CHỈ cho API/WS (Pydantic v2)
└── result/               # ← để trống, qa-run-test sẽ ghi vào
```

---

## BƯỚC 5 — Viết `test_*.py` (Checklist mỗi test function)

```python
@pytest.mark.scenario("Tên scenario CHÍNH XÁC trong .feature")
@pytest.mark.jira("{issueKey}")
@pytest.mark.happy_path  # hoặc negative, edge_case, security
def test_ten_scenario(fixture_1, fixture_2):
    """
    Given ...
    When ...
    Then ...
    """
    # [KỊCH BẢN] Mô tả kịch bản test
    # [ĐẦU VÀO] Log tham số kỹ thuật
    status_code, body, headers, elapsed_ms = service.call(payload)
    # [HỆ THỐNG TRẢ RA] Log kết quả thực tế từ hệ thống
    # [KẾT QUẢ] Assert + Log verdict
```

**7 Assertions bắt buộc (REST API):** Request Schema → Status Code → Response Schema → Business Fields → Error Detail (+ Security Negative Invariants: không lộ stack trace/SQL/PII) → SLA → Headers

**8 Assertions bắt buộc (GraphQL):** HTTP Status Code → `errors` field → Response Schema → Selection Set Coverage → Business Fields → Error Message → SLA → Content-Type

**Validation & Security Parity (Bắt buộc — xem [automation_rules.md Section 3.7](automation_rules.md)):**
- Mọi `Scenario Outline` gắn `@validation` / `@negative` / `@edge-case` / `@security` PHẢI ánh xạ đủ 100% dòng `Examples:` sang `@pytest.mark.parametrize(..., ids=...)` (Single-Field Mutation — mỗi case chỉ làm sai đúng 1 trường, trừ Cross-Field).
- Mọi kịch bản `@security` (API / WS / Web / Mobile) PHẢI gắn `@pytest.mark.security` và assert đầy đủ Security Invariants (không rò rỉ stack trace/PII, chặn IDOR/Mass Assignment/CSWSH/XSS/Deep Link trái phép).

**Đối với Scenario `@data-accuracy` (Verify tính chính xác dữ liệu so với Metabase UAT):**
- Đọc `data-grounding.json` → lấy tất cả item có `"kind": "accuracy-reference"`.
- Với mỗi field cần verify:
  1. Trước khi gọi API: query Metabase UAT lấy `current_value` (READ-ONLY, SELECT dữ liệu mới nhất).
  2. Gọi API lấy `api_value = response[field]`.
  3. Assert: `assert api_value == current_value, f"[DATA-MISMATCH] {field}: API={api_value}, Metabase={current_value}"`
- **NGHIÊM CẤM:**
  - So sánh API response với giá trị cũ trong `data-grounding.json` (có thể stale).
  - Hardcode expected value thay vì query Metabase lúc runtime.
  - Bỏ qua assert khi field = null (phải báo lỗi rõ ràng).
- Log format bắt buộc cho data accuracy assertion:
  ```
  [KỊCH BẢN] Verify accuracy trường {field}
  [ĐẦU VÀO] Query Metabase: {sql_query}
  [HỆ THỐNG TRẢ RA] Metabase value={current_value} | API value={api_value}
  [KẾT QUẢ] MATCH / MISMATCH
  ```

---

## BƯỚC 6 — Simplification Pass (trước Quality Gate)

Rà soát theo `cr-code-simplification` Never-Cut List:
- [ ] Mỗi test function có `# test-intent: <mục tiêu>` ở đầu
- [ ] Giá trị biên BVA có `# boundary: <giá trị>` trong test data
- [ ] Không xóa `assert`, `teardown`, error-path check
- [ ] Fixture trùng lặp đã gộp với `# simplify: lý do`
- [ ] Xóa locator/method POM thừa chưa dùng

---

## BƯỚC 7 — Quality Gate Trước Bàn Giao

```bash
pytest "workspace/issues/{issueKey}/test/steps" \
  -o python_files="test_*.py *_test.py" \
  --collect-only
```

✅ **Pass 100%** → Bàn giao cho `qa-run-test`
❌ **Có lỗi cú pháp** → Tự sửa, xem [known-errors-and-fixes.md](known-errors-and-fixes.md)

**Checklist cuối:**
- [ ] Không có `time.sleep()`, `print()`, `@patch` mock
- [ ] Không hardcode URL, token, account, symbol trong code
- [ ] Log format: `[TIMESTAMP] [LEVEL] [SERVICE] [TRACE_ID] - MESSAGE | CONTEXT`
- [ ] Không dùng ký tự cây `├─`, `└─`, `▶` trong log
- [ ] Mỗi Scenario trong `.feature` có đúng 1 test method tương ứng (100% `@security` và `Scenario Outline` `@validation` được phủ đầy đủ bằng `@pytest.mark.parametrize`)
- [ ] Mọi test lỗi/bảo mật đều assert không rò rỉ stack trace/SQL/PII (`assert_no_sensitive_leak`)
- [ ] `# reuse-scan:` comment ở đầu `conftest.py` ghi rõ nguồn kế thừa
