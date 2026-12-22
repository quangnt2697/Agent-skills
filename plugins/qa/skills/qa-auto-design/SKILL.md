---
name: qa-auto-design
description: "Sinh mã Automation Test Code (Python/Pytest/Playwright theo chuẩn POM/Service) từ feature files và scenarios đã có, áp dụng Reuse-First Scan. Dùng khi cần viết test code, tạo Page Object, Service layer hoặc generate automation test."
metadata:
  version: "1.0.0"
  short-description: "Sinh mã kiểm thử tự động (Automation Test Code) từ kịch bản G..."
---

# Thiết Kế & Sinh Mã Automation Test (qa-auto-design)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 3 (TEST MUTATION) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** `{issueKey}.feature` và `checklist.md` đã tồn tại. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `check-sdk.js` exit 0; `reuse-scan.json` tồn tại; `pytest --collect-only` exit 0; `qa-lint.js` exit 0.

## ⚠️ RANH GIỚI NHIỆM VỤ (Bắt buộc đọc trước)

| ✅ qa-auto-design LÀM | ❌ qa-auto-design KHÔNG LÀM |
|---|---|
| Đọc `.feature`, thiết kế kiến trúc test | Chạy test thực sự lên server UAT |
| Viết `conftest.py`, `services/`, `pages/`, `test_*.py` | Debug lỗi hệ thống backend trả về |
| Chạy `pytest --collect-only` (kiểm tra cú pháp) | Điều tra root cause của API fail |
| Tạo `.env` từ template, ghi biến cần thiết | Sửa code để ép test từ FAIL → PASS |
| Bàn giao mã hoàn chỉnh cho `qa-run-test` | Thực thi test và viết báo cáo kết quả |

> ⚠️ **QUY TẮC KHÔNG TỰ SUY DIỄN (No-Inference Rule — luôn bật):**
> - **NGHIÊM CẤM** tự số suy diễn / assumed / guess expected value trong assertions khi không có cơ sở trong Jira.
> - **Nguồn duy nhất hợp lệ** cho giá trị `assert ... == X`: Acceptance Criteria / mô tả task Jira / Gherkin `Then` đã thiết kế.
> - Nếu Jira chưa mô tả rõ → ghi comment `# NEEDS-SPEC` và dừng để hỏi lại trước khi tiếp tục.
> - Đây là tương đương với quy tắc 1.9 (Self-fix Loop): không bao giờ sửa assertion để ép match response thực tế (green-washing).

**Khi có test fail sau khi `qa-run-test` chạy:** Bàn giao cho Developer (nếu lỗi hệ thống) hoặc cập nhật script qua `qa-auto-design` nếu script bị lỗi kỹ thuật (ImportError, fixture sai).

**Chế độ sửa nhanh `--fix-only <test_name|file>` (Quick Patch):** khi User chọn sửa 1 lỗi script cụ thể, bỏ qua `reuse-scan.js`/`discoverWebUILocators`, chỉ sửa đúng file test/POM đang lỗi, chạy `pytest <file> --collect-only` + `qa-lint.js`, ghi vết vào `workspace/issues/{issueKey}/test/result/run-history.jsonl` (`fixAttempts`, `fixedFiles`, `verdict`). **Tối đa 1 vòng sửa cho cùng `nodeId`/`errorSignature`**; nếu cùng lỗi lặp lại (`fixAttempts >= 1`) → cưỡng chế DỪNG, trình bảng cho User quyết định. Bộ đếm lưu bền vững trong `run-history.jsonl`, KHÔNG reset khi gọi lại skill.

## 1. Khi nào dùng?
- Đã có kịch bản BDD Gherkin (`workspace/issues/{issueKey}/test/{issueKey}.feature`) và Checklist kiểm thử (`checklist.md`).
- Cần sinh mã kiểm thử tự động phân tầng (POM/Service layer + Test steps) bằng Pytest/Playwright.
- Thẩm định cú pháp test (`pytest --collect-only`) trước khi bàn giao cho `qa-run-test`.

