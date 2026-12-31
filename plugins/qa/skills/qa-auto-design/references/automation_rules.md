# Quy Tắc Automation Testing (Playwright + Pytest)

Bộ quy tắc này được Agent tự động tham chiếu khi thực thi skill `/qa-auto-design`.

---

## 1. Quy Tắc Chung (Áp dụng mọi Task Type)

### 1.1. Tách biệt Logic (Mô hình POM / API Object)
- Logic tương tác (UI click, nhập liệu) hoặc Network (gửi API, Connect WebSocket) bắt buộc để ở tầng `pages/` hoặc `services/`.
- Logic xác minh (Assertions) bắt buộc để ở tầng `tests/`. **KHÔNG assert trong Page/Service class.**
- Tầng **Model / DTO Layer** (`models/`): Định nghĩa các lớp Request/Response/Event schema chuẩn **Pydantic v2** (`BaseModel`, `Field`, `@field_validator(..., mode="after")` + `@classmethod`). Dùng `model_validate()` và `model_dump()`. **TUYỆT ĐỐI KHÔNG dùng cú pháp Pydantic v1** (`@validator` đã bị deprecated).

### 1.2. Tái sử dụng Code có sẵn & SDK OpenAPI (API/WebSocket)
- **Ưu tiên tái sử dụng tối đa:** Khi gặp task liên quan đến API hoặc WebSocket, Agent BẮT BUỘC phải tìm và import lại các module client có sẵn thay vì viết mới từ đầu.
- **Quét Bắt Buộc Thư Mục SDK `openapi-tyk/sdk/python/`:**
  - Đối với các dịch vụ OpenAPI (Entrade / DNSE), Agent bắt buộc dò quét thư mục `openapi-tyk/sdk/python/` (thông qua `projects.json`, biến môi trường `OPENAPI_TYK_PATH`, hoặc đường dẫn tương đối).
  - Tái sử dụng `DNSEClient` (`dnse/`), các module `trading-api/`, `marketdata-api/`, `broker-api/`, `websocket-trading/`, `websocket-marketdata/` và tham khảo `examples/`.
- **Cách tìm code có sẵn khác của Dev:**
  - Quét các file `.py` chứa thư viện `requests`, `httpx`, `APIRequestContext`, `websockets`, `websocket-client`.
  - Tìm các file có tên file api giống với tên api trong jira task (VD: task `G3PTP-16810` chứa websocket `event order` → tìm folder chứa `*websocket*` và file `*event order*` hoặc `*order*` trong folder đó).
- **Chỉ viết tầng Test** (`test_*.py`): Import class/function đã có từ SDK hoặc dev code → gọi hàm → thực hiện Assertions.
- **Bổ sung nhỏ nếu cần:** Chỉ thêm wrapper/helper khi code có sẵn thiếu method cụ thể. KHÔNG viết lại toàn bộ client class.

### 1.3. Dữ liệu động (Dynamic Test Data)
- Các dữ liệu bắt buộc unique (Username, Email, OrderId...) phải được sinh động bằng UUID/Timestamp.
- Format: `[prefix]_[testName]_[timestamp]_[random]`
  - VD: `auto_api_createUser_20260805_a8f2@test.com`
- Hỗ trợ chạy parallel: mỗi test method có data riêng biệt, không conflict.

### 1.4. Data-Driven Testing & Symbolic Boundary Mapping
- Sử dụng `@pytest.mark.parametrize` cho các scenario phải kiểm tra nhiều giá trị đầu vào/ra (phản ánh `Scenario Outline` trong Gherkin).
- KHÔNG viết vòng lặp `for` hoặc tạo hàng chục hàm test giống hệt nhau.
- **Ánh xạ Ranh giới Tượng trưng (Symbolic Boundaries):**
  - Theo rule EE Backstage, feature file mới dùng giá trị cụ thể grounded từ UAT trong data table/`Examples`; test code dùng trực tiếp giá trị đó và ground vào `data-grounding.json`. Với feature cũ còn dùng vị trí biên tượng trưng (`TAI_HAN_MUC`, `VUOT_HAN_MUC`, `DUOI_HAN_MUC`, `TRONG_NGUONG`, `VUOT_NGUONG`), test code **TUYỆT ĐỐI KHÔNG** hardcode số cụ thể.
  - BẮT BUỘC gọi `EnvConfig.resolve_boundary(tier, metric_type, boundary_pos)` để tự động tính toán giá trị thực tế lúc runtime dựa trên cấu hình `.env`.
  - Giúp bảo toàn tính độc lập của test suite: khi người dùng thay đổi giá trị trong `.env`, không cần sửa lại bất kỳ dòng code test nào.

### 1.5. Dọn dẹp dữ liệu (Teardown An Toàn)
- Phải xoá data rác đã tạo ra trong quá trình test thông qua pytest fixture (`yield` pattern).
- **BẮT BUỘC dùng khối `try...finally`:** Toàn bộ logic teardown sau `yield` phải nằm trong khối `finally` hoặc bọc `try/except` từng phần tử để đảm bảo dữ liệu luôn được dọn dẹp kể cả khi test case raise exception hoặc assertion thất bại.
- Ví dụ: Test tạo order/user → fixture phải gọi API DELETE/Cancel ở khối teardown. *(Tham khảo [test_api_example.py](../assets/test_api_example.py))*

### 1.6. Quy Tắc Quản Lý Biến Môi Trường & Tuyệt Đối Không Hardcode (.env Mandatory & Zero-Hardcode Rule)
- **TẠO VÀ LƯU GIỮ BIẾN TRONG `.env`:**
  - Toàn bộ các giá trị cấu hình, kết nối, thông tin xác thực và biến kiểm thử (Base URLs, WS URLs, API keys, secrets, tokens, account numbers, test symbols, prices, quantities, timeouts, threshold metrics, broker codes) **BẮT BUỘC** phải được tạo và lưu giữ trong file `.env` (theo mô hình phân tầng: task-local `workspace/issues/{issueKey}/test/.env` hoặc central `agent-skills/.env`).
- **CHỈ ĐƯỢC GỌI TỪ `.env` TRONG TEST SCRIPT:**
  - Trong toàn bộ test script (`test_*.py`, `conftest.py`, `services/`, `pages/`), mã nguồn **CHỈ ĐƯỢC PHÉP** đọc/gọi giá trị từ file `.env` thông qua `os.getenv("VARIABLE_NAME", default_val)` hoặc qua fixture/config loader.
- **TUYỆT ĐỐI NGHIÊM CẤM HARDCODE:**
  - Cấm tuyệt đối việc hardcode trực tiếp vào mã nguồn test: URLs (`https://...`, `wss://...`), credentials, số tài khoản test, mã chứng khoán (nếu không lấy từ market fixture), khối lượng, mức giá, API versions.
