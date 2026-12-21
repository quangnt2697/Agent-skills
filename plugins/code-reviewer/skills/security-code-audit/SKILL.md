---
name: security-code-audit
description: "Quét mã nguồn để phát hiện lỗ hổng bảo mật theo chuẩn OWASP Top 10 và các best practices. Dùng khi cần audit bảo mật trước khi deploy production hoặc sau khi thêm tính năng liên quan đến auth, payment, hoặc xử lý dữ liệu nhạy cảm."
metadata:
  version: "2.0.0"
  short-description: "Quét lỗ hổng bảo mật 6 pha (Coverage Ledger + Verifier độc lập)"
---

# Kỹ năng: Security Code Audit

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 1 (READ-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Đường dẫn mã nguồn cần audit (và chế độ `Focused Review` hoặc `Full Audit`). Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** Mỗi lỗ hổng trích `file:dòng` thật; kết quả `runSecurityDigest` là output thật; ở chế độ `Full Audit`, `validate-security-audit.js` exit code 0 trên `coverage-ledger.json` và `findings.json`.

## ⚠️ RANH GIỚI NHIỆM VỤ (Strict Boundary - Tier 1 Read-Only)

| ✅ security-code-audit LÀM | ❌ security-code-audit KHÔNG LÀM |
|---|---|
| Quét tĩnh mã nguồn, dependencies và luồng tainted data | Tự ý sửa đổi file mã nguồn dự án |
| Lập `coverage-ledger.json`, tách Hunter & Verifier độc lập | Tự ý refactor hoặc vá lỗi trực tiếp |
| Kiểm chứng qua 7-Question Gate và che PII/secrets (`evidence-hygiene`) | Chạy live penetration testing lên production |
| Xuất báo cáo & JSON vào `workspace/.../trace/` | Gọi tool write/edit ngoài thư mục workspace |

## 1. Tổng quan & Khi nào sử dụng (Dual Operating Modes)

Quét mã nguồn phát hiện lỗ hổng OWASP Top 10 & Fintech/GraphQL/TOCTOU theo hai chế độ:
- **Focused Review (Mặc định cho PR/module nhỏ hoặc câu hỏi bảo mật):** Chạy `runSecurityDigest` + rà OWASP & Tainted Data Flow trên phạm vi chỉ định, không tạo `coverage-ledger.json`.
- **Full Audit (Khi user yêu cầu audit toàn repo, trước deploy production, hoặc yêu cầu artifacts đầy đủ):** Chạy trọn vẹn **Quy trình 6 Pha** bên dưới, hỗ trợ chạy cộng dồn (additive) dựa trên ledger cũ.

- **Khi KHÔNG sử dụng:**
  - Review kiến trúc, clean code và coverage nghiệp vụ → Dùng `cr-review-code-and-quality`.
  - Đơn giản hóa mã nguồn hoặc dọn dẹp test code → Dùng `cr-code-simplification`.
  - Thiết kế kịch bản kiểm thử bảo mật & validate input (API/WS/Web/Mobile) trong `checklist.md` / `.feature` → Dùng `qa-test-design` (`plugins/qa/skills/qa-test-design/references/security-testing-scenarios.md` và `plugins/qa/skills/qa-test-design/references/input-validation-matrix.md`).
  - Penetration testing trên môi trường live hoặc quét hạ tầng mạng máy chủ.

## 2. Quy Trình Thực Hiện & Kiến Trúc 6 Pha Chống Ảo Giác

> ⚡ **Fast-Path Quét Lỗ Hổng & Secret:** Chạy `node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js runSecurityDigest <projectPath>` để trích xuất CVEs High/Critical và phát hiện secrets rò rỉ trong < 3s trước khi phân tích sâu.

### Quy trình 6 Pha (Full Audit Mode)
1. **Phase 1 — Reconnaissance & Coverage Ledger:** Bản đồ hóa ranh giới tin cậy (trust boundaries), bề mặt nhập liệu và khởi tạo `workspace/.../trace/coverage-ledger.json` (trạng thái mỗi unit: `planned | in_progress | covered | candidate | blocked | deferred`). Nếu đã có ledger cũ, chạy **cộng dồn (additive)** cho vùng chưa phủ hoặc mới sửa.
2. **Phase 2 — Coverage-Led Hunting:** Quét từng unit theo OWASP Top 10 + Fintech/GraphQL/Race Condition (TOCTOU) truy vết đủ luồng `Source → Sink`.
3. **Phase 3 — Adversarial Candidate Validation (Tách Hunter vs Verifier):** Với mọi ứng viên `Critical`/`High`, **BẮT BUỘC** gọi `invoke_subagent` (ngữ cảnh mới, chỉ nhận `file:line` + mô tả ứng viên, KHÔNG nhận lập luận của Hunter) đóng vai **Verifier phản biện** để cố gắng bác bỏ lỗ hổng và chấm qua **7-Question Validation Gate** (`PASS` | `KILL` | `CHAIN-REQUIRED` | `DOWNGRADE`).
4. **Phase 4 — Structured Output & Hard Gate:** Ghi `workspace/.../trace/findings.json` theo 3 nhãn cứng (`confirmed`, `needs_validation` — **không gán severity**, `rejected`) và kiểm định bắt buộc:
   ```bash
   node ${AGENT_SKILLS_HOME:-.}/scripts/validators/validate-security-audit.js \
     --ledger "workspace/issues/{issueKey}/trace/coverage-ledger.json" \
     --findings "workspace/issues/{issueKey}/trace/findings.json" \
     --root "<projectPath>"
   ```
5. **Phase 5 — Independent Record Verification:** Xác minh lại 100% trích dẫn `file:line` của các bản ghi `confirmed` và áp dụng **Evidence Hygiene** (che toàn bộ token, API key, cookie, PII).
6. **Phase 6 — Reporting:** Tổng hợp báo cáo cuối từ `findings.json` đã pass validator vào `security-audit-report.md` kèm phân cấp 🔴 Critical → 🟠 High → 🟡 Medium → 🟢 Low.

## 3. Tài Nguyên Mở Rộng (Level 3 - Progressive Disclosure)
- 📖 [audit-phases.md](references/audit-phases.md): Chi tiết 6 pha, hợp đồng prompt Verifier độc lập, 7-Question Validation Gate và Evidence Hygiene.
- 📖 [finding-schema.json](references/finding-schema.json): JSON Schema chuẩn cho `coverage-ledger.json` và `findings.json`.
- 📖 [security-checklist.md](references/security-checklist.md): Bảng kiểm 16 danh mục OWASP, STRIDE, GraphQL/IDOR, Race Condition (TOCTOU) Fintech, WebSocket Security, Mobile MASVS và Security-to-QA Handoff.

## 4. Quy Tắc Output File (Output File Rules)

> 📌 **Output duy nhất:** Ghi vào `workspace/issues/{issueKey}/trace/` (hoặc `workspace/adhoc/security/trace/`). Gọi lại skill → **ghi đè** báo cáo (riêng `coverage-ledger.json` cho phép cập nhật cộng dồn).
> ⚠️ **TUYỆT ĐỐI CẤM tạo thư mục `reports/` tại gốc dự án.**

| Artifact | Đường dẫn chuẩn (`issueKey` / `adhoc`) | Khi nào tạo |
|---|---|---|
| Báo cáo chính | `workspace/.../trace/security-audit-report.md` | Mọi chế độ |
| Sổ phủ mã nguồn | `workspace/.../trace/coverage-ledger.json` | Full Audit |
| Dữ liệu phát hiện | `workspace/.../trace/findings.json` | Full Audit |

## 5. Các Biện hộ Thường gặp (Common Rationalizations)

| Biện hộ | Thực tế |
|---|---|
| "Hunter đã kiểm tra kỹ rồi, khỏi cần Verifier độc lập" | Self-endorsement bias là nguyên nhân số 1 gây false positive. Finding `Critical`/`High` bắt buộc qua subagent Verifier độc lập. |
| "Chưa chắc có bị chặn ở gateway không, cứ gắn High cho an toàn" | Chưa xác minh được phải xếp `needs_validation` và **không gán severity** để giữ uy tín báo cáo. |
| "Dán nguyên request có Bearer token vào PoC cho Dev dễ chạy" | Vi phạm Evidence Hygiene; bắt buộc mask token/cookie/PII trước khi lưu báo cáo. |

## 6. Dấu Hiệu Cảnh Báo & Xác Minh (Verification)

**Cờ đỏ cần chặn:** Tự xác nhận finding `Critical`/`High` mà không tách Verifier; gán severity cho mục `needs_validation`; để lộ token/PII trong PoC; hardcoded secrets; `Access-Control-Allow-Origin: *`; SQL cộng chuỗi; thiếu kiểm tra TOCTOU ở luồng đặt lệnh/chuyển tiền.

### Checklist Xác Nhận Hoàn Thành
- [ ] 100% cảnh báo `confirmed` có `file:line` thật và đã qua xác minh luồng `Source → Sink`
- [ ] Ở `Full Audit`: mọi finding `Critical`/`High` đã qua Verifier độc lập + 7-Question Gate và `validate-security-audit.js` exit code 0
- [ ] Toàn bộ PoC/snippet đã che secrets/PII (`evidence-hygiene`)
- [ ] Báo cáo ghi đúng thư mục `workspace/.../trace/` chuẩn mực
