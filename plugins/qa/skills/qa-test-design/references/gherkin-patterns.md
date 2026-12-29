# Mẫu Kịch Bản Gherkin Chuẩn Theo Task Type (Gherkin Patterns)

> Đây là thư viện mẫu Gherkin cho từng loại task phổ biến. Copy mẫu phù hợp, điền nội dung nghiệp vụ thực tế.
> **Tuyệt đối KHÔNG** copy tên scenario hoặc giá trị ví dụ mà phải thay thế bằng nội dung từ spec thực tế.
>
> ⚠️ **Quy tắc nội dung EE áp dụng cho cả 2 feature file:** một scenario = một hành vi; Given→When→Then; 3–5 steps (tối đa 10); mô tả ý định thay vì click UI (UI text trong ngoặc kép); data table/`Scenario Outline`; dữ liệu cụ thể grounded UAT (không dùng token tượng trưng trong feature); không `#` comment trong scenario. Bản `test/{issueKey}.feature` viết **tiếng Việt**; bản `test/backstage/<camelCase>.feature` viết **tiếng Anh** theo [backstage-bdd-guidelines.md](backstage-bdd-guidelines.md).

---

## 1. REST API — Happy Path

```gherkin
@domain-securities @api @JIRA-{issueKey}
Feature: [API] {Tên tính năng}
  As a {vai trò người dùng}
  I want to {hành động API}
  So that {giá trị nghiệp vụ mang lại}

  Background:
    Given {dữ liệu nền cần thiết cho mọi kịch bản}

  @happy-path @smoke
  Scenario: {Tên scenario mô tả luồng chính thành công}
    Given {trạng thái xác thực hợp lệ}
    When {gọi API endpoint} "{METHOD} {/path?params}"
    Then API trả về mã HTTP "{200|201}"
    And cấu trúc JSON trả về chứa trường "{field}" mang giá trị "{expected}"
```

---

## 2. REST API — Negative / Security

```gherkin
  @negative @security
  Scenario Outline: Hệ thống từ chối truy cập khi token xác thực không hợp lệ
    Given client thiết lập header "{header-name}" với giá trị "<token_value>"
    When gọi API GET "{/path}"
    Then API trả về mã HTTP "401"

    Examples:
      | token_value |
      |             |
      | invalid_xyz |

  @edge-case
  Scenario Outline: Hệ thống trả về kết quả rỗng khi không tìm thấy dữ liệu
    Given {xác thực hợp lệ}
    When gọi API GET "{/path/<param>}"
    Then API trả về mã HTTP "200"
    And cấu trúc JSON trả về chứa mảng "data" rỗng "[]"

    Examples:
      | param        |
      | not-exist-id |
      | 9999999999   |
```

---

## 3. WebSocket — Subscribe & Event Validation

```gherkin
@domain-securities @websocket @JIRA-{issueKey}
Feature: [WebSocket] {Tên kênh} — Xác minh luồng sự kiện real-time
  As a {vai trò}
  I want to nhận sự kiện từ kênh {tên kênh}
  So that {giá trị nghiệp vụ}

  Background:
    Given kết nối WebSocket đã được thiết lập thành công với tài khoản hợp lệ

  @happy-path @smoke
  Scenario: Nhận sự kiện hợp lệ sau khi đăng ký kênh thành công
    Given đã đăng ký lắng nghe kênh "{tên kênh}"
    When hệ thống phát sinh sự kiện "{loại sự kiện}"
    Then client nhận được gói tin trong vòng "{timeout}" giây
    And cấu trúc payload sự kiện khớp với schema định nghĩa
    And trường "{field}" mang giá trị "{expected_value}"

  @negative @security
  Scenario: Từ chối kết nối khi token không hợp lệ
    Given token xác thực đã hết hạn hoặc không hợp lệ
    When client thử kết nối WebSocket
    Then kết nối bị từ chối với mã lỗi "{401|403}"

  @edge-case
  Scenario: Đảm bảo tính cô lập dữ liệu giữa các tài khoản
    Given tài khoản A và tài khoản B cùng kết nối và đăng ký cùng kênh
    When có sự kiện phát sinh riêng cho tài khoản B
    Then chỉ tài khoản B nhận được sự kiện
    And tài khoản A không nhận được sự kiện của tài khoản B
```