- **Quy Trình "Environment First, Script Second":**
  - Khi thiết kế kịch bản test phát hiện cần tham số mới: Agent **BẮT BUỘC** phải thêm biến đó vào file `.env` trước (kèm giá trị mặc định rõ ràng và comment giải thích), sau đó mới viết code gọi biến đó từ test script.
- **Quản lý Token Lifecycle & Caching:**
  - Lấy Auth Token ở session-scoped fixture (`@pytest.fixture(scope="session")`).
  - Hỗ trợ cache file cục bộ để tái sử dụng token giữa các session chạy test khác nhau trong ngày, tránh spam API Login.
- **Quality Gate:** Test script chứa giá trị hardcode thay vì gọi từ `.env` sẽ bị đánh trượt cú pháp và nghiệm thu ngay tại Giai đoạn 4.
- Chi tiết cơ chế xem [shared_fixtures_and_env.md](shared_fixtures_and_env.md).

### 1.7. Quản lý Cấu Trúc Thư Mục Chuẩn (Blueprint)
- Toàn bộ tài nguyên kiểm thử của task BẮT BUỘC nằm trong `workspace/issues/{issueKey}/test/`.
- **CẤM TỰ NGHĨ RA THƯ MỤC:** Tuyệt đối không tự ý tạo các thư mục rời rạc như `src/`, `tests/`, `utils/`, `common/` bên ngoài blueprint.
- Tuân thủ ma trận cho phép theo Task Type: Không sinh `pages/` cho API/WS; Không sinh `services/` cho Web UI.
- Thư mục `result/` chỉ chứa duy nhất 1 file mỗi loại (`junit.xml`, `report.html`, `test-output.log`, `report.md`).
- Thiết lập `pytest.ini` với `pythonpath` chuẩn để import shared fixtures và SDK của dự án.
- Chi tiết sơ đồ cây thư mục và quy định từng file xem [folder_structure_blueprint.md](folder_structure_blueprint.md).

### 1.8. Chất lượng Code (Clean Code & Web-First Assertions)
- Không logic trùng lặp — tạo helper methods cho các hành động lặp đi lặp lại.
- Trước khi deliver code:
  - Xóa toàn bộ `print()`, `console.log()` sinh ra khi debug.
  - Xóa code bị comment (`#`, `"""..."""`).
  - Xóa locator / biến không sử dụng (unused code).
- **TUYỆT ĐỐI CẤM HARD SLEEP:** Không sử dụng `time.sleep()` hoặc `page.wait_for_timeout()`. BẮT BUỘC sử dụng Web-First Auto-Retrying Assertions của Playwright (`expect(locator).to_be_visible()`, `expect(locator).to_have_text()`, v.v.) với polling retry tự động.

### 1.9. Self-fix Loop
- Self-fix Loop chỉ dùng để sửa **lỗi kỹ thuật của script vừa sinh** (ImportError, SyntaxError) với **tối đa 1 vòng duy nhất** theo `autonomy-contract.md`. CẤM tự ý cài package mới qua pip/npm.
- **KHÔNG ĐƯỢC sửa code để ép test case từ FAIL thành PASS.** Nếu test case FAIL vì ứng dụng/API trả kết quả sai so với spec → đó là kết quả hợp lệ, ghi nhận vào báo cáo, KHÔNG can thiệp.

### 1.10. Chuẩn Thiết Kế Log Kiểm Thử (Test Logging Standard)
- **Cấu trúc Thống nhất & Căn Chỉnh Thẳng Hàng:** Toàn bộ log của mọi loại test (API, WebSocket, Database, Web UI, State Transition) bắt buộc tuân theo mẫu cố định:
  ```text
  [TIMESTAMP] [LEVEL] [SERVICE] [TRACE_ID] - MESSAGE | CONTEXT
  ```
  Phần tiền tố `[TIMESTAMP] [LEVEL] [SERVICE] [TRACE_ID] - ` bắt buộc được pad độ rộng cố định để luôn thẳng hàng trên mọi dòng log.
- **4 Quy Tắc Vàng Khi Viết Log:**
  1. **Không log dữ liệu nhạy cảm:** Bắt buộc che (mask) `password`, `token`, `api_secret`, thẻ tín dụng, `cccd`.
  2. **Message phải cố định, Data để vào Context:** Không ghép chuỗi biến động vào `MESSAGE` để phục vụ lọc thống kê. Dữ liệu kỹ thuật đưa vào `CONTEXT` dạng `key="value"`.
  3. **Phân loại Level nghiêm ngặt:** Sử dụng đúng chuẩn `ERROR` (hỏng hóc/test fail), `WARN` (bất thường/chậm), `INFO` (luồng bình thường/kết quả), `DEBUG` (chi tiết nội bộ/raw query).
  4. **Chống trùng lặp & Khởi tạo gọn gàng:** Cấm tuyệt đối `logging.basicConfig(...)` trong test script/conftest (tránh nhân đôi log Pytest). Khởi tạo môi trường chỉ in đúng 1 dòng tóm tắt ở Session Scope.
- **Không Dùng Ký Tự Cây:** Tuyệt đối không dùng các ký tự ASCII tree (`▶`, `├─`, `└─`). Log hiển thị theo dạng flow text tuần tự tự nhiên với 4 thẻ tiếng Việt: `[KỊCH BẢN]`, `[ĐẦU VÀO]`, `[HỆ THỐNG TRẢ RA]`, `[KẾT QUẢ]`.
- **Ghi nhận Full Audit Trail:** File `workspace/issues/{issueKey}/test/result/test-output.log` và bảng trong `report.md` vẫn lưu trữ đầy đủ 100% Request/Response của **CẢ TEST CASE PASSED VÀ FAILED**.
- 📖 **Cẩm nang & Template Chi Tiết Cho Mọi Loại Test/Task:** Bắt buộc tham chiếu và tuân thủ [test_logging_guidelines.md](test_logging_guidelines.md). Không định nghĩa template riêng lẻ trong file này.

### 1.11. Tuyệt Đối Không Mock Server Trên UAT (Real Base URLs Only)
- **NGHIÊM CẤM MOCK TRÊN MÔI TRƯỜNG UAT:** Khi viết auto test script cho OpenAPI (REST API) hoặc WebSocket trên môi trường UAT / Sandbox, Agent **TUYỆT ĐỐI KHÔNG** được sử dụng mock server, mock client, hoặc thư viện giả lập (như `unittest.mock`, `pytest-mock`, `respx`, `responses`, `aioresponses`, WireMock, hay local mock websocket server).
- **Mục tiêu của Automation Test:** Xác thực tính tương thích, độ trễ, handshake SSL và nghiệp vụ thực tế trên hệ thống backend UAT thật. Việc mock server làm mất hoàn toàn giá trị kiểm thử hệ thống (System Integration Testing).
- **Ép buộc trỏ Real Base URLs:**
  - REST API: Bắt buộc gọi trực tiếp `BASE_URL` từ `.env`.
  - WebSocket: Bắt buộc kết nối trực tiếp `WS_URL` từ `.env`.