**Khi KHÔNG sử dụng:**
- Chưa có kịch bản Gherkin hoặc Checklist → dùng `qa-test-design` trước.
- Chỉ cần chạy test suite và xuất báo cáo kết quả → dùng `qa-run-test`.
- Cần debug lỗi hệ thống hoặc tìm root cause → Bàn giao cho Developer hoặc dùng `cr-review-code-and-quality`.

## 2. Quy trình 6 Giai đoạn Thực thi

- **Giai đoạn 0 (Preflight Gate):**
  - Kiểm tra `sha256` của `.feature` so với `workspace/issues/{issueKey}/.pipeline-state.json`.
  - Chạy `node ${AGENT_SKILLS_HOME:-.}/scripts/qa/check-sdk.js` (dừng nếu thiếu dependency). Nếu task API/WS → đọc [sdk-map.json](references/sdk-map.json) trước khi tạo Service mới.

- **Giai đoạn 1 (Reuse Scan & Recon):**
  - Đọc `workspace/issues/{issueKey}/test/fixtures/data-grounding.json` nếu tồn tại. Sử dụng dữ liệu định danh đã grounding.
  - Khảo sát mã nguồn tái sử dụng bằng script tất định:
    ```bash
    node ${AGENT_SKILLS_HOME:-.}/scripts/qa/reuse-scan.js {issueKey} "từ_khóa_từ_feature"
    ```
  - Ghi kết quả vào `workspace/issues/{issueKey}/test/reuse-scan.json`. Dùng code tái sử dụng theo JSON này.
  - Lấy dữ liệu chứng khoán: chuỗi ưu tiên bắt buộc là `fixture valid_order_symbol` (nguồn Metabase UAT) → `getSecuritiesFixture` (n8n) → `.env`.
  - Web UI: Chạy qua Host Runner Bridge bằng `node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js discoverWebUILocators {issueKey} {targetPage} '{"authType":"trading|dashboard","scopeSelector":"...","steps":[...]}'` (tự verify strict-mode `matchCount === 1`, phân vùng `modal/form/table/nav/main`, hỗ trợ `TRADING_*` & `DASHBOARD_*`, không cắt cụt 80 phần tử) hoặc `runAgentBrowser` / `inspectWebPage`. Khi có repo FE cục bộ (`dnse-trading`...), kết hợp đọc `data-testid`/`id`/`name` từ code rồi verify trên DOM thật (tránh dính tên icon AntD như `"team Partners"`). Gặp 401/403 hoặc cookie phức tạp trên Antigravity IDE có thể bổ trợ `chrome-devtools`. **CẤM** tự mở Chromium trực tiếp trong shell sandbox và **CẤM** yêu cầu `Full access`.

- **Giai đoạn 2 (Thiết kế Kiến trúc Phân tầng):**
  - Tạo Page Object Model (Web UI) hoặc Service Client (API/WS, kế thừa SDK có sẵn).
  - Áp dụng kết quả Reuse Scan (`reuse-scan.json`): import trực tiếp, chỉ viết mới những thứ chưa có.
  - Toàn bộ assertions BẮT BUỘC nằm ở tầng test, không để lọt vào tầng POM/Service.

