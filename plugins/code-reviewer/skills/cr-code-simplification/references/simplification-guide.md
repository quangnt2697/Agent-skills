# Hướng Dẫn Chi Tiết: Quy Ước Comment, 7-Rung Ladder & Biện Hộ

> Tài liệu mở rộng của `cr-code-simplification` — mở khi thực hiện refactor test code hoặc app code.

## 1. Trọng Tâm Theo Loại Mã Nguồn

### Mã Ứng Dụng & Logic Nghiệp Vụ
- **Cấu trúc lại luồng điều khiển:** Biến chuỗi `if/else` lồng sâu thành *guard clauses* (return sớm) hoặc tách hàm helper.
- **Giảm tải (Offload):** Đưa logic phụ ra khỏi hàm chính vào utility/service tách biệt.
- **Dọn dẹp State & Frontend:** Giảm biến state thừa, loại bỏ prop drilling và re-render vô ích.

### Mã Test Automation, BDD & Fixtures
- **Đơn giản hóa BDD:** Gộp các step Gherkin thừa thãi thành hành động nghiệp vụ súc tích.
- **Tối ưu Fixtures/Mocks:** Chỉ truyền trường test cần, dùng Data Builder thay vì JSON khổng lồ.
- **Gom nhóm Assertions:** Dùng custom helper (VD: `assert_api_success()`) thay cho 10 dòng check lặp lại.
- **Dọn Page Object Model & Teardown:** Xóa locator không dùng, đơn giản hóa cleanup sau test.

## 2. Quy Ước Comment cho Test Code & Never-Cut List

| Convention | Vị trí áp dụng | Mục đích | Ví dụ |
|---|---|---|---|
| `# test-intent: <mục tiêu>` | Đầu mỗi test function | Ghi rõ test kiểm tra điều gì | `# test-intent: vượt hạn mức → từ chối lệnh` |
| `# simplify: <lý do>` | Trước khi gộp/rút gọn | Ghi rõ tradeoff khi gộp assert/data | `# simplify: gộp 3 assert status thành 1 helper` |
| `# boundary: <giá trị>` | Tại giá trị biên test data | Phân biệt TRONG/TAI/VUOT hạn mức (BVA) | `# boundary: 500_001 = VUOT_HAN_MUC_HOSE` |
| `# fixture-scope: <scope>` | Đầu fixture phức tạp | Giải rõ lý do dùng session/module scope | `# fixture-scope: session — auth token tốn 2s` |

*(Khác với app code dùng `# ponytail: <lý do>` để giải thích simplification có chủ ý.)*

**Never-Cut List cho Test Code (cấm cắt bỏ):**
- ❌ `assert` / `expect` — không xóa assertion dù trông có vẻ thừa.
- ❌ `teardown` / `finally` — data cleanup là bắt buộc.
- ❌ Boundary test case `[P0]` — VUOT/TAI/DUOI là bộ 3 không tách rời.
- ❌ Error path assertion — kiểm tra mã lỗi là minh chứng hợp đồng API.

## 3. 7-Rung Simplification Ladder

Chạy **sau** khi đã đọc hiểu toàn bộ đoạn code:
```text
1. Có cần tồn tại không?       → Không: xóa đi (YAGNI)
2. Đã có trong codebase này?   → Tái sử dụng, không viết lại
3. Stdlib/built-in làm được?   → Dùng ngay, không wrap thêm
4. Platform native hỗ trợ?       → Dùng platform (vd: input[type=date])
5. Dependency đã cài có giải?  → Dùng API có sẵn
6. Viết được 1 dòng?           → Viết 1 dòng rõ ràng
7. Không có bước nào ở trên?  → Viết minimum cần thiết
```

## 4. Các Biện Hộ Thường Gặp

| Lý do biện hộ | Thực tế |
|---|---|
| "Code chạy tốt rồi, simplify làm gì cho rủi ro" | Hàm 200 dòng lồng 5 tầng `if` là ổ bug của lần sửa kế tiếp. |
| "Gộp luôn vào PR tính năng cho tiện" | Diff trộn lẫn làm reviewer không phân biệt được thay đổi hành vi vs dọn dẹp. |
| "Test fail sau refactor, sửa test chút là xong" | Test fail nghĩa là hành vi đã đổi — phải revert và làm từng bước nhỏ hơn. |
| "Đoạn này thừa, xoá cho gọn" | Chưa kiểm tra `git log -S` hiểu vì sao nó tồn tại thì chưa được xoá. |
| "Gộp 3 hàm giống nhau thành 1 hàm tổng quát" | Ba thứ đổi vì 3 lý do khác nhau phải tách riêng; trừu tượng hoá sai đắt hơn lặp code. |
| "Ít dòng hơn nghĩa là đơn giản hơn" | Thước đo là thời gian người mới đọc hiểu, không phải số dòng. |
