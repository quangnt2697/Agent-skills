# Giao Thức Phản Biện Đối Kháng Ngữ Cảnh Sạch (Adversarial Doubt Cycle)

> Phiên bản ngắn gọn áp dụng cho các quyết định phi tầm thường (rẽ nhánh nghiệp vụ, biên giới service, concurrency/idempotency, margin/KRX, breaking API) để triệt tiêu confirmation bias trong phiên làm việc dài.

## 1. Khi nào kích hoạt (Non-Trivial Gate)

**BẮT BUỘC chạy** khi quyết định/artifact thỏa mãn ít nhất 1 điều kiện:
- Thay đổi hoặc bổ sung logic rẽ nhánh nghiệp vụ (phiên ATO/LO/ATC/PLO, trạng thái lệnh, ký quỹ).
- Đi qua ranh giới module/service hoặc thay đổi public API contract.
- Khẳng định tính chất mà compiler/linter không tự kiểm chứng được (thread safety, idempotency, race condition, tính đối xứng Mua/Bán).
- Tác động khó đảo ngược hoặc rủi ro tài chính cao (Fintech/KRX).

**KHÔNG chạy** cho đổi tên cơ học, format, sửa typo, đọc/tóm tắt tài liệu, hoặc thay đổi 1 dòng hiển nhiên.

## 2. Chu Trình 5 Bước (`CLAIM → EXTRACT → DOUBT → RECONCILE → STOP`)

```text
- [ ] Bước 1: CLAIM     — Viết khẳng định cần bảo vệ (2-3 dòng) + Why this matters
- [ ] Bước 2: EXTRACT   — Tách ARTIFACT + CONTRACT, lược bỏ toàn bộ lập luận cũ
- [ ] Bước 3: DOUBT     — Gọi fresh-context subagent đóng vai Devil's Advocate
- [ ] Bước 4: RECONCILE — Phân loại mỗi phát hiện (Valid P0/P1 vs False Positive) theo nguồn thật
- [ ] Bước 5: STOP      — Dừng khi còn finding trivial, sau 1 lượt phản biện, hoặc user override
```

### Chi tiết từng bước
1. **CLAIM:** Viết gọn 2–3 dòng: *"CLAIM: <khẳng định cụ thể> | WHY THIS MATTERS: <hậu quả nếu sai>"*. Nếu không viết gọn được chứng tỏ quyết định chưa rõ ràng.
2. **EXTRACT (Cắt sạch lập luận cũ):** Chỉ đưa cho reviewer 2 phần: **Artifact** (spec section / checklist / diff) và **Contract** (Business Rules / AC / KRX domain rules). **Cấm** đính kèm đoạn giải thích hay kết luận "tại sao mình làm đúng" — tránh reviewer hùa theo lập luận có sẵn.
3. **DOUBT (Ngữ cảnh sạch):** Gọi subagent mới (`invoke_subagent`) với prompt phản biện: yêu cầu chứng minh giả định bị sai trên 3 trục (mâu thuẫn nội tại, thiếu rẽ nhánh theo sàn/phiên/trạng thái mã, thiếu negative/concurrency/idempotency).
   - *Fallback nếu đang chạy bên trong subagent (không thể spawn lồng):* Dừng và báo main session; nếu bắt buộc xử lý tại chỗ, tách khối prompt mới kèm nhãn `[DEGRADED-SELF-DOUBT]` và cảnh báo đây không phải fresh-context review.
4. **RECONCILE:** Đối chiếu từng phản biện trực tiếp vào text của Artifact/Contract:
   - Có bằng chứng lệch/thiếu → ghi vào `trace/gaps.md` (P0 nếu sai logic/tiền/security; P1 nếu thiếu edge case) và khắc phục trước khi bàn giao.
   - Không có bằng chứng trong Contract → gắn `False Positive` (ghi lý do ngắn gọn 1 dòng).
5. **STOP:** Dừng ngay sau **tối đa 1 lượt** phản biện đối kháng (theo `autonomy-contract.md`), khi không còn finding P0/P1, hoặc khi người dùng chốt giữ nguyên quyết định. Nếu vẫn còn gap P0 chưa chốt → dừng và báo user.