- **Giai đoạn 3 (Sinh Mã Kiểm thử `test_*.py`):**
  - Ánh xạ 1-1 từng Scenario Gherkin thành test case. Sử dụng marker ID liên kết: `@pytest.mark.cl("CL-xxx")`.
  - **Bao phủ 100% Validation / Edge / Negative / Security (BẮT BUỘC — xem [automation_rules.md Section 3.7](references/automation_rules.md)):**
    - Mọi `Scenario Outline` gắn `@validation`, `@negative`, `@edge-case`, `@security` BẮT BUỘC ánh xạ đầy đủ từng dòng `Examples` sang `@pytest.mark.parametrize(..., ids=...)` kèm marker `@pytest.mark.validation` / `@pytest.mark.security` / `@pytest.mark.negative` / `@pytest.mark.edge_case`. **CẤM** rút gọn, gộp nhiều trường sai vào 1 payload đơn lẻ, hoặc bỏ sót dòng kiểm thử.
    - Mọi test lỗi (`4xx`/`5xx`) và bảo mật BẮT BUỘC assert **Security Negative Invariants** (đúng `status_code` + `errorCode`/`message`, KHÔNG rò rỉ stack trace/SQL/PII, KHÔNG ghi đè trường Mass Assignment, KHÔNG trả dữ liệu chéo tài khoản IDOR/WS).
  - Gắn tag, decorator và áp dụng chuẩn ghi log 4 thẻ tiếng Việt (`[KỊCH BẢN]`, `[ĐẦU VÀO]`, `[HỆ THỐNG TRẢ RA]`, `[KẾT QUẢ]`).
  - Gắn comment `# test-intent: <mục tiêu>` đầu mỗi test function.
  - Toàn bộ tham số kiểm thử gọi từ `.env` hoặc fixture động. Cấm hardcode (`https?://`, `wss?://` ngoài `.env`).
  - **GraphQL Task — BẮT BUỘC tham chiếu [automation_rules.md Section 3.5](references/automation_rules.md) trước khi sinh mã:**
    - Thiết kế đủ 4 nhóm: `full_query`, `partial_query`, `empty_query`, `invalid_query`.
    - Thực hiện đủ 8 bước assertions cho mỗi test case.
    - Assertions lấy expected value **nguyên văn** từ Jira. **NGHIÊM CẤM** tự suy diễn hoặc green-washing.

- **Giai đoạn 4 (Simplification Pass — trước khi bàn giao):**
  - Xác nhận **Never-Cut List**: không xóa assert, teardown, boundary `[P0]`, error-path check.
  - Kiểm tra comment `# test-intent:` có ở đầu mỗi test function chưa.
  - Xóa locator/method thừa trong POM chưa được dùng đến.

- **Giai đoạn 5 (GATE: Thẩm định Cú pháp, Lint & Bàn giao):**
  - Chạy lệnh kiểm tra cú pháp và ngữ nghĩa test:
    ```bash
    pytest "workspace/issues/{issueKey}/test/steps" -o python_files="test_*.py *_test.py" --collect-only
    node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-lint.js {issueKey}
    ```
  - `qa-lint.js` sẽ kiểm tra: Phủ đủ Scenario, bảo toàn `@security` và `Scenario Outline` parametrize, cấm sleep/mock/hardcode, assert đúng tầng.
  - Nếu có lỗi cú pháp/lint file test vừa sinh ➤ Tự sửa tối đa 1 vòng duy nhất trong test/ (tuân thủ autonomy-contract.md).
  - Cập nhật kết quả vào `workspace/issues/{issueKey}/.pipeline-state.json`; DỪNG và gợi ý `/qa-run-test`.

## ⚡ Quy Tắc Output File (Output File Rules — Bắt buộc tuân thủ)

> 📌 **1 skill call = 1 lần ghi. Gọi lại skill → ghi đè hoàn toàn các file đã sinh.**

| File Output | Đường dẫn chuẩn | Hành vi khi gọi lại |
|---|---|---|
| conftest.py | `workspace/issues/{issueKey}/test/steps/conftest.py` | **Ghi đè** hoàn toàn |
| Test steps | `workspace/issues/{issueKey}/test/steps/test_*.py` | **Ghi đè** từng file tương ứng |
| Service layer | `workspace/issues/{issueKey}/test/steps/services/*.py` | **Ghi đè** từng file tương ứng |
| Page Object (Web UI) | `workspace/issues/{issueKey}/test/steps/pages/*.py` | **Ghi đè** từng file tương ứng |