- **Quality Gate:** Mọi test script chứa mock adapter, decorator `@patch` vào tầng HTTP client, hoặc dựng fake server sẽ bị đánh trượt Quality Gate ngay lập tức.

### 1.12. Pre-generation Code Reconnaissance Gate (Quét Tận Dụng Code Có Sẵn & SDK openapi-tyk)
- Đối với các task OpenAPI (REST API hoặc WebSocket), trước khi sinh bất kỳ code test nào, Agent **BẮT BUỘC** phải thực hiện bước quét mã nguồn (Code Recon) trong toàn bộ workspace/repository:
  1. **Quét SDK `openapi-tyk/sdk/python/`:** Quét toàn bộ thư mục SDK chính thức (thông qua `projects.json`, biến môi trường `OPENAPI_TYK_PATH` hoặc đường dẫn tương đối), trích xuất `DNSEClient`, `trading-api`, `marketdata-api`, `broker-api`, `websocket-trading`, `websocket-marketdata`.
  2. **Quét Auth & Token:** Tìm các file chứa logic đăng nhập, tạo token, quản lý refresh token, hàm ký HMAC/SHA256 signature (`auth`, `token`, `login`, `sign`, `signature`).
  3. **Quét WebSocket Client & Channels:** Tìm WebSocket client, connection manager, helper `subscribe`/`unsubscribe`, hàm decode/unpack msgpack (`websocket`, `ws_client`, `subscribe`, `channel`).
  4. **Quét Enums & Constants:** Tìm các file định nghĩa tên channel, topic, loại lệnh, error code (`channels.py`, `constants.py`, `enums.py`).
- **Quy tắc tái sử dụng bắt buộc:**
  - Import và sử dụng trực tiếp các class, helper, function đã tìm thấy từ SDK hoặc codebase DEV.
  - Chỉ viết thêm class con kế thừa hoặc wrapper method nhỏ khi code có sẵn thiếu chức năng cụ thể.
  - **TUYỆT ĐỐI CẤM** tự viết lại từ đầu các module client/auth mà SDK và codebase đã có.

### 1.13. Liên kết Kịch bản Gherkin Chặt chẽ (Gherkin Traceability Binding)
- Mỗi test function trong file `test_*.py` **BẮT BUỘC** phải có:
  1. Decorator `@pytest.mark.scenario("<Tên scenario chính xác trong .feature>")`
  2. Decorator `@pytest.mark.jira("{issueKey}")`
  3. Docstring trích dẫn nguyên văn kịch bản BDD tương ứng (Given / When / Then) để bảo đảm ma trận truy vết 1-1 giữa code automation và tài liệu Gherkin.

### 1.14. Chỉ Luôn Thiết Kế & Scan Test Trên Metabase UAT (Metabase UAT Strict Policy & Zero-Mutation)
- **Môi trường Duy nhất:** Agent **BẮT BUỘC CHỈ LUÔN** thiết kế kịch bản kiểm thử, quét dữ liệu thị trường (scan/recon) và thực thi test trên môi trường **Metabase UAT** (`${METABASE_UAT_URL}`, Database ID: `${METABASE_UAT_DB_TIMESCALE_ID}`).
- **Khóa Chặn Bảo Mật Tuyệt Đối (Security Gate):**
  - **NGHIÊM CẤM** chạy automation test trên **Metabase Production**.
  - Mã nguồn service/test runner BẮT BUỘC phải cài đặt kiểm tra an toàn:
    ```python
    metabase_url = os.getenv("METABASE_UAT_URL", "")
    current_env = os.getenv("METABASE_ENV", "uat").lower()
    if current_env in ["prod", "production"] or "prod" in metabase_url.lower():
        raise ValueError("[SECURITY_VIOLATION] Nghiêm cấm chạy automation test trên Metabase Production!")
    ```
- **Zero-Mutation Policy:**
  - Mọi câu truy vấn dữ liệu là Native SQL `SELECT` Read-Only để quan sát và đối chiếu.
  - Tuyệt đối KHÔNG chạy câu lệnh sửa đổi (`INSERT`, `UPDATE`, `DELETE`, `DROP`).
  - Tuyệt đối KHÔNG publish message Kafka giả lập lên các topic sàn thật (`Board_event`, `Prices`, `Deem_Trade_Price`) làm lệch phiên của môi trường UAT.

---

## 2. Quy Tắc Chuyên Biệt Cho Web UI Testing (Desktop & Webview)

### 2.1. Cấu hình Browser, Headless & Viewport Chuẩn (Zero-Prompt Host Bridge)
- **Viewport Chuẩn:** Toàn bộ phiên kiểm thử Web UI tự động áp dụng độ phân giải chuẩn Full HD: **`1920x1080`**.
- **Chế độ Headless Mặc định (`HEADLESS=true`):** Mặc định chạy **`headless = True`** (`HEADLESS=true`) thông qua **n8n → Host Runner Bridge** (tiến trình nền chạy trực tiếp trên máy Host ngoài OS Sandbox của Agent) để tự động kiểm tra Web mượt mà mà **KHÔNG CẦN xin quyền `Full access` (`danger-full-access`)** hay bật cửa sổ chiếm màn hình. Chỉ đặt `HEADLESS=false` hoặc `--headed` khi người dùng chủ động yêu cầu mở trình duyệt xem trực tiếp.
- **NGHIÊM CẤM Chạy Browser Trực tiếp Trong Shell Sandbox:** Tuyệt đối không gọi `playwright` / `chromium` trực tiếp trong shell của Agent (sẽ bị macOS Seatbelt chặn MachPort gây lỗi không mở được web). Mọi bước mở web, auto-login dump `locators.json`, chụp ảnh và chạy batch test đều đi qua `n8n-client.js` (`discoverWebUILocators`, `inspectWebPage`, `triggerAsyncTest`). *(Ngoại lệ bổ trợ trên Antigravity IDE: có thể dùng plugin **Chrome DevTools** `chrome-devtools` / `cookie-debugging` để gỡ lỗi 401/403, SameSite cookie hoặc kiểm chứng selector động).*
- **Khởi chạy trình duyệt tương ứng theo task (Browser Selection):**
  - **Cốc Cốc (`coccoc`):** Dùng Chromium engine với `executable_path` trỏ đến binary Cốc Cốc (tự động phát hiện qua `get_coccoc_executable_path()` hoặc cấu hình `COCCOC_BINARY_PATH` trong `.env`). Chạy với cờ `--target-browser=coccoc` hoặc thiết lập `TARGET_BROWSER=coccoc` trong `.env`.
  - **Google Chrome / Microsoft Edge:** Sử dụng channel tương ứng: `channel="chrome"` hoặc `channel="msedge"`.
  - **Chromium (mặc định):** Tự động thêm `--no-sandbox`, `--disable-dev-shm-usage` và tự fallback sang `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` nếu máy chưa tải cache Playwright Chromium.
