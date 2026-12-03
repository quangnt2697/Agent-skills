# Quy Trình Security Audit 6 Pha, Adversarial Verifier & 7-Question Gate

Tài liệu mở rộng Level 3 cho `security-code-audit`, kết hợp kiến trúc **State-Machine 6 pha tách Hunter/Verifier** (lấy cảm hứng từ Cloudflare Security Audit) và **7-Question Validation Gate + Evidence Hygiene** (lấy cảm hứng từ Claude-BugHunter).

---

## 1. Chi Tiết 6 Pha Thực Thi (Full Audit Mode)

### Phase 1 — Reconnaissance & Coverage Ledger
- Khảo sát kiến trúc, các điểm nhập liệu (HTTP REST, GraphQL, WebSocket, Webhook, Queue, CLI, File Upload) và các ranh giới tin cậy (Trust Boundaries: Public → Authenticated → Privileged → Internal Service → DB).
- Tạo (hoặc đọc lại để chạy cộng dồn) `workspace/.../trace/coverage-ledger.json`:
  - Chia mã nguồn thành các `units[]` độc lập theo `trustBoundary` + `attackClass` + `paths[]`.
  - Các trạng thái hợp lệ của mỗi unit: `planned`, `in_progress`, `covered`, `candidate`, `blocked`, `deferred`.
- **Nguyên tắc cộng dồn (Additive Runs):** Khi chạy lại trên cùng repo, giữ nguyên các unit `covered` mà file trong `paths[]` chưa thay đổi trong `git diff`, và ưu tiên quét các unit `planned`, `deferred` hoặc có file vừa chỉnh sửa.

### Phase 2 — Coverage-Led Hunting
- Rà soát từng unit trong `coverage-ledger.json` theo đúng `attackClass` được giao.
- Với mỗi ứng viên lỗ hổng, bắt buộc truy vết trọn vẹn chuỗi **Source → Transform/Validation → Sink** và ghi nhận ảnh hưởng cụ thể (ai bị ảnh hưởng, tài nguyên nào bị rò rỉ/sửa đổi).
- Cập nhật trạng thái unit trong `coverage-ledger.json` ngay sau khi hoàn tất.

### Phase 3 — Adversarial Candidate Validation (Tách Hunter vs Verifier)
> **Nguyên tắc chống thiên kiến tự xác nhận (Anti Self-Endorsement):** Agent tìm ra lỗ hổng (Hunter) KHÔNG ĐƯỢC là người chốt cuối cho các lỗ hổng `Critical`/`High`.

- Spawn một subagent **Verifier** mới hoàn toàn (ngữ cảnh sạch) bằng `invoke_subagent`.
- **Chỉ truyền vào Verifier:**
  1. `location` (`file`, `line`), `attackClass`, mô tả ngắn lỗ hổng và chuỗi Source → Sink dự kiến.
  2. KHÔNG truyền đoạn lập luận thuyết phục dài của Hunter.
- **Nhiệm vụ duy nhất của Verifier:** Cố gắng **BÁC BỎ (falsify)** ứng viên bằng cách kiểm tra middleware/guard ở tầng trên, sanitizer, framework default protection, quyền truy cập thực tế, và chạy qua **7-Question Validation Gate** bên dưới.

### Phase 4 — Structured Output (`findings.json`) & Hard Gate
- Ghi kết quả vào `workspace/.../trace/findings.json` theo schema tại [finding-schema.json](finding-schema.json).
- Phân loại cứng theo 3 verdict độc lập:
  - `confirmed`: Đủ bằng chứng code thật (`file:line`), đủ chuỗi Source → Sink, đã qua Verifier (`verifierChecked: true`), có `severity` và `remediation`.
  - `needs_validation`: Còn đúng 1 điểm thực tế chưa xác minh được trong mã nguồn (ghi rõ `unresolvedFact`). **TUYỆT ĐỐI KHÔNG gán `severity`** cho loại này.
  - `rejected`: Đã bị Verifier bác bỏ (ghi rõ `rejectionReason` để các lần chạy sau không mất công đào lại).