---

## 4. Web UI — Navigation & Content

```gherkin
@web-ui @JIRA-{issueKey}
Feature: [Web] {Tên trang hoặc tính năng}
  As a {khách hàng/người dùng}
  I want to {xem/thao tác gì trên giao diện}
  So that {mục đích nghiệp vụ}

  @P0 @happy-path @smoke
  Scenario: Nhà đầu tư mở trang {tên trang} hợp lệ
    When nhà đầu tư mở trang {tên trang} như sau
      | đường dẫn | {/path} |
    Then nhà đầu tư thấy trang {tên trang} như sau
      | tiêu đề | "{nội dung tiêu đề}" |
      | trạng thái | "{hiển thị thành công}" |

  @P1 @negative
  Scenario: Nhà đầu tư thấy trang lỗi khi mở đường dẫn không tồn tại
    When nhà đầu tư mở trang với đường dẫn "{/path-not-exist}"
    Then nhà đầu tư thấy trang lỗi "{404}"
```

---

## 5. Securities Domain — Giới Hạn & Biên Giá/Khối Lượng

```gherkin
@domain-securities @boundary @JIRA-{issueKey}
Feature: [Chứng khoán] Kiểm soát giới hạn giá và khối lượng lệnh chứng khoán
  As a Nhà đầu tư
  I want to đặt lệnh trong giới hạn cho phép của Sở giao dịch
  So that Hệ thống xử lý đúng theo quy định thị trường

  @P0 @happy-path @boundary
  Scenario: Nhà đầu tư đặt lệnh mua giới hạn trong biên độ giá
    Given nhà đầu tư có đủ sức mua khả dụng cho lệnh dự kiến
    When nhà đầu tư đặt lệnh mua giới hạn như sau
      | mã  | giá   | khối lượng |
      | SSI | 30.50 | 100        |
    Then nhà đầu tư thấy lệnh trong sổ lệnh như sau
      | mã  | bên | giá   | khối lượng |
      | SSI | Mua | 30.50 | 100        |

  @P0 @negative @boundary
  Scenario: Hệ thống từ chối lệnh mua giới hạn khi giá vượt biên độ trần
    Given nhà đầu tư có đủ sức mua khả dụng cho lệnh dự kiến
    When nhà đầu tư đặt lệnh mua giới hạn như sau
      | mã  | giá   | khối lượng |
      | SSI | 31.00 | 100        |
    Then hệ thống từ chối lệnh với thông báo "{thông báo lỗi theo spec}"
```

---

## 6. Tag Reference — Bảng Tags Bắt Buộc

| Tag | Ý nghĩa | Bắt buộc? |
|---|---|:---:|
| `@JIRA-{issueKey}` | Truy vết về Jira task | ✅ |
| `@domain-securities` | Task thuộc domain chứng khoán | Nếu fintech |
| `@api` / `@websocket` / `@web-ui` / `@mobile` | Phân loại bề mặt kỹ thuật | ✅ |
| `@smoke` | Kiểm thử khói — chạy đầu tiên | P0 bắt buộc |
| `@regression` | Test hồi quy đầy đủ | Mặc định |
| `@happy-path` | Luồng thành công chính | ✅ |
| `@negative` | Kiểm thử lỗi và từ chối | ✅ |
| `@validation` | Validate chi tiết theo từng loại input field API/WS | ✅ cho API/WS |
| `@boundary` | Kiểm thử biên BVA | Nếu có giá trị số/độ dài |
| `@security` | Kiểm thử bảo mật (API / WS / Web / Mobile) | ✅ cho 4 nền tảng |
| `@edge-case` | Kịch bản ngoại lệ | Khi phát hiện |
| `@P0` / `@P1` / `@P2` | Mức ưu tiên (Web UI tasks) | Cho Web UI |
| `@tc-<id>` / `@tc-PENDING` | Mã scenario do Backstage cấp (existing immutable) hoặc placeholder cho scenario mới — chỉ dùng ở `test/backstage/<camelCase>.feature` | Bắt buộc với file Backstage; không tự bịa số `tc-`; không dùng ở file tiếng Việt |