- **Cơ chế Chốt chặn Auth (Fail-Fast & Zero False-Positive):**
  - Khi đăng nhập thất bại do sai tài khoản/mật khẩu, fixture `authenticated_page` hoặc auth helper **BẮT BUỘC** phải `pytest.fail()` ngay lập tức tại bước Setup.
  - **TUYỆT ĐỐI CẤM** bọc `try...except` nuốt lỗi hoặc chỉ `wait_for_load_state("networkidle")` mà không assert element màn hình chính, tránh hiện tượng test pass ảo.

### 2.2. Quy Trình Thao Tác Bắt Buộc Với Web UI Testing
Khi làm việc với các task kiểm thử Web UI, Agent **BẮT BUỘC** thao tác tự động theo quy trình 4 bước (không cần xin thêm quyền):

1. **Resolve URL & Credentials từ `.env` (Bước 0 — Không hardcode):**
   - **BẮT BUỘC** đọc URL và tài khoản từ `.env`:
     - **Trading Platform (per-feature-branch):** `ISSUE_KEY_URL` (thay `{issueKey}` bằng issueKey thực tế, tự động probe HTTP HEAD 5s, nếu lỗi tự fallback về `WEB_BASE_URL`).
     - **Trading Platform (dev/test ổn định):** `WEB_BASE_URL` + `TRADING_UAT_USERNAME` / `TRADING_UAT_PASSWORD`.
     - **Dashboard/Backoffice:** `DASHBOARD_URL` + `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`.
   - Trong code POM Python, dùng hàm `resolve_web_url(issue_key)` từ [`web_ui_pom.py`](../assets/web_ui_pom.py).

2. **Tự động Mở Web Headless, Chụp Screenshot & Soi DOM Thật qua n8n → Host Bridge:**
   - **Với màn hình cần đăng nhập (Trading Platform hoặc Dadmin Backoffice):**
     ```bash
     node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js discoverWebUILocators {issueKey} {targetPage} '{"authType":"trading|dashboard","scopeSelector":"...","steps":[...]}'
     ```
     *Hỗ trợ `authType: "dashboard"` (tự dùng `DASHBOARD_USERNAME`/`DASHBOARD_PASSWORD` cho Dadmin) và `authType: "trading"` (`TRADING_*`), kiểm chứng đăng nhập thật (fail-fast nếu kẹt trang login), không cắt cụt 80 phần tử (`maxLocators` mặc định `250`), hỗ trợ `steps` mở modal/dropdown, trích `<label for>` + ARIA roles đầy đủ (`combobox`, `menuitem`, `checkbox`, `switch`, `th`), loại bỏ tên icon rác và **kiểm chứng Strict-Mode (`matchCount === 1`)** + nhóm `locatorsByRegion`.*
   - **Với URL bất kỳ cần kiểm tra nhanh (không cần đăng nhập hoặc truyền URL riêng):**
     ```bash
     node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js inspectWebPage "<URL>" '{"issueKey":"{issueKey}","targetPage":"inspect"}'
     ```
   - Host Bridge tự động lưu toàn bộ semantic locators đã verify vào `workspace/issues/{issueKey}/test/fixtures/locators.json` (được `scripts/qa/qa-lint.js` kiểm tra bắt buộc — chặn XPath tuyệt đối và selector sai chuẩn như `combobox[...]`) và ảnh vào `test/result/screenshots/`.

3. **Đọc Kết quả DOM & Ảnh Chụp Để Thiết kế POM:**
   - Đọc file `workspace/issues/{issueKey}/test/fixtures/locators.json` và dùng `read_file` xem ảnh chụp trong `test/result/screenshots/` để đối chiếu layout, nhãn nút, form input và trạng thái hiển thị thật.
   - **NGHIÊM CẤM** tự suy đoán locator mà không qua bước trích xuất DOM thật này.

4. **Chốt Semantic Locators Chuẩn Playwright:**
   - Ưu tiên 1: `page.get_by_role()` (button, link, heading, tab, dialog).
   - Ưu tiên 2: `page.get_by_label()` (form fields).
   - Ưu tiên 3: `page.get_by_placeholder()` (search/input).
   - Ưu tiên 4: `page.get_by_test_id()` (`data-testid`).
   - **NGHIÊM CẤM:** Dùng XPath tuyệt đối dài dòng (`/html/body/div[1]/...`) hoặc CSS selector giòn.

### 2.3. Smart Waits & Auto-retrying Assertions
- Tuyệt đối KHÔNG sử dụng hard sleep (`time.sleep()` hoặc `page.wait_for_timeout()`).
- Luôn sử dụng auto-retrying assertions của Playwright:
  - `expect(locator).to_be_visible()`
  - `expect(locator).to_have_text(...)`
  - `expect(locator).to_be_enabled()`


---

## 3. Quy Tắc Chuyên Biệt Cho API Testing (REST)

Mỗi Test Case API **BẮT BUỘC** thực hiện đủ **7 bước assertions:**

1. **Request Schema:** Xác thực Request Body/Params đúng cấu trúc trước khi gửi (dùng Pydantic model hoặc `jsonschema`). Đảm bảo:
   - Đúng kiểu dữ liệu cho từng field (string, int, float, boolean, array...).
   - Các field bắt buộc (required) phải có mặt.
   - Giá trị nằm trong phạm vi cho phép (enum, min/max, regex pattern).
   - **Negative test:** Cố tình gửi request thiếu field bắt buộc, sai kiểu dữ liệu, vượt giới hạn → kiểm tra API trả về lỗi đúng.
2. **HTTP Status Code:** Kiểm tra exact match (VD: `200 OK`, `201 Created`, `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`).
3. **Response Schema:** Xác thực Response Body đúng cấu trúc JSON Schema / Contract đã định nghĩa (dùng Pydantic model hoặc thư viện `jsonschema`).
4. **Key Business Fields:** Kiểm tra các trường dữ liệu quan trọng bằng exact value hoặc pattern match. Sử dụng Soft Assertions khi kiểm tra nhiều trường cùng lúc.
5. **Error Response Detail (Negative Cases):** Đối với kịch bản lỗi, kiểm tra chính xác `errorCode`, `message` hoặc `details` trả về. KHÔNG chỉ kiểm tra mỗi Status Code.
6. **Response Time / SLA:** Kiểm tra thời gian phản hồi nằm trong ngưỡng cho phép (VD: `< 2000ms`) nếu có yêu cầu SLA.
7. **Headers Check:** Kiểm tra Content-Type (VD: `application/json`) và các Security Headers quan trọng khi cần.

