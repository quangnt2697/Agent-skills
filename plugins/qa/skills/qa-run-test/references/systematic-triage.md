# Quy Trình Khoanh Vùng Lỗi Hệ Thống 4 Pha (Systematic QA Triage)

Tài liệu tham chiếu Level 3 cho `qa-run-test` khi verdict là `FAIL` / `ERROR` / `TIMEOUT`. Kế thừa nguyên tắc **Systematic Debugging** (Superpowers: *"NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST"*) kết hợp **7-Question Validation Gate & Evidence Hygiene** (Claude-BugHunter).

> 🔒 **Ranh giới tuyệt đối:** Tài liệu này chỉ dùng để **phân loại chính xác lỗi & lập bằng chứng bàn giao** (READ-ONLY trên mã nguồn). Agent **KHÔNG** sửa code ứng dụng và **KHÔNG** sửa assertion để ép test xanh.

---

## 4 Pha Khoanh Vùng Nguyên Nhân Gốc Rễ

### Pha 1 — Đọc Đủ Bằng Chứng Nguyên Văn (Read Evidence First)
1. Đọc `workspace/issues/{issueKey}/test/result/run-status.json` và phần lỗi trong `test-output.log` (đủ 4 thẻ `[KỊCH BẢN]`, `[ĐẦU VÀO]`, `[HỆ THỐNG TRẢ RA]`, `[KẾT QUẢ]`).
2. Ghi nhận chính xác: HTTP status / GraphQL error code / WS event / Playwright timeout locator / dòng code test bị dừng.

### Pha 2 — Kiểm Tra Tái Hiện & Trạng Thái Môi Trường UAT
1. Kiểm tra xem môi trường UAT / khung giờ phiên KRX có đang đúng điều kiện kịch bản không (ATO/ATC/LO/PLO, mã có đang bị CR/RES hoặc ngừng giao dịch không?).
2. Kiểm tra dữ liệu fixture chứng khoán trong `data-grounding.json` có còn hợp lệ (giá trần/sàn ngày hôm nay, số dư sức mua).

### Pha 3 — Khoanh Vùng Tầng Lỗi (Boundary Isolation)
Phân định dứt khoát lỗi nằm ở tầng nào:
- **Lỗi App Backend/Frontend (`APP_BUG`):** Request/Payload đúng 100% theo `spec/final.md` & AC, môi trường đúng phiên, nhưng hệ thống trả sai status/business rule/tính toán → Bàn giao cho **Developer**.
- **Lỗi Dữ Liệu / Môi Trường (`ENV_OR_DATA`):** Hết sức mua UAT, sai phiên giao dịch KRX, token hết hạn, dịch vụ phụ thuộc 502/503 → Báo **User / Infra**, không đổ lỗi code app.
- **Lỗi Script Automation (`TEST_SCRIPT_BUG`):** Sai locator DOM, import error, fixture thiếu, wait timing quá ngắn → Đề xuất chạy `/qa-auto-design {issueKey}`.
- **Mâu Thuẫn Đặc Tả (`SPEC_GAP`):** Hành vi app hợp lý nhưng khác hoặc chưa ghi rõ trong `spec/final.md` → Đề xuất chạy `/ba-interview-me` / BA xác nhận.

### Pha 4 — Cổng Kiểm Chứng Trước Khi Bàn Giao Bug (Triage Gate & Evidence Hygiene)
Trước khi bàn giao `APP_BUG` cho Developer, xác nhận nhanh 5 điều kiện:
- [ ] **Tái hiện được:** Đính kèm chính xác Method, URL, Request Body (hoặc bước UI) tái hiện lỗi.
- [ ] **Đối chiếu Spec:** Trích đúng mã `[BR-xxx]` / `[AC-xxx]` trong `spec/final.md` bị vi phạm.
- [ ] **Không phải Expected Behavior:** Đã kiểm tra không phải quy tắc sàn HOSE/HNX/UPCOM hoặc quyền tài khoản.
- [ ] **Trạng thái Triage rõ ràng:** Ghi nhãn `PASS` (xác nhận bug thật) | `NEEDS-SPEC` (chờ BA chốt) | `ENV-BLOCKED` (lỗi môi trường) | `TEST-BUG` (lỗi script).
- [ ] **Evidence Hygiene:** Đã che (mask) toàn bộ `Authorization: Bearer`, `Cookie`, `apiSecret`, `OTP`, số tài khoản/CCCD nhạy cảm trước khi copy sang Jira/Slack.
