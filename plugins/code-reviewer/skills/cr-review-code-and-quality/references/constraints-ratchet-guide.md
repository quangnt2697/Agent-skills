# Hướng Dẫn Áp Dụng `CONSTRAINTS.md` & Nguyên Tắc Ratchet

> Tài liệu bổ trợ cho `cr-review-code-and-quality`: giúp đặt ngưỡng chất lượng định lượng cho từng repo đích, phân bổ check theo chi phí thời gian và chống tụt lùi chất lượng (Ratchet).

## 1. Khi nào đọc `CONSTRAINTS.md`
- Tại **Pha 1** của `cr-review-code-and-quality`, kiểm tra xem repo đích có file `CONSTRAINTS.md` (ở gốc repo hoặc `.agents/CONSTRAINTS.md`) hay không.
- Nếu có → nạp các ngưỡng số học vào tiêu chí đánh giá Pha 2 và chặn merge (`Required`/`Critical`) nếu vi phạm.

## 2. Phân Tầng Kiểm Tra Theo Chi Phí (Fast-Check vs Merge-Gate)

| Tầng | Thời gian tối đa | Kiểm tra khuyến nghị |
|---|---|---|
| **Fast-Check (cuối mỗi task)** | ≤ 90 giây | Lint, Typecheck, Unit tests cho module thay đổi, `check-silencing-guard.js` |
| **Merge-Gate (trước khi merge)** | Không giới hạn cứng | Full regression suite, Coverage ratchet, Security audit, CWV (nếu có Web URL) |

## 3. Nguyên Tắc Ratchet (Đo hiện trạng làm sàn, cấm tụt lùi)
- Thay vì đặt con số cảm tính (VD: 90% coverage ngay lập tức), lấy **mức hiện tại của repo** làm đường sàn:
  - Coverage hiện tại = `68%` → Ngưỡng khóa: không được giảm xuống `< 68%` sau MR.
  - Bundle size / LCP hiện tại = `2.1s` → Ngưỡng khóa: không tăng quá ngân sách.
- Mọi thay đổi cố tình tắt linter (`eslint-disable`, `@ts-ignore`, `# noqa`), gắn `skip`/`xfail` hoặc xóa `assert` để lách ngưỡng đều vi phạm **Anti-Check-Silencing** và bị gắn `Critical`/`Required`.

## 4. Mẫu `CONSTRAINTS.md` Tối Giản Cho Repo Đích
```markdown
# Project Quality Constraints
- Fast-check budget: <= 90s (`npm run lint && npm run test:unit`)
- Coverage floor (Ratchet): >= 70% on new/modified modules
- Security: 0 hardcoded secrets; parameterized SQL only
- Anti-Check-Silencing: No unreasoned skip/xfail/@ts-ignore/eslint-disable
```