---

## 3.5. Quy Tắc Chuyên Biệt Cho GraphQL API Testing

### Phân Loại Bắt Buộc 4 Nhóm Kịch Bản Tham Số Query

Khi task Jira liên quan đến GraphQL, Agent **BẮT BUỘC** thiết kế đủ 4 nhóm kịch bản kiểm thử tham số query. Thiếu bất kỳ nhóm nào sẽ bị đánh trượt Quality Gate:

| Nhóm | Mô tả | Test function tương ướng |
|---|---|---|
| **Full Query** | Gửi query với đầy đủ tất cả fields và arguments theo spec | `test_graphql_{op}_full_query_*` |
| **Partial Query** | Gửi query với tập field tối giản (bỏ optional fields) | `test_graphql_{op}_partial_query_*` |
| **Empty / No Query** | Gửi body rỗng, `query=""`, thiếu trường `query` | `test_graphql_{op}_empty_query_*` |
| **Invalid Query** | Gửi query sai syntax, sai field, sai kiểu dữ liệu argument | `test_graphql_{op}_invalid_query_*` |

### 8 Bước Assertions Bắt BuỘc Cho Mỗi GraphQL Test

Mỗi test case GraphQL **BẮT BUỘC** thực hiện đủ **8 bước assertions** sau:

1. **HTTP Status Code:** Kiểm tra `200 OK` (GraphQL convention) hoặc `400`/`415` cho số trường hợp syntax error cấp HTTP.
2. **`errors` field check:**
   - Happy path: `assert response_body.get("errors") is None or response_body["errors"] == []`
   - Error path: `assert len(response_body["errors"]) > 0`
3. **Response Schema:** Validate cấu trúc JSON trả về khớp GraphQL schema (đối chiếu Pydantic model).
4. **Selection Set Coverage:** Với Full Query: kiểm tra tất cả fields đã request có mặt trong response. Với Partial Query: kiểm tra chỉ những field yêu cầu xuất hiện.
5. **Key Business Fields:** Assert giá trị cụ thể của các field nghiệp vụ quan trọng (exact value hoặc pattern).
6. **Error Message (Error Cases):** Kiểm tra chính xác nội dung `errors[0].message`, `errors[0].extensions.code` theo spec Jira.
7. **Response Time / SLA:** Kiểm tra latency nằm trong ngưỡng cho phép nếu có yêu cầu SLA.
8. **Content-Type Header:** Kiểm tra response header `Content-Type: application/json`.

### Quy Tắc Không Tự Suy Diễn Kết Quả (No-Inference Rule — BẮT BUỘC)

Khi viết assertion cho GraphQL test, Agent **TUYỆT ĐỐI KHÔNG được tự suy diễn** (infer, assume, guess) kết quả mong đợi. Điều kiện bắt buộc:

- **Nguồn duy nhất cho `Then`:** Nội dung mô tả task Jira (Acceptance Criteria, mô tả API, Gherkin đã thiết kế từ `qa-test-design`).
- **Nếu Jira không có mô tả rõ kết quả:** Dừng lại và đánh dấu `# NEEDS-SPEC: Thiếu mô tả expected value từ Jira`. Không tự đặt giá trị mặc định.
- **NGHIÊM CẤM:** Tự sửa assertion để kết quả match với response thực tế (thay vì từ Jira). Đây là hành vi "green-washing" làm mất giá trị kiểm thử.

```python
# ❌ SAI — Tự suy diễn structure response không có trong Jira
assert response_body["data"]["orders"][0]["status"] == "NEW"  # tự đoán

# ❌ SAI — Tự sửa expected vào match response thực tế (green-washing)
assert response_body["errors"][0]["message"] == "some error"  # lấy từ response debug rồi paste vào

# ✅ ĐÚNG — Lấy expected value nguyên văn từ Acceptance Criteria Jira
assert response_body["errors"][0]["message"] == "Field 'nonExistentField' doesn't exist on type 'Query'"
#  ^--- Lấy chính xác từ Jira AC: "errors[0].message = Field 'nonExistentField' doesn't exist on type 'Query'"

# ✅ ĐÚNG — Đánh dấu khi Jira chưa có mô tả
assert response_body.get("data") is not None  # NEEDS-SPEC: Jira chưa định nghĩa expected fields
```

### Quy Tắc Gửi Request GraphQL

```python
import os
import pytest
import httpx

# ✅ Cấu trúc request GraphQL chuẩn (dùng httpx hoặc requests, lấy endpoint từ .env)
def send_graphql(query: str, variables: dict = None, headers: dict = None):
    endpoint = os.getenv("GRAPHQL_ENDPOINT")  # ← Lấy từ .env, không hardcode
    payload = {"query": query}
    if variables:
        payload["variables"] = variables
    response = httpx.post(endpoint, json=payload, headers=headers or {})
    return response

# ✅ Empty query test
def test_graphql_empty_query_returns_400(graphql_service, auth_headers):
    # [KỊCH BẢN] Gửi body rỗng — Jira AC: Hệ thống trả về HTTP 400 và message lỗi
    response = graphql_service.send(query="", headers=auth_headers)
    # [HỆ THỐNG TRẢ RA]
    # [KẾT QUẢ] Lấy expected từ Jira AC
    assert response.status_code == 400
    body = response.json()
    assert "errors" in body
    assert body["errors"][0]["message"] == "Must provide query string."  # Lấy nguyên văn từ Jira
```

---

## 3.6. Quy Tắc Data Accuracy Verification (Verify Tính Chính Xác Dữ Liệu Response so với Metabase UAT)

### Khi nào kích hoạt?

Bắt buộc áp dụng khi Scenario có tag `@data-accuracy` (xuất phát từ `qa-test-design` phát hiện keyword `"chính xác"`, `"match"`, `"consistency"`, `"verify data"` trong Jira).

### Nguyên tắc Runtime Query (Bắt buộc)

> **KHÔNG** so sánh API response với giá trị đã lưu trong `data-grounding.json` (có thể stale).
> **BẮT BUỘC** query Metabase UAT **lúc runtime** để lấy `current_value` mới nhất trước khi assert.

**Quy trình 3 bước bắt buộc cho mỗi field cần verify:**

