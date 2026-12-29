# Quy Tắc BDD Backstage & Thiết Kế Feature File Song Song

> Tài liệu chuẩn hóa theo hướng dẫn EE Backstage (`EE-Hướng dẫn quản lý BDD test trên Backstage cho QA, BA và dev`). Áp dụng khi `qa-test-design` xuất thêm feature file cho Backstage/Playwright BDD bên cạnh feature file tiếng Việt hiện có.

## 1. Dual Output — Hai File, Một Nội Dung

| Artifact | Đường dẫn | Ngôn ngữ | Tag | Dùng cho |
|---|---|---|---|---|
| Feature hiện tại | `workspace/issues/{issueKey}/test/{issueKey}.feature` | Tiếng Việt | `@CL-xxx`, `@AC-xx`, `@JIRA-{issueKey}`, `@smoke`/`@regression`, `@happy-path`/`@negative`/`@edge-case`... | `qa-validate.js`, `qa-auto-design`, `qa-squash-push` |
| Feature Backstage | `workspace/issues/{issueKey}/test/backstage/<camelCase>.feature` | Tiếng Anh | `@tc-<id>` (scenario cũ) hoặc `@tc-PENDING` (scenario mới); không tự thêm `@CL/@AC` vào file này | Copy/submit lên Backstage hoặc `bdd apply` ở repo đích |
| Manifest ánh xạ | `workspace/issues/{issueKey}/test/backstage/backstage-manifest.json` | — | — | Audit `CL/AC ↔ scenario ↔ tcId`, `module`, `targetRepoPath`, `specTarget`, `notes` theo `features[]` (hỗ trợ cả schema 1 file cũ) |

- Không có tầng `features/` và không tạo tầng `<module>/` trong workspace: từ `backstage/` đi thẳng tới `<camelCase>.feature`.
- Nhiều feature/module: nhiều file `.feature` trực tiếp trong `test/backstage/`, tên file camelCase **unique toàn cục**; module/target path ghi trong manifest.
- Hai file phải có **cùng tập scenario, cùng thứ tự, cùng data table/`Scenario Outline` + `Examples`**; chỉ khác ngôn ngữ, tag, đường dẫn.

## 2. Quy Tắc Nội Dung Dùng Chung (Cả Hai File)

1. **Một scenario = một hành vi:** tên scenario nói rõ hành vi; không gộp mua/bán/huỷ trong một scenario.
2. **Given → When → Then:** `Given` là bối cảnh, `When` là hành động, `Then` là kết quả người dùng thấy.
3. **Mô tả ý định, không mô tả thao tác UI:** không viết chuỗi click/nhập từng ô; UI text giữ nguyên trong ngoặc kép, VD `"Đặt lệnh"`, `"Mua"`. Nếu UI đổi mà nghiệp vụ giữ nguyên, scenario không cần sửa.
4. **Ngoại lệ:** chỉ viết thao tác khi chính thao tác là đối tượng test (phím tắt, kéo thả, click giá trần), hoặc thêm cặp `When/Then` trong cùng một luồng (xác nhận lệnh + OTP).
5. **Độ dài:** mục tiêu **3–5 steps**; validator cho phép tối đa 10 steps; ưu tiên data table thay vì nhiều step UI.
6. **Dữ liệu:** chỉ ghi dữ liệu ảnh hưởng kết quả, dùng giá trị cụ thể grounded từ UAT/`data-grounding.json`; input/output nhiều dòng dùng data table; nhiều bộ dữ liệu dùng `Scenario Outline` + `Examples`.
7. **Không dùng `#` comment trong scenario:** Notes/giả định tiếng Việt đưa vào `backstage-manifest.json` (cho Backstage) hoặc `data-grounding.json`/manifest; giữ scenario sạch.
8. **Không dùng token tượng trưng** (`TAI_HAN_MUC`, `VUOT_HAN_MUC`...) trong feature file; token tượng trưng chỉ còn ở `checklist.md`/`data-grounding.json`.

## 3. Quy Tắc Riêng Cho File Backstage

- **Ngôn ngữ:** toàn bộ `Feature`, `Scenario`, `Given/When/Then`, `Background`, `Rule` viết **tiếng Anh**; chỉ Notes tiếng Việt (trong manifest/ô Notes Backstage).
- **Tag:**
  - Scenario đã có trên Backstage: giữ nguyên `@tc-<id>` lấy từ Backstage, không sửa/xóa/đổi mã; mỗi scenario chỉ có đúng 1 tag `@tc-*`.
  - Scenario mới: dùng placeholder đúng chữ hoa `@tc-PENDING` trong bản nháp workspace, `features[].scenarios[].tcId = null`; khi Backstage cấp mã hoặc dev chạy `yarn bdd:tc:fix` thì thay bằng `@tc-<id>` thật. Không dùng `@tc-pending` viết thường.
  - Không tự bịa số `tc-`; không tự thêm tag `@CL-xxx`/`@AC-xx`/`@JIRA-...` vào file Backstage; traceability lưu trong manifest và file tiếng Việt.
