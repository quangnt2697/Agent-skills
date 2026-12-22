---
description: "Sinh mã automation test từ Gherkin file và checklist, xác minh cú pháp và cấu trúc."
---

Kích hoạt skill qa-auto-design. Đọc file SKILL.md của skill qa-auto-design để thực hiện đúng workflow 4 giai đoạn tinh gọn.

$ARGUMENTS chứa Jira issue key (VD: G3PTP-16825).

## Nguồn đầu vào

1. **File .feature:** `workspace/issues/{issueKey}/test/{issueKey}.feature`
2. **File checklist:** `workspace/issues/{issueKey}/test/checklist.md`
3. **Mã nguồn hệ thống:** Quét codebase để tìm và tái sử dụng code của developer (module auth, signature, token, websocket client)

## Quy trình 4 Giai Đoạn

1. **Giai đoạn 1: Khảo sát & Kế thừa (Recon & Context Setup):**
   - Áp dụng Blueprint thư mục chuẩn tại `workspace/issues/{issueKey}/test/`.
   - Nhận diện Task Type (`🌐 WEB`, `🔌 API`, `⚡ WebSocket`, `📱 Mobile`).
   - Kế thừa cấu hình `.env` 3 tầng (Root → Sibling → Local).
   - Code Recon Gate: Quét và tái sử dụng trực tiếp code dev có sẵn. Nếu là Web UI: tự động chạy Playwright headless qua `node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js discoverWebUILocators {issueKey} {targetPage}` (hoặc `inspectWebPage`) trên Host Bridge để soi DOM/screenshot thật mà KHÔNG yêu cầu quyền `Full access` hay tự mở trình duyệt trong sandbox. Với chứng khoán: chỉ dùng Metabase UAT (`${METABASE_UAT_DB_TIMESCALE_ID}`, ưu tiên v3 fallback v2).

2. **Giai đoạn 2: Thiết kế Kiến trúc & Tầng Đối tượng (POM / Service Design):**
   - Tách biệt nghiêm ngặt: Assertions CHỈ nằm ở tầng Test, KHÔNG ở Page/Service.
   - Thiết kế Page Object (Web UI) hoặc Service Client / Pydantic DTOs (API/WS).
   - Cấu hình `conftest.py` với logging chuẩn 4 thẻ tiếng Việt và teardown an toàn.

3. **Giai đoạn 3: Sinh Mã Kiểm thử (Test Script Generation):**
   - Sinh code test trong `workspace/issues/{issueKey}/test/steps/test_*.py` bao phủ 100% scenario trong file `.feature`.
   - Ánh xạ đủ 100% `Scenario Outline` + `Examples` gắn `@validation` / `@negative` / `@edge-case` / `@security` sang `@pytest.mark.parametrize(..., ids=...)` theo Single-Field Mutation (không gộp hoặc rút gọn ca lỗi); gắn `@pytest.mark.security` và assert Security Negative Invariants (không rò rỉ stack trace/SQL/PII theo `automation_rules.md` Section 3.7).
   - Gắn decorators truy vết `@pytest.mark.scenario`, `@pytest.mark.cl`, `@pytest.mark.jira`.
   - No-mock policy trên UAT: gọi Real Base URLs (`openapi-uat`, `ws-openapi-uat`).
   - Áp dụng các testing patterns: Smart waits, Trigger-Listen-Verify (Order States).

4. **Giai đoạn 4: Thẩm định Cú pháp, Lint & Bàn giao (Validation & Handoff):**
   - Rà soát code sạch (không `print()`, không comment rác, assertions đúng tầng).
   - Chạy `pytest "workspace/issues/{issueKey}/test/steps" -o python_files="test_*.py *_test.py" --collect-only` và `node ${AGENT_SKILLS_HOME:-.}/scripts/qa/qa-lint.js {issueKey}` (xác minh cú pháp, số test, parity `@security` và `@pytest.mark.parametrize`).
   - Bàn giao mã test và hướng dẫn chạy `/qa-run-test {issueKey}` để thực thi toàn trình và xuất báo cáo.

## Output

- Test scripts & Fixtures: `workspace/issues/{issueKey}/test/steps/test_*.py` và `conftest.py`
- Cấu hình runner: `workspace/issues/{issueKey}/test/pytest.ini`

## Quy tắc Bắt buộc

1. BẮT BUỘC tuân thủ Blueprint cấu trúc thư mục chuẩn tại `workspace/issues/{issueKey}/test/`, TUYỆT ĐỐI KHÔNG tự nghĩ ra file/thư mục lạ ngoài blueprint.
2. BẮT BUỘC áp dụng cơ chế kế thừa env 3 tầng, tái sử dụng credentials (`api-key`, `api-secret`, `token`, URLs) mà không bắt user nhập lại.
3. BẮT BUỘC tìm và tái sử dụng code API/WebSocket có sẵn của dev (Code Recon Gate). KHÔNG viết lại từ đầu.
4. Nếu file `.feature` chưa tồn tại, yêu cầu user chạy `/qa-test-design` trước.
5. Không ôm đồm chạy full suite test hay xuất file `report.md` — việc đó thuộc về `/qa-run-test`.
6. Hỗ trợ chế độ sửa nhanh `--fix-only <test_name|file>`: chỉ sửa đúng file lỗi, bỏ qua `reuse-scan`/`discoverWebUILocators`, ghi `fixAttempts` vào `workspace/issues/{issueKey}/test/result/run-history.jsonl`; tối đa 1 vòng sửa cho cùng `errorSignature` (không reset khi gọi lại skill).
7. Tất cả output viết bằng TIẾNG VIỆT (trừ code và tags).

## 🔒 Scope Boundaries & Immutable Hard Stops (Bắt buộc tuân thủ 100%)

1. **CHỈ LÀM (TIER 3 - TEST MUTATION):** Lệnh này CHỈ làm nhiệm vụ sinh và hoàn thiện mã kiểm thử tự động (Pytest, Playwright, POM, fixtures) trong thư mục: `workspace/issues/{issueKey}/test/` (hoặc `tests/`).
2. **TUYỆT ĐỐI CẤM (STRICT FORBIDDEN):** 
   - TUYỆT ĐỐI CẤM can thiệp hoặc sửa đổi mã nguồn ứng dụng sản phẩm (`src/`, `app/`, `internal/`).
   - CẤM ôm đồm thực thi full test suite hay xuất file `report.md` — việc đó thuộc về `/qa-run-test`.
3. **ĐIỀU KIỆN DỪNG (HARD STOP):** Sau khi chạy `pytest --collect-only` kiểm tra cú pháp test hợp lệ, DỪNG LẠI NGAY và xuất trình kết quả. CẤM tự ý kích hoạt `/qa-run-test`.