```python
import os
import httpx
import pytest

# ✅ Pattern chuẩn cho Data Accuracy Verification
def verify_field_accuracy(field_name: str, api_value, metabase_query: str, logger):
    """
    Verify tính chính xác của 1 field: so sánh API response với Metabase UAT runtime.
    """
    metabase_url = os.getenv("METABASE_UAT_URL")
    db_id = int(os.getenv("METABASE_UAT_DB_TIMESCALE_ID"))

    # Bước 1: Query Metabase UAT lấy current_value (READ-ONLY)
    payload = {"database": db_id, "type": "native", "native": {"query": metabase_query}}
    headers = {"X-Metabase-Session": os.getenv("METABASE_UAT_SESSION_TOKEN")}

    # Kiểm tra không phải Production (Security Gate bắt buộc)
    if "prod" in metabase_url.lower():
        raise ValueError("[SECURITY_VIOLATION] Không được query Metabase Production trong automation test!")

    resp = httpx.post(f"{metabase_url}/api/dataset", json=payload, headers=headers)
    rows = resp.json().get("data", {}).get("rows", [])
    assert rows, f"[DATA-MISSING] Metabase không trả về dữ liệu cho query: {metabase_query}"
    current_value = rows[0][0]  # Lấy giá trị cột đầu tiên

    # Bước 2: Log đầy đủ cả 2 giá trị
    logger.info(
        f"[KỊCH BẢN] Verify accuracy trường {field_name} | "
        f"[ĐẦU VÀO] Query={metabase_query} | "
        f"[HỆ THỐNG TRẢ RA] Metabase={current_value} | API={api_value}"
    )

    # Bước 3: Assert field-level
    assert str(api_value) == str(current_value), (
        f"[DATA-MISMATCH] Trường '{field_name}': "
        f"API trả về '{api_value}', Metabase UAT có '{current_value}'"
    )
    logger.info(f"[KẾT QUẢ] MATCH — {field_name}: {api_value}")
```

### Quy Tắc Assert Toàn Bộ Fields (Full-Field Coverage)

```python
@pytest.mark.scenario("Tất cả fields trong response khớp với Metabase UAT")
@pytest.mark.cl("CL-xxx")
@pytest.mark.data_accuracy
def test_data_accuracy_full_match(api_service, auth_headers, logger):
    # test-intent: Xác minh từng field response khớp chính xác với Metabase UAT (runtime)

    # [KỊCH BẢN] Gọi API
    status_code, body, _, elapsed_ms = api_service.get_entity(headers=auth_headers)

    # [HỆ THỐNG TRẢ RA]
    assert status_code == 200

    # [KẾT QUẢ] Verify từng field bắt buộc — lấy query từ data-grounding.json
    grounding = load_data_grounding()  # đọc data-grounding.json
    for item in grounding["items"]:
        if item["kind"] == "accuracy-reference":
            verify_field_accuracy(
                field_name=item["field"],
                api_value=body["data"].get(item["field"]),
                metabase_query=item["query"],  # query LUÔN chạy runtime
                logger=logger
            )

    # Kiểm tra không có field null khi Metabase có giá trị
    for item in grounding["items"]:
        if item["kind"] == "accuracy-reference":
            assert body["data"].get(item["field"]) is not None, (
                f"[NULL-FIELD] Trường '{item['field']}' = null trong response, "
                f"nhưng Metabase UAT có giá trị '{item['value']}'"
            )
```

### NGHIÊM CẤM (Anti-patterns)

```python
# ❌ SAI — So sánh với giá trị cũ từ data-grounding.json (stale)
assert body["balance"] == grounding_item["value"]  # value có thể đã thay đổi!

# ❌ SAI — Hardcode expected value
assert body["balance"] == 5000000  # không bền vững

# ❌ SAI — Bỏ qua khi field null
if body.get("status") is not None:
    assert body["status"] == current_value  # bỏ qua case null!

# ❌ SAI — Query Metabase Production
metabase_url = "https://metabase.prod.company.com"  # SECURITY VIOLATION!

# ✅ ĐÚNG — Runtime query + assert kể cả null
current_value = query_metabase_uat(item["query"])  # query runtime
assert body.get(item["field"]) is not None, f"[NULL-FIELD] {item['field']} = null"
assert str(body[item["field"]]) == str(current_value), f"[MISMATCH] ..."
```

---

## 3.7. Quy Tắc Automation Cho Input Validation Theo Loại Field & Bảo Mật 4 Nền Tảng (API · WS · Web · Mobile)

> 📖 **Đối chiếu nguồn chuẩn:** Mọi test case `@validation` và `@security` phải ánh xạ 1-1 với `checklist.md` và `{issueKey}.feature` thiết kế từ `plugins/qa/skills/qa-test-design/references/input-validation-matrix.md` và `plugins/qa/skills/qa-test-design/references/security-testing-scenarios.md`.

### 3.7.1. Nguyên Tắc Bắt Buộc Khi Sinh Code Validation & Negative/Edge

1. **Single-Field Mutation (Độc lập từng trường):** Bắt đầu từ `base_valid_payload()` (dữ liệu đã grounding từ UAT/fixture), sau đó mỗi test case trong `@pytest.mark.parametrize` chỉ làm sai **đúng 1 trường** (trừ nhóm Cross-Field) để không che khuất lỗi validation giữa các trường.
2. **Không Rút Gọn `Scenario Outline`:** Số phần tử trong `@pytest.mark.parametrize` PHẢI bằng đúng số dòng `Examples:` trong `.feature`, có `id="..."` rõ ràng (VD: `pytest.param("quantity", True, 400, id="qty_bool_type_confusion")`) để báo cáo hiển thị chính xác từng ca lỗi.
3. **Security Negative Invariants (Chặn Lộ Thông Tin Nội Bộ):** Mọi test negative/validation/security **BẮT BUỘC** gọi helper kiểm tra không rò rỉ nội bộ trên body lỗi:
   ```python
   FORBIDDEN_LEAK_PATTERNS = (
       "traceback (most recent call last)",
       "syntax error at or near",
       "select ",
       "insert into ",
       "sqlalchemy",
       "psycopg",
       "nullpointerexception",
       "at java.",
       "passwordhash",
       "secretkey",
   )

   def assert_no_sensitive_leak(raw_text: str):
       lower = (raw_text or "").lower()
       for pat in FORBIDDEN_LEAK_PATTERNS:
           assert pat not in lower, f"[SECURITY-LEAK] Phản hồi lỗi làm lộ thông tin nội bộ: '{pat}'"
   ```

### 3.7.2. Pattern Data-Driven Validation Cho 14 Loại Input Field (API & WS)