- **Đường dẫn/tên file:** `test/backstage/<camelCase>.feature`; khi đưa vào repo đích phải nằm trong thư mục module (VD `features/trading`) và tên file không trùng giữa các module; companion spec cùng basename `orderForm.feature` ↔ `orderForm.spec.ts`.
- **Trạng thái change request:** `Draft → Submitted → Stale/Merged/Closed`; thay đổi chỉ có hiệu lực khi MR merge vào `dev`; không sửa Git khi scenario đang có `Pending change` — sửa trên Backstage rồi submit lại.
- **Không sửa Gherkin do Backstage ghi trên JIRA:** sửa trên Backstage và submit lại; comment `#` không được Backstage lưu.
- **Dev workflow:** branch `test/<JIRA-KEY>/<short-desc>`; commit/MR dạng `test(<JIRA-KEY>): ...`; dùng `yarn pw-dashboard bdd apply <bdd-change-*.json>` (thêm `--dry-run` để xem trước), không sửa tay file JSON; kiểm tra `yarn bdd:tc:check`, `yarn bdd:sync` (xem dòng `Missing` — scenario chưa có spec không làm `bdd:validate` fail), `yarn bdd:manifest`; trước khi merge kiểm tra submit mới rồi `bdd apply` lại.
- **Spec Playwright:** `test.describe()` trùng tên Feature, `test()` trùng tên Scenario, mỗi step có `step()` tương ứng; `Scenario Outline` mỗi dòng `Examples` là một test; scenario mới tạo khung bằng `yarn bdd:codegen` rồi thay `throw new Error('Not implemented')`.

## 4. Manifest Tối Thiểu (Hỗ Trợ Nhiều Feature File)

```json
{
  "issueKey": "G3PTP-123",
  "features": [
    {
      "module": "trading",
      "backstageFeature": "test/backstage/orderForm.feature",
      "targetRepoPath": "features/trading/orderForm.feature",
      "specTarget": "apps/web/playwright/tests/orderForm.spec.ts",
      "scenarios": [
        {
          "key": "BS-01",
          "name": "Investor places a limit buy order",
          "tcId": null,
          "linkedCL": ["CL-001"],
          "linkedAC": ["AC-01"],
          "sourceScenario": "Nhà đầu tư đặt lệnh mua giới hạn trong biên độ giá",
          "notes": "Ghi chú tiếng Việt cho scenario",
          "dataAssumption": null
        }
      ]
    }
  ]
}
```

- Mỗi `.feature` trong `test/backstage/` phải có đúng 1 entry trong `features[]` khớp theo `path.basename(backstageFeature)`; `backstageFeature` không được trùng; scenario name và `tcId` thật không được trùng toàn cục (validator fail nếu sai).
- `linkedCL[]` bắt buộc non-empty cho mỗi scenario.
- `tcId`: `null` khi scenario mới dùng `@tc-PENDING`; điền mã thật khi Backstage cấp.
- `module`/`targetRepoPath`/`specTarget`: lấy từ repo đích; nếu chưa xác định thì để `null` + ghi lý do, không tự đoán.
- Backward-compatible: manifest 1 file dạng cũ (root `scenarios[]`) vẫn được chấp nhận; schema `features[]` là chuẩn cho nhiều file.

## 4.1. Mẫu Feature Backstage Tối Thiểu

```gherkin
Feature: Order placement

  @tc-PENDING
  Scenario: Investor places a limit buy order within the price band
    When I place a limit buy order as followed
      | symbol | price | quantity |
      | SSI    | 30.50 | 100      |
    Then I see the order in the order book as followed
      | symbol | side | price | quantity |
      | SSI    | Mua  | 30.50 | 100      |
```

## 5. Kiểm Định

- File tiếng Việt: `qa-validate.js` hiện tại (không thay đổi hành vi mặc định). Khi quét thư mục `test/`, validator bỏ qua thư mục con `backstage/`; nếu truyền trực tiếp path trong `backstage/` mà quên `--backstage` sẽ fail `backstage-flag-required`.
- File Backstage: `qa-validate.js --backstage [--manifest <path>] <feature>` kiểm tra path phẳng `test/backstage/<camelCase>.feature`, `backstage-filename`, đúng 1 tag `@tc-<id>`/`@tc-PENDING`, cấm `@CL/@CHK/@AC/@JIRA`, cấm `#` comment, manifest `features[]`/mapping/duplicate, `backstage-language` (kiểm tra header bảng, miễn trừ data rows và chuỗi trong `"..."`), và các cảnh báo nội dung EE (`>5 steps`, nhiều `When`, token tượng trưng).
- Trong `--backstage`, các gate G1/G2/Tracking/Security/Validation chỉ áp dụng cho bản tiếng Việt sẽ được bỏ qua để tránh fail giả (Backstage không có `@happy-path/@TRK-xx/@security`).
- Với repo đích: chạy `yarn bdd:tc:check`, `yarn bdd:sync`, `yarn bdd:manifest` trước MR; `bdd:validate` fail nếu sai thư mục module hoặc trùng tên file; kiểm tra `Missing` sau `bdd:sync` để biết scenario chưa có spec.
- **JIT `price_type` cho Pytest regression:** khi scenario giá CK được dùng cho automation Pytest chạy khác ngày giao dịch, vẫn giữ cơ chế `price_type`/refresh từ `data-grounding.json` theo `qa-operational-rules.md`; dữ liệu cụ thể trong feature file UAT không thay thế cơ chế JIT này.