**Quy tắc:**
- **KHÔNG** tạo file mới với suffix (_v2.py, _new.py, ...).
- **KHÔNG** append vào file cũ — luôn overwrite hoàn toàn.
- File chưa tồn tại → tạo mới đúng đường dẫn. File đã tồn tại → ghi đè không cần xác nhận.

## 3. Tài nguyên mở rộng (Level 3 - Chỉ mở khi cần)

- **SDK & Checklist nhanh:** [sdk-map.json](references/sdk-map.json) (đọc trước cho API/WS) · [quick-start-checklist.md](references/quick-start-checklist.md)
- **Assets & Fixtures mẫu:** [conftest_core.py](assets/conftest_core.py) · [conftest_template.py](assets/conftest_template.py) · [fixtures_api.py](assets/fixtures_api.py) · [fixtures_ws.py](assets/fixtures_ws.py) · [fixtures_web_ui.py](assets/fixtures_web_ui.py) · [fixtures_mobile.py](assets/fixtures_mobile.py) · [api_ws_service.py](assets/api_ws_service.py) · [test_api_example.py](assets/test_api_example.py) · [web_ui_pom.py](assets/web_ui_pom.py) · [mobile_app_pom.py](assets/mobile_app_pom.py)
- **Env Templates:** [api.env.example](references/env-templates/api.env.example) · [ws.env.example](references/env-templates/ws.env.example) · [web-ui.env.example](references/env-templates/web-ui.env.example)
- **Hướng dẫn kỹ thuật:** [automation_rules.md](references/automation_rules.md) · [shared_fixtures_and_env.md](references/shared_fixtures_and_env.md) · [test_logging_guidelines.md](references/test_logging_guidelines.md) · [folder_structure_blueprint.md](references/folder_structure_blueprint.md) · [order_state_testing.md](references/order_state_testing.md) · [recon_guide.md](references/recon_guide.md) · [known-errors-and-fixes.md](references/known-errors-and-fixes.md)

## 4. Ví dụ mẫu (Few-shot Example)
> ⚠️ **LƯU Ý MINH HỌA:** Dữ liệu dưới đây là ví dụ định dạng (formatting template). TUYỆT ĐỐI KHÔNG sao chép số liệu mẫu vào kết quả thực tế.

- **Input:** Scenario Gherkin: `Scenario: Đặt lệnh mua cổ phiếu hợp lệ`
- **Output:** Test step trong `test_orders.py` (toàn bộ tham số lấy từ `.env` / fixture, không hardcode):
  ```python
  import os
  from decimal import Decimal
  import pytest

  @pytest.mark.scenario("Đặt lệnh mua cổ phiếu hợp lệ")
  @pytest.mark.cl("CL-001")
  @pytest.mark.jira("STK-101")
  @pytest.mark.happy_path
  def test_buy_order_success(order_service, uat_account, valid_order_symbol):
      """
      Given khách hàng có thông tin xác thực hợp lệ
      When đặt lệnh mua cổ phiếu với tham số hợp lệ từ fixture
      Then hệ thống tạo lệnh thành công và trả về trạng thái RECEIVE
      """
      # [KỊCH BẢN] Đặt lệnh mua cổ phiếu hợp lệ
      symbol = os.getenv("TEST_ORDER_SYMBOL", valid_order_symbol.get("symbol"))
      price = str(Decimal(os.getenv("TEST_ORDER_PRICE", str(valid_order_symbol.get("reference_price")))))

      qty = int(os.getenv("TEST_ORDER_QTY", "100"))

      # [ĐẦU VÀO] Gửi yêu cầu đặt lệnh mua
      payload = {"account": uat_account, "symbol": symbol, "price": price, "qty": qty}
      status_code, body, headers, elapsed_ms = order_service.place_order(payload)

      # [HỆ THỐNG TRẢ RA] Phản hồi từ hệ thống
      # [KẾT QUẢ] Kiểm tra mã phản hồi và trạng thái lệnh
      assert status_code == 200
      assert body["data"]["status"] == "RECEIVE"
      assert elapsed_ms < 2000  # SLA
  ```

---