```python
import copy
import pytest

_OMIT = object()

def mutate_payload(base: dict, field: str, value) -> dict:
    """Chỉ làm hỏng đúng 1 trường trên nền payload hợp lệ (Single-Field Mutation)."""
    payload = copy.deepcopy(base)
    if value is _OMIT:
        payload.pop(field, None)
    else:
        payload[field] = value
    return payload

@pytest.mark.scenario("Từ chối yêu cầu khi trường sai kiểu dữ liệu, định dạng hoặc vi phạm biên")
@pytest.mark.cl("CL-VAL-02")
@pytest.mark.validation
@pytest.mark.negative
@pytest.mark.edge_case
@pytest.mark.parametrize("field,bad_value,expected_status", [
    pytest.param("symbol", _OMIT, 400, id="symbol_omitted"),
    pytest.param("symbol", None, 400, id="symbol_null"),
    pytest.param("symbol", "   ", 400, id="symbol_whitespace_only"),
    pytest.param("quantity", 0, 400, id="qty_zero"),
    pytest.param("quantity", -100, 400, id="qty_negative"),
    pytest.param("quantity", 100.5, 400, id="qty_float_for_int"),
    pytest.param("quantity", True, 400, id="qty_bool_type_confusion"),
    pytest.param("quantity", 9_223_372_036_854_775_808, 400, id="qty_int64_overflow"),
    pytest.param("price", "NaN", 400, id="price_nan"),
    pytest.param("fromDate", "2026-02-30", 400, id="date_invalid_calendar"),
])
def test_api_field_validation_matrix(api_service, valid_base_payload, field, bad_value, expected_status):
    # test-intent: Xác minh backend từ chối đúng từng loại lỗi input field và không lộ stack trace
    payload = mutate_payload(valid_base_payload, field, bad_value)
    status_code, body, headers, elapsed_ms = api_service.submit(payload)
    assert status_code == expected_status
    assert_no_sensitive_leak(str(body))
```

### 3.7.3. Pattern Automation Bảo Mật Cho 4 Nền Tảng (`@pytest.mark.security`)

| Nền tảng | Nhóm test bắt buộc phải sinh code khi `.feature` có `@security` | Kỹ thuật Pytest/Playwright/Appium chuẩn |
|---|---|---|
| **REST / GraphQL API** | Auth (`401`), IDOR/BOLA (`403`/`404` dùng 2 session `user_a` vs `user_b`), BFLA, Mass Assignment, Injection (`' OR '1'='1' --`, CRLF), SSRF (`127.0.0.1`), CORS (`Origin: https://evil.example`), TOCTOU | Dùng 2 fixture tài khoản tách biệt từ `.env` (`USER_A_*`, `USER_B_*`); test Mass Assignment phải gọi `GET` xác minh thuộc tính cấm không đổi; test TOCTOU dùng `asyncio.gather` hoặc `concurrent.futures.ThreadPoolExecutor` bắn đồng thời `N` request và assert `success_count == 1` |
| **WebSocket (WS)** | Handshake Auth sai (`401`/`403`), CSWSH (`extra_headers={"Origin": "https://evil.example"}`), Topic IDOR (`user_a` subscribe `accountNo` của `user_b`), Wildcard `*`, Frame quá cỡ / JSON hỏng, Mid-session token revoke | Dùng `websockets.connect(..., additional_headers=...)` (tương thích `websockets >= 14`; fallback `extra_headers` cho bản cũ), bọc `asyncio.wait_for(..., timeout=5.0)`, assert nhận error ACK hoặc `ConnectionClosedError` / `InvalidStatus` (`InvalidStatusCode` ở bản cũ) và `0` event rò rỉ |
| **Web UI (Playwright)** | XSS (Reflected/Stored/DOM), Cookie flags (`HttpOnly`/`Secure`/`SameSite`), Client Storage/URL không lộ PII/secret, Logout + `page.go_back()`, Clickjacking header (`X-Frame-Options`/`CSP`), Client-side bypass | Kiểm tra `page.evaluate("() => window.__xss")` là `None`; đọc `context.cookies()` kiểm tra `httpOnly`/`secure`/`sameSite`; đọc `localStorage`/`sessionStorage` chắc chắn không chứa mật khẩu/PIN/OTP; kiểm tra header response `X-Frame-Options`/`Content-Security-Policy` |
| **Mobile (Appium / Mobile Emulation)** | Biometric cancel / sai PIN lockout, Deep Link độc hại (`driver.execute_script("mobile: deepLink", ...)`), Background vượt idle timeout (`driver.background_app(idle_sec)`), Double-tap chống trùng lệnh, kiểm tra không lộ secret trong log thiết bị | Assert màn hình yêu cầu xác thực lại sau `background_app`; assert Deep Link chứa `accountNo` lạ hoặc `javascript:` bị chặn; dùng `pytest.mark.security` và không hardcode PIN/OTP |

---

## 4. Quy Tắc Chuyên Biệt Cho WebSocket Testing (Event-driven)

1. **Connection State:** Kiểm tra kết nối thành công với Auth chuẩn. Có báo lỗi (401/403) khi Auth sai. Xử lý kịch bản disconnect/reconnect.
2. **Event Payload Schema:** BẮT BUỘC validate JSON Schema của Event message được push về (đối chiếu với tài liệu Jira). Dùng Pydantic v2 model (`EventModel.model_validate(raw)`) hoặc `jsonschema.validate()` — KHÔNG chỉ kiểm tra 1-2 field đơn lẻ.
3. **Luồng & Thứ tự sự kiện (Event Sequence & Timestamp):**
   - BẮT BUỘC kiểm tra các sự kiện được đẩy về phải tuân thủ nghiêm ngặt tính tuần tự về thời gian: Event phát sinh sau phải có timestamp lớn hơn event trước đó và được Client nhận về sau.
   - Các luồng chuyển trạng thái phụ thuộc vào từng nghiệp vụ cụ thể, nhưng **tính hợp lệ về thời gian (Time-series validation)** là tiêu chuẩn kỹ thuật bắt buộc cho mọi message stream.
4. **Data Isolation (Tính cô lập):** User A chỉ nhận event của User A, tuyệt đối không nhận data của User B.
5. **Trạng thái gián đoạn (Disruption):** Test luồng ngắt kết nối (mất mạng) và xác nhận hành vi hệ thống (có hoặc không replay event đã mất).
6. **Async Testing & Fail-fast:** BẮT BUỘC dùng `@pytest.mark.asyncio` và bọc `await asyncio.wait_for(ws.receive_event(), timeout=5.0)` để fail-fast nếu không có event sau 5s. TUYỆT ĐỐI CẤM dùng `asyncio.sleep()` hay `time.sleep()` để chờ thụ động.
7. **Kiểm Thử Luồng Chuyển Trạng Thái Lệnh E2E (Order & Conditional Order State Machine Testing):**
   - **Mô hình Trigger - Listen - Verify:** Đối với các task liên quan đến event trạng thái lệnh (`order_events`, `conditional_orders`), Agent **TUYỆT ĐỐI KHÔNG** chỉ nghe thụ động hoặc mock dữ liệu. BẮT BUỘC thiết kế kịch bản kiểm thử E2E:
     1. Mở kết nối WebSocket và Subscribe kênh lệnh (`orders`, `order_events` hoặc `conditional_orders`) cho tài khoản test (`account_no`).
     2. Kích hoạt hành động qua REST API (đặt lệnh thường, đặt lệnh điều kiện, sửa lệnh, hủy lệnh, hoặc tạo lệnh đối ứng).
     3. Đón nhận và xác thực từng event WebSocket bắn về theo đúng máy trạng thái (FSM) và JSON Schema (Pydantic model).
   - **Bao phủ đầy đủ cả 2 nhóm lệnh:**
     + **Lệnh Thường (Normal Orders — kênh `order_events`):** `PendingNew` $\rightarrow$ `New`, `PendingReplace` $\rightarrow$ `Replaced`, `PendingCancel` $\rightarrow$ `Cancelled`, `PartiallyFilled` & `Filled` (qua API Bắn Báo Cáo Khớp Lệnh ORS Admin UAT), `Rejected` (15 mã lỗi ORS), `WaitToConfirm` (lệnh thỏa thuận 2F).
     + **Lệnh Điều Kiện (Conditional Orders — kênh `conditional_orders`):** `NEW` $\rightarrow$ `ACTIVATED` (qua Kỹ thuật Tự Tạo Tick Thị Trường Bằng Lệnh Đối Ứng hoặc In-the-Money Trigger), `CANCELLED`, `CANCELLED_AFTER_TRIGGER`, `REJECTED` khi kích hoạt (rút cạn sức mua), `CANCELLED_BY_RIGHTS_EVENT`, `OCO`.
   - **📖 Cẩm nang chi tiết & kỹ thuật gọi API:** Xem toàn bộ quy trình và kịch bản gọi API cụ thể tại [order_state_testing.md](order_state_testing.md).