---

## 7. Anti-patterns — Cấm Kỵ Khi Viết Gherkin

```gherkin
# ❌ SAI — lộ biến kỹ thuật
When gọi API với header "x-api-key" lấy từ os.getenv("API_KEY")

# ❌ SAI — selector UI lọt vào Gherkin
When click vào button "#btn-submit-order"

# ❌ SAI — SQL trong Gherkin
Then SELECT status FROM orders WHERE id = "123" trả về "FILLED"

# ❌ SAI — chuỗi step click/nhập UI thay vì mô tả ý định
When Nhà đầu tư chọn mã "SSI" và nhập giá "30.50" và nhập khối lượng "100" và nhấn "Mua"

# ❌ SAI — dùng token tượng trưng trong feature file
When Nhà đầu tư đặt lệnh mua mã "SSI" với khối lượng "VUOT_HAN_MUC_SAN"

# ✅ ĐÚNG — mô tả ý định + data table + giá trị cụ thể grounded
When nhà đầu tư đặt lệnh mua giới hạn như sau
  | mã  | giá   | khối lượng |
  | SSI | 30.50 | 100        |
Then nhà đầu tư thấy lệnh trong sổ lệnh như sau
  | mã  | bên | giá   | khối lượng |
  | SSI | Mua | 30.50 | 100        |
```

---

## 7b. Backstage Feature File (Tiếng Anh) — Mẫu Dùng Cho `test/backstage/<camelCase>.feature`

> Nội dung nghiệp vụ giống bản tiếng Việt; tag theo PDF Backstage: `@tc-<id>` (existing) hoặc `@tc-PENDING` (new); không tự thêm `@CL/@AC/@JIRA`; UI text giữ nguyên ngôn ngữ gốc.

```gherkin
Feature: Order placement

  @tc-PENDING
  Scenario: Investor places a limit buy order within the price band
    Given the investor has sufficient buying power for the order
    When I place a limit buy order as followed
      | symbol | price | quantity |
      | SSI    | 30.50 | 100      |
    Then I see the order in the order book as followed
      | symbol | side | price | quantity |
      | SSI    | Mua  | 30.50 | 100      |
```

---

## 8. Grounding Dữ Liệu Thật — Before/After

Dữ liệu định danh thực tế (account, symbol, ID) BẮT BUỘC phải lấy từ UAT, không tự bịa (Trừ negative testing).

```gherkin
# ❌ SAI — Tự bịa ID không có thật cho luồng Happy Path
Given tài khoản có mã "ACC_001" và orderId "ORD_12345"

# ✅ ĐÚNG — Dữ liệu đã lấy từ Metabase UAT (Grounding)
Given tiểu khoản "0001170086" có lệnh mua đang chờ khớp với orderId "8820300"

# ✅ ĐÚNG (Có Fallback) — Metabase không lấy được, tự bịa nhưng PHẢI có comment [DATA-ASSUMED]
# [DATA-ASSUMED] accountNo=1234567890 chưa verify trong UAT
Given tiểu khoản "1234567890" có lệnh mua đang chờ khớp với orderId "ORD_999"

# ✅ ĐÚNG (Negative Dummy) — Không tồn tại thật để test case lỗi (Không cần grounding/comment)
Given tiểu khoản không tồn tại "9999999999" thực hiện đặt lệnh
```

---

## 9. GraphQL API — Tham số Query (Full / Partial / Empty / Invalid)