- Bắt buộc chạy validator trước khi đi tiếp:
  ```bash
  node scripts/validators/validate-security-audit.js --ledger <ledger> --findings <findings> --root <projectPath>
  ```

### Phase 5 — Independent Record Verification & Evidence Hygiene
- Đối chiếu lại mọi trích dẫn `file:line` của các bản ghi `confirmed` trên mã nguồn thật.
- **Evidence Hygiene (Bắt buộc trước khi ghi báo cáo):**
  - Mask toàn bộ JWT/Bearer token (`Bearer [REDACTED]`), Cookie/Session ID, API Key/Secret, mật khẩu, số tài khoản/CCCD/email thật thành placeholder an toàn.
  - PoC chỉ dùng dữ liệu tối thiểu để chứng minh tác động, không ghi payload phá hoại dữ liệu.

### Phase 6 — Target-Neutral Reporting
- Biên dịch `security-audit-report.md` trực tiếp từ `findings.json` và `coverage-ledger.json` đã pass validator:
  - Tóm tắt độ phủ (`covered / total units`).
  - Danh sách `confirmed` xếp theo `Critical → High → Medium → Low`.
  - Mục riêng cho `needs_validation` (không gắn severity, ghi rõ câu hỏi cần Dev xác nhận).
  - Tóm tắt ngắn số lượng `rejected` (chứng minh đã loại false positive).

---

## 2. The 7-Question Validation Gate (Dành cho Verifier & QA Bug Triage)

Hỏi tuần tự 7 câu sau cho **từng ứng viên lỗ hổng** (1 câu fail chỉ loại finding đó, KHÔNG dừng phiên audit):

| # | Câu hỏi kiểm chứng | Điều kiện PASS | Nếu FAIL |
|---|---|---|---|
| **Q1** | Kẻ tấn công có thể khai thác **ngay bây giờ** theo từng bước (Request/Call cụ thể) không? | Viết được chuỗi gọi/request tái hiện rõ ràng | `KILL` |
| **Q2** | Tác động có vi phạm một ranh giới tin cậy (Trust Boundary) thực tế không? | Có đối tượng/tài nguyên/quyền bị vượt rào cụ thể | `KILL` hoặc `DOWNGRADE` |
| **Q3** | Tài sản/module có nằm trong phạm vi audit không? | Nằm đúng scope target | `KILL` |
| **Q4** | Lỗ hổng có hoạt động mà không cần giả định quyền phi thực tế (VD: đã có quyền root/admin)? | Điều kiện tiên quyết thực tế | `DOWNGRADE` hoặc `KILL` |
| **Q5** | Đây có chắc chắn KHÔNG phải hành vi chủ đích (expected behavior) hoặc đã có guard ở tầng gateway/middleware? | Đã đọc hết middleware/gateway xác nhận không bị chặn | `KILL` |
| **Q6** | Có bằng chứng source-to-sink cụ thể thay vì suy đoán ("có thể sẽ...") không? | Trích dẫn dòng code thật chứng minh | `needs_validation` hoặc `CHAIN-REQUIRED` |
| **Q7** | Lỗ hổng có tránh được danh sách nhiễu giá trị thấp (thiếu header đơn lẻ không chứng minh được khai thác thực)? | Có tác động thực tế, không phải cảnh báo hình thức | `DOWNGRADE` |

### 4 Trạng Thái Phán Quyết Triage (`triageVerdict`)
- **`PASS`:** Vượt qua cả 7 câu → đủ chuẩn đưa vào `confirmed`.
- **`KILL`:** Không tồn tại hoặc đã được chặn ở tầng khác → đưa vào `rejected`.
- **`CHAIN-REQUIRED`:** Bản thân chưa đủ tác động, cần ghép với 1 primitive khác → đưa vào `needs_validation` và ghi rõ điều kiện chuỗi.
- **`DOWNGRADE`:** Có rủi ro defense-in-depth nhưng tác động thấp hơn dự kiến → hạ xuống `Low` hoặc `Medium`.