---

## 5. Quy Tắc Chuyên Biệt Cho Mobile App Testing (Task Type: 📱 APP)

Áp dụng cho các dự án ứng dụng di động (Android / iOS):

1. **Mô hình Screen Object Model (SOM):**
   - Tương tự POM nhưng thiết kế theo từng Screen/Drawer/Modal của ứng dụng di động.
   - Chỉ chứa selectors và gestures/actions, không đặt assertions trong Screen class.
2. **Lựa chọn Framework phù hợp:**
   - **Playwright Mobile Emulation:** Dành cho Mobile Web, PWA hoặc Webview tích hợp. Sử dụng context giả lập thiết bị qua fixture `playwright` (`playwright.devices.get("Pixel 7")`, `playwright.devices.get("iPhone 14")`) kèm thao tác `tap()`.
   - **Appium Python Client:** Dành cho Native App (.apk, .aab, .ipa).
3. **Thứ tự ưu tiên Mobile Locators (Appium):**
   1. `AppiumBy.ACCESSIBILITY_ID` (hoặc `content-desc` trên Android, `accessibilityIdentifier` trên iOS) — **Ưu tiên số 1, ổn định nhất**.
   2. `AppiumBy.ANDROID_UIAUTOMATOR` hoặc `AppiumBy.IOS_PREDICATE`.
   3. `AppiumBy.ID` (Resource-ID).
   4. `AppiumBy.XPATH` — **Hạn chế tối đa**, chỉ dùng khi phần tử không có định danh riêng.
4. **Thao tác Cảm ứng & Cử chỉ (Mobile Gestures):**
   - Không click bằng chuột giả lập; sử dụng đúng hành vi mobile: `tap()`, `swipe()`, `scroll_to_element()`, `long_press()`.
   - BẮT BUỘC dùng Smart Waits (ví dụ `WebDriverWait` kết hợp `expected_conditions`) thay vì hard sleep khi chờ màn hình cuộn xong.
5. **Xử lý các tình huống đặc thù Mobile:**
   - **Mất mạng (Offline mode):** Kiểm tra phản hồi ứng dụng khi mất kết nối mạng đột ngột (Airplane mode on) và khi mạng phục hồi.
   - **Quyền hệ thống (System Permissions):** Bật `autoGrantPermissions: True` trong capabilities hoặc viết helper tự động bấm "Cho phép" các dialog xin quyền (Location, Camera, Notification).
   - **Vòng đời ứng dụng (App Lifecycle):** Test trường hợp app chuyển vào Background (nhận cuộc gọi/chuyển app) rồi quay lại Foreground (đảm bảo không bị văng phiên đăng nhập).
   - **Bảo mật Biometrics/PIN:** Mock hoặc test các bước nhập mã PIN xác thực giao dịch tài chính.
6. **Tự động chụp ảnh lỗi (Screenshot on Failure):**
   - Khi chạy trên Mobile, bắt buộc có fixture/hook lưu ảnh chụp màn hình thiết bị khi test fail để đối chiếu layout và thông báo lỗi.

---

## 6. Quy Chuẩn Nghiệp Vụ Chứng Khoán (Securities Domain Standards)

Khi thiết kế và viết code automation test cho domain chứng khoán, Agent **BẮT BUỘC** tham chiếu và tuân thủ nghiêm ngặt cẩm nang nghiệp vụ tại [securities-domain-rules.md](../../../../../references/securities-domain-rules.md):
- **Dữ liệu thật từ TimescaleDB (V3 > V2):** Tra cứu qua Metabase UAT / TimescaleDB (`${METABASE_UAT_DB_TIMESCALE_ID}`) hoặc n8n Fast-Path (`getSecuritiesFixture`). Tuyệt đối cấm tự bịa mã chứng khoán hoặc giá vi phạm biên độ sàn (HOSE $\pm 7\%$, HNX $\pm 10\%$, UPCOM $\pm 15\%$) và bước giá (tick size).
- **Kiểm thử 25 kịch bản Random End (RE):** Kiểm chứng nhận diện mã RE tại ATO (`expected_price != 0`) và ATC (`expected_price != 0 & expected_quantity != 0`), mã RE giữ nguyên phiên ATO sau 09:15 cho đến khi nhận tín hiệu kết thúc từ `Prices` (`trading_session_id = 40` hoặc `type = 2 & trading_session_id = 10`), tự động reset `enableRE = false`, chặn lệnh MTL/MP và cấm sửa/hủy lệnh trong khoảng 09:15-09:17.
- **Bao phủ 15 mã lỗi ORS & Fallback Lệnh 24/7:** Kiểm tra các ca biên sinh đúng 15 mã lỗi ORS và luồng tự động Fallback sang Lệnh 24/7 khi đặt lệnh ngoài phiên hoặc khi thị trường Halt.
- **Kiểm thử biên Sửa Lệnh (Replace Order):** $newQuantity = filledQuantity$ (bị từ chối), $newQuantity = filledQuantity + 1$ (chấp nhận), sửa lệnh ngoài phiên liên tục, sửa lệnh thị trường.
- **Quản trị vị thế ký quỹ theo Deal (Deal-based Margin):** Kiểm thử công thức tỷ lệ Deal ($R_{\text{deal}}$), Giá chặn Margin (Loan Price / Cap Price), Call Margin ($<85\%$), Smart Order Force Sell ($<80\%$).