> ⚠️ **QUY TẮC BẮT BUỘC cho GraphQL:**
> - BẮT BUỘC thiết kế đủ 4 nhóm kịch bản tham số query theo mô tả Jira (xem bảng dưới).
> - **NGHIÊM CẤM** bỏ qua kịch bản `empty query` hoặc `missing required args`.
> - Kết quả mong đợi (`Then`) phải lấy **nguyên văn** từ mô tả Jira task — **KHÔNG được tự suy diễn**.

### Bảng 4 nhóm tham số GraphQL bắt buộc kiểm thử

| Nhóm | Mô tả | Tag bắt buộc |
|---|---|:---:|
| **Full Query** | Gửi query với đầy đủ tất cả fields / arguments theo spec | `@graphql-full-query` |
| **Partial Query** | Gửi query chỉ với một số fields (bỏ optional fields) | `@graphql-partial-query` |
| **Empty / No Query** | Gửi body rỗng, query `""`, hoặc thiếu trường `query` hoàn toàn | `@graphql-no-query` |
| **Invalid Query** | Gửi query sai syntax, sai tên field, sai kiểu dữ liệu argument | `@graphql-invalid-query` |

### Mẫu Gherkin GraphQL Happy Path (Full Query)

```gherkin
@domain-securities @graphql @JIRA-{issueKey} @graphql-full-query
Feature: [GraphQL] {Tên query/mutation}
  As a {vai trò}
  I want to gọi GraphQL {query|mutation} "{tên operation}"
  So that {giá trị nghiệp vụ}

  Background:
    Given client đã xác thực với token hợp lệ

  @happy-path @smoke
  Scenario: Truy vấn thành công với đầy đủ tham số (full query)
    Given operation GraphQL là "{tên query/mutation}"
    And body request chứa đầy đủ arguments: {liệt kê từng argument theo spec Jira}
    And body request chứa đầy đủ selection set fields: {liệt kê từng field theo spec Jira}
    When client gửi GraphQL request
    Then API trả về mã HTTP "200"
    And trường "errors" trong response KHÔNG tồn tại hoặc rỗng
    And response chứa trường "data.{tên operation}" với cấu trúc khớp schema định nghĩa
    And {trường kết quả cụ thể} mang giá trị {expected value — lấy nguyên văn từ Jira}
```

### Mẫu Gherkin GraphQL Partial Query

```gherkin
  @happy-path @graphql-partial-query
  Scenario Outline: Truy vấn thành công với tập fields tối giản (partial query)
    Given operation GraphQL là "{tên query/mutation}"
    And body request chứa chỉ <selected_fields> (bỏ qua các optional fields)
    And các required arguments được cung cấp đầy đủ
    When client gửi GraphQL request
    Then API trả về mã HTTP "200"
    And response chứa chính xác <selected_fields> theo yêu cầu
    And các field không yêu cầu KHÔNG xuất hiện trong response hoặc được trả về null

    Examples:
      | selected_fields                        |
      | id, name                               |
      | id, status, createdAt                  |
```

### Mẫu Gherkin GraphQL Empty / No Query

```gherkin
  @negative @graphql-no-query
  Scenario Outline: Hệ thống từ chối khi body request thiếu hoặc rỗng
    Given client gửi request với body <body_variant>
    When client gửi GraphQL request đến endpoint "{/graphql}"
    Then API trả về mã HTTP "<expected_status>"
    And response chứa trường "errors" với message "{thông báo lỗi — lấy nguyên văn từ Jira}"

    Examples:
      | body_variant                        | expected_status |
      | body hoàn toàn rỗng "{}"           | 400             |
      | trường query = chuỗi rỗng \"\"      | 400             |
      | thiếu trường query trong body       | 400             |
      | content-type không phải JSON        | 415             |
```

### Mẫu Gherkin GraphQL Invalid Query

```gherkin
  @negative @edge-case @graphql-invalid-query
  Scenario Outline: Hệ thống trả về lỗi khi query không hợp lệ
    Given operation GraphQL có lỗi <invalid_type>
    When client gửi GraphQL request
    Then API trả về mã HTTP "200" (GraphQL convention) hoặc "<expected_status>"
    And response chứa trường "errors" không rỗng
    And errors[0].message phù hợp với "{pattern lỗi — lấy nguyên văn từ Jira}"

    Examples:
      | invalid_type                                   | expected_status |
      | syntax error (thiếu dấu ngoặc đóng)           | 400             |
      | field không tồn tại trong schema               | 200             |
      | argument sai kiểu dữ liệu (String thay Int)    | 200             |
      | thiếu required argument bắt buộc               | 200             |
      | giá trị argument vượt giới hạn cho phép        | 200             |
```

### ⚠️ Anti-patterns GraphQL — Cấm Kỵ

```gherkin
# ❌ SAI — Tự suy diễn kết quả không có trong Jira
Then hệ thống trả về danh sách lệnh (tự đoán response structure)

# ❌ SAI — Gộp chung full query và partial query vào 1 scenario
When gửi query với fields tùy ý
Then response có dữ liệu

# ❌ SAI — Bỏ qua kịch bản empty/no query
# (không thiết kế Scenario cho body rỗng hoặc query="")

# ✅ ĐÚNG — Kết quả mong đợi lấy nguyên văn từ mô tả Jira task
Then response chứa trường "errors[0].message" với giá trị "Field 'xxx' doesn't exist on type 'Query'"

# ✅ ĐÚNG — Tách biệt 4 nhóm kịch bản query rõ ràng
# (4 scenario riêng: full, partial, empty, invalid)
```

---

## 10. Verify Data Accuracy — So sánh Response API với Metabase UAT

> ⚠️ **KÍCH HOẠT khi Jira có keyword:** `"chính xác"`, `"trúng khớp"`, `"match"`, `"consistency"`, `"so sánh"`, `"verify data"`
>
> **QUY TẮC BẮT BUỘC:**
> - Giá trị reference trong `Then` PHẢI lấy từ Metabase UAT (đã grounding vào `data-grounding.json`), KHÔNG hardcode.
> - Dùng ranh giới tượng trưng `REF_VALUE_{FIELD}` thay vì số cụ thể trong Gherkin.
> - Phủ đủ 4 kịch bản: (a) Khớp đầy đủ, (b) Field mismatch, (c) Field null/missing, (d) Freshness.

### Bảng kịch bản Data Accuracy bắt buộc

| Kịch bản | Tag | Mô tả |
|---|:---:|---|
| **Data Match (Full)** | `@data-accuracy @happy-path` | Tất cả fields trong response khớp với Metabase UAT |
| **Field Mismatch** | `@data-accuracy @negative` | Ít nhất 1 field response sai so với Metabase UAT |
| **Null / Missing Field** | `@data-accuracy @edge-case` | Field trong response null/thiếu khi Metabase có giá trị |
| **Data Freshness** | `@data-accuracy @edge-case` | Response trả về record mới nhất, không phải cũ |

### Mẫu Gherkin Data Accuracy

```gherkin
@domain-securities @api @JIRA-{issueKey} @data-accuracy
Feature: [Data Accuracy] {Tên API} — Xác minh tính chính xác dữ liệu response

  Background:
    Given client đã xác thực với token hợp lệ
    And dữ liệu reference cho {tên entity} đã được tra cứu từ Metabase UAT

  @data-accuracy @happy-path @smoke
  Scenario: Tất cả fields trong response khớp với giá trị trong Metabase UAT
    Given tồn tại {entity} với {id/điều kiện} trong Metabase UAT
    When client gọi API {METHOD} "{/endpoint}" với {tham số}
    Then API trả về mã HTTP "200"
    And trường "{field_1}" trong response khớp với giá trị "REF_{FIELD_1}" từ Metabase UAT
    And trường "{field_2}" trong response khớp với giá trị "REF_{FIELD_2}" từ Metabase UAT
    And trường "{field_3}" trong response khớp với giá trị "REF_{FIELD_3}" từ Metabase UAT
    And không có trường nào bị null khi Metabase UAT có giá trị

  @data-accuracy @negative
  Scenario: Phát hiện mismatch khi dữ liệu nguồn thay đổi
    Given {entity} với {id} có trường "{field}" mang giá trị "REF_{FIELD}_OLD" trong Metabase UAT
    And dữ liệu đã được cập nhật thành giá trị "REF_{FIELD}_NEW"
    When client gọi API {METHOD} "{/endpoint}"
    Then API trả về mã HTTP "200"
    And trường "{field}" trong response phản ánh giá trị mới "REF_{FIELD}_NEW"
    And trường "{field}" KHÔNG còn mang giá trị cũ "REF_{FIELD}_OLD"

  @data-accuracy @edge-case
  Scenario Outline: Phát hiện field null/thiếu trong response khi Metabase có giá trị
    Given trường "<field_name>" của {entity} có giá trị hợp lệ trong Metabase UAT
    When client gọi API {METHOD} "{/endpoint}"
    Then API trả về mã HTTP "200"
    And trường "<field_name>" trong response KHÔNG được null hoặc thiếu

    Examples:
      | field_name   |
      | {field_1}    |
      | {field_2}    |
      | {field_3}    |

  @data-accuracy @edge-case
  Scenario: Response trả về record mới nhất (Data Freshness)
    Given {entity} có 2 records: record cũ (created_at T-1) và record mới (created_at T)
    When client gọi API {METHOD} "{/endpoint}"
    Then API trả về mã HTTP "200"
    And trường "{timestamp_field}" trong response khớp với thời điểm của record mới nhất
    And dữ liệu response không phải từ cache cũ hơn "{freshness_threshold}"
```

### Mẫu Data Grounding cho Data Accuracy

Ghi vào `data-grounding.json` trước khi viết Gherkin:

```json
{
  "items": [
    {
      "field": "accountBalance",
      "value": "5000000",
      "kind": "accuracy-reference",
      "source": "metabase-uat",
      "query": "SELECT balance FROM accounts WHERE account_no = '0001170086'",
      "verified": true,
      "usedIn": ["@data-accuracy @happy-path"],
      "symbolicName": "REF_ACCOUNT_BALANCE"
    },
    {
      "field": "lastUpdatedAt",
      "value": "2026-10-10T08:30:00+07:00",
      "kind": "accuracy-reference",
      "source": "metabase-uat",
      "query": "SELECT updated_at FROM accounts WHERE account_no = '0001170086'",
      "verified": true,
      "usedIn": ["@data-accuracy @freshness"],
      "symbolicName": "REF_LAST_UPDATED"
    }
  ]
}
```

### ⚠️ Anti-patterns Data Accuracy — Cấm Kỵ

```gherkin
# ❌ SAI — Hardcode giá trị so sánh mà không grounding từ Metabase
Then trường "balance" trong response bằng "5000000"

# ❌ SAI — Chỉ check HTTP 200, không verify field value
Then API trả về mã HTTP "200"
# (bỏ qua kiểm tra field-level accuracy)

# ❌ SAI — Dùng giá trị tự đoán không có trong data-grounding.json
And trường "status" khớp với "ACTIVE"  # tự đoán

# ✅ ĐÚNG — Dùng tên symbolic, giá trị thật từ data-grounding.json
And trường "balance" trong response khớp với giá trị "REF_ACCOUNT_BALANCE" từ Metabase UAT
# REF_ACCOUNT_BALANCE = 5000000 (đã verify tại data-grounding.json)

# ✅ ĐÚNG — Cover cả null/missing field
And không có trường nào bị null khi Metabase UAT có giá trị
```

---

## 11. Client Tracking — Snowplow & Iglu (`QA-PROFILE-TRACKING`)

> Chỉ sử dụng khi task có `spec/tracking-plan.json`. Giữ ngôn ngữ nghiệp vụ sạch (không nhét XPath/JS/code SDK vào `.feature`).

```gherkin
@regression @tracking @happy-path @domain-matrix @JIRA-{issueKey} @CL-015 @AC-4.1 @TRK-01
Scenario Outline: Ghi nhận sự kiện Snowplow hợp lệ khi hoàn tất thao tác trên <platform>
  Given Người dùng đã đăng nhập hợp lệ trên nền tảng "<platform>"
  When Người dùng hoàn tất thao tác nghiệp vụ hợp lệ
  Then Hệ thống client gửi đúng 1 sự kiện Snowplow "io_encapital_module_action" theo schema "iglu:io.encapital/module_action/jsonschema/1-0-0"
  And Payload sự kiện chứa đầy đủ các tham số bắt buộc đúng kiểu dữ liệu theo tracking plan
  And Payload và context đính kèm không chứa dữ liệu nhạy cảm "pin", "otp", "password", "access_token"

  Examples:
    | platform |
    | WEB      |
    | IOS      |
    | ANDROID  |

@regression @tracking @negative @state-concurrency @JIRA-{issueKey} @CL-016 @AC-4.1 @TRK-01
Scenario: Không bắn sự kiện Snowplow khi dữ liệu đầu vào không hợp lệ ở client
  Given Người dùng đang ở màn hình thao tác
  When Người dùng nhập dữ liệu không hợp lệ và nhấn xác nhận
  Then Hệ thống hiển thị thông báo lỗi validation
  And Hệ thống client không gửi sự kiện Snowplow "io_encapital_module_action"

@regression @tracking @boundary @security @JIRA-{issueKey} @CL-017 @AC-4.1 @TRK-01
Scenario: Đảm bảo chống trùng sự kiện và không phát sinh Snowplow Bad Rows khi thao tác liên tiếp
  Given Người dùng đang ở màn hình thao tác với dữ liệu hợp lệ
  When Người dùng nhấn nút xác nhận liên tiếp 2 lần trong thời gian ngắn
  Then Hệ thống client chỉ gửi tối đa 1 sự kiện Snowplow "io_encapital_module_action"
  And Không có trường không cho phép null nào mang giá trị rỗng hoặc sai kiểu dữ liệu
```

---

## 12. Input Field Validation (API & WS) — `Scenario Outline` Theo Loại Trường

> 📖 **Danh mục đầy đủ 14 loại input field:** [input-validation-matrix.md](input-validation-matrix.md).
> **Nguyên tắc vàng:** Mỗi dòng `Examples` chỉ làm sai **đúng 1 trường** trên nền payload hợp lệ (trừ nhóm Cross-Field) để không che khuất lỗi giữa các trường.

```gherkin
@regression @validation @negative @api @JIRA-{issueKey} @CL-VAL-01 @AC-01
Scenario Outline: Từ chối yêu cầu API khi thiếu hoặc gửi rỗng/null trường bắt buộc <field_name>
  Given Nhà đầu tư đã xác thực hợp lệ và chuẩn bị payload nền đầy đủ
  When Gửi yêu cầu tới endpoint với trường "<field_name>" ở trạng thái "<invalid_state>"
  Then Hệ thống từ chối với mã HTTP "400" và mã lỗi "<expected_error_code>"
  And Phản hồi lỗi không để lộ stack trace hay thông tin cấu trúc nội bộ

  Examples:
    | field_name | invalid_state | expected_error_code |
    | symbol     | OMITTED       | MISSING_SYMBOL      |
    | symbol     | NULL          | MISSING_SYMBOL      |
    | symbol     | EMPTY_STRING  | INVALID_SYMBOL      |
    | quantity   | OMITTED       | MISSING_QUANTITY    |
    | quantity   | NULL          | MISSING_QUANTITY    |

@regression @validation @edge-case @negative @api @JIRA-{issueKey} @CL-VAL-02 @AC-01
Scenario Outline: Từ chối yêu cầu khi trường <field_name> sai kiểu dữ liệu, định dạng hoặc vi phạm biên <case_desc>
  Given Nhà đầu tư đã xác thực hợp lệ và chuẩn bị payload nền đầy đủ
  When Gửi yêu cầu tới endpoint với trường "<field_name>" có giá trị thuộc nhóm "<case_desc>"
  Then Hệ thống từ chối với mã HTTP "400" và mã lỗi "<expected_error_code>"

  Examples:
    | field_name | case_desc                      | expected_error_code |
    | quantity   | SO_AM_HOAC_BANG_KHONG          | INVALID_QUANTITY    |
    | quantity   | SO_THAP_PHAN_THAY_SO_NGUYEN    | INVALID_TYPE        |
    | quantity   | TRAN_SO_NGUYEN_INT64           | INVALID_QUANTITY    |
    | quantity   | BOOLEAN_THAY_SO_NGUYEN         | INVALID_TYPE        |
    | price      | VUOT_SO_CHU_SO_THAP_PHAN       | INVALID_PRECISION   |
    | fromDate   | NGAY_KHONG_TON_TAI_30_THANG_02 | INVALID_DATE_FORMAT |
    | fromDate   | TU_NGAY_LON_HON_DEN_NGAY       | INVALID_DATE_RANGE  |
    | limit      | VUOT_GIOI_HAN_PHAN_TRANG_MAX   | INVALID_PAGINATION  |

@regression @validation @negative @websocket @JIRA-{issueKey} @CL-VAL-03 @AC-02
Scenario Outline: Từ chối khung tin WebSocket không hợp lệ theo loại lỗi <ws_invalid_case>
  Given Client đã kết nối WebSocket thành công với phiên hợp lệ
  When Client gửi khung tin chứa lỗi "<ws_invalid_case>"
  Then Máy chủ trả về thông điệp lỗi chuẩn hóa và không làm gián đoạn kết nối của người dùng khác

  Examples:
    | ws_invalid_case                  |
    | THIEU_TRUONG_ACTION              |
    | KENH_KHONG_TON_TAI               |
    | DINH_DANG_JSON_KHONG_HOP_LE      |
    | KICH_THUOC_KHUNG_TIN_VUOT_NGUONG |
```

> Ghi chú: `KICH_THUOC_KHUNG_TIN_VUOT_NGUONG` (và các mã tương tự trong mẫu) là **nhãn mô tả case lỗi** trong `@validation/@security`, không phải giá trị biên cần thay bằng số cụ thể; với feature mới ưu tiên đưa giá trị cụ thể grounded UAT vào cột `Examples` khi có dữ liệu thật.

---

## 13. Security Testing Patterns (API · WebSocket · Web · Mobile)

> 📖 **Bảng checklist & kịch bản Gherkin chi tiết cho cả 4 nền tảng (OWASP API/Web/Mobile MASVS/WS/Fintech TOCTOU):** xem đầy đủ tại [security-testing-scenarios.md](security-testing-scenarios.md).
>
> Tối thiểu mỗi task có bề mặt tương ứng PHẢI phủ:
> - **API (`@security @api`):** Auth/Token/HMAC (`401`) · IDOR/BOLA (`403`/`404`) · Mass Assignment · Injection (SQLi/NoSQLi/CRLF) · TOCTOU/Idempotency (với luồng tiền/lệnh) · Error Leakage/CORS.
> - **WebSocket (`@security @websocket`):** Handshake Auth · CSWSH/Origin · Topic IDOR & Tier Escalation & Wildcard Ban · Mid-Session Token Revoke · Frame Size/Flooding.
> - **Web UI (`@security @web-ui`):** XSS (Reflected/Stored/DOM) · Cookie/Storage Hygiene & Logout Back-button · CSRF/Clickjacking · Client Validation Bypass & Forced Browsing · Open Redirect.
> - **Mobile (`@security @mobile`):** Biometric/PIN/OTP Bypass & Lockout · Local Storage/Logcat/Screen Capture (`FLAG_SECURE`) · Deep Link/WebView Allowlist · HTTPS/Cert Pinning · Background Idle Re-Auth.
