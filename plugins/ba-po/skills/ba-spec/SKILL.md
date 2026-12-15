---
name: ba-spec
description: "Tự động import, scan tài liệu tham chiếu từ Jira issue lần đầu hoặc Confluence để tạo Business-Spec (spec/final.md) bàn giao cho QA và DEV. Dùng khi nhận Jira issueKey hoặc trang Confluence mới cần tổng hợp spec; KHÔNG dùng cho Tech-Spec kiến trúc, KHÔNG code, KHÔNG làm test cases."
metadata:
  version: "1.0.0"
  short-description: "Tự động import, scan tài liệu tham chiếu từ Jira issue lần đầ..."
---

# Kỹ năng Phân Tích & Viết Spec (ba-spec)

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 2 (ARTIFACT-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** `issueKey` Jira hoặc đường dẫn/từ khóa Confluence; n8n đang chạy. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** `spec/final.md` tồn tại; mọi gap gắn mức nghiêm trọng; Gate 1 đã được user duyệt.

## Tổng quan (Overview)

Nhập yêu cầu từ Jira Issue hoặc Confluence Page → Quét và tải references → Phân tích đa nguồn theo Profile → Phỏng vấn làm rõ gaps → Tổng hợp Business-Spec (`final.md`) chuẩn 13 sections làm Single Source of Truth cho QA và DEV.

## Khi nào sử dụng (When to Use)

- Khi cần phân tích một Jira Issue lần đầu tiên để bàn giao cho QA và DEV.
- Khi cần import và tổng hợp tài liệu yêu cầu từ Confluence theo từ khóa hoặc đường dẫn.
- Khi cần làm rõ các điểm thiếu, mơ hồ, xung đột nghiệp vụ trước khi triển khai kỹ thuật.

**Không sử dụng khi:**
- Jira chỉ có ý tưởng sơ khai cần brainstorm phân kỳ/hội tụ → dùng `ba-refine`.
- Chỉ có mã nguồn backend không có tài liệu → dùng `qa-code2spec`.
- Cần viết Tech-Spec kiến trúc/API/DB → việc của lập trình viên (DEV implementation).

## ⚠️ RANH GIỚI NHIỆM VỤ (Bắt buộc đọc trước)

| ✅ ba-spec LÀM | ❌ ba-spec KHÔNG LÀM |
|---|---|
| Quét metadata Jira, Confluence và attachments đính kèm | Viết code, DB schema, SQL, API contract tech (việc của DEV) |
| Trình bảng tài liệu và chờ user duyệt (Gate 1) | Viết test cases, Gherkin scenarios (việc của QA) |
| Đọc ĐA NGUỒN (toàn bộ file Jira gốc + references) | Tự đoán yêu cầu thay vì phỏng vấn (`ba-interview-me`) |
| Phát hiện gaps (Thiếu, Mơ hồ, Xung đột) và phân cấp nghiêm trọng | Tự ý tải file khi chưa có user approval |
| Phỏng vấn từng câu một qua `ba-interview-me` (đạt ≥90% confidence) | Bỏ trống các section trong template chuẩn 13 sections |
| Xuất `final.md` chuẩn làm căn cứ duy nhất cho QA/DEV | Tự động kích hoạt QA downstream khi chưa có yêu cầu (phải dừng sau khi tạo final.md) |

**Phân định với các kỹ năng liên quan:**
- **ba-spec**: Yêu cầu đã có sẵn trên Jira/Confluence → Phân tích, làm rõ gap → `final.md` bàn giao.
- **ba-refine**: Jira chỉ có ý tưởng thô/mơ hồ → Brainstorm, phân kỳ/hội tụ → Cập nhật Jira + `refined.md`.
- **qa-code2spec**: Không có tài liệu, chỉ có mã nguồn backend đang chạy → Dịch ngược ra spec.
- **ba-interview-me**: Phỏng vấn tương tác từng câu một làm rõ điểm mơ hồ.

> ⚠️ **DOMAIN CHỨNG KHOÁN & FINTECH:**
> Khi spec liên quan đến tài chính, đặt/sửa/hủy lệnh (ATO/LO/ATC/MP), sổ lệnh, bảng giá, KRX/MDDS, ký quỹ, mã lỗi ORS — **BẮT BUỘC** đọc [../../../../references/securities-domain-rules.md](../../../../references/securities-domain-rules.md) trong suốt quá trình phân tích.
>
> 💡 **KHUYẾN NGHỊ PLANNING MODE (`/plan`):**
> Đối với các bài toán nghiệp vụ phức tạp (khớp lệnh KRX MDDS, tính toán sức mua margin đa tiểu khoản, xử lý lệnh điều kiện, phân bổ phí/thuế dồn tích), khuyến nghị kích hoạt lệnh `/plan` trước khi bắt đầu. Chế độ Planning giúp agent tư duy phân tích phi-chỉnh-sửa (read-only architecture reasoning) và đối chiếu toàn diện các luồng rẽ nhánh trước khi chốt spec chính thức.

---

## Loading Constraints
- **Gate 1 (duyệt tải refs)**, **Gate 2 (chọn trang Confluence)** & **Phase 4 (Interview)** yêu cầu **live user**; nếu chạy non-interactive chỉ dừng ở bảng đề xuất refs, CẤM tự duyệt hay tự trả lời thay user.

## 1. Các Approval Gates & Interview Rules Bắt Buộc

> 📌 **ĐÂY LÀ CÁC CỔNG CHẶN — vi phạm tự ý chạy qua là lỗi nghiêm trọng.**

| Cổng / Quy tắc | Giai đoạn | Hành động bắt buộc |
|---|---|---|
| **Gate 1 (Scan Approval)** | Cuối Phase 0 (Jira) / Phase 1B (Confluence) | Trình bảng danh sách file (Tải / Đã có / Bỏ qua) → **DỪNG LẠI chờ user gõ "OK"** mới được tải |
| **Gate 2 (Page Selection)** | Phase 1A (Luồng Confluence) | Trình top 3-5 kết quả tìm kiếm CQL → **DỪNG LẠI chờ user chọn** trang |
| **Interview Rule** | Phase 4 | Gọi `ba-interview-me` → Hỏi **TỪNG CÂU MỘT** kèm hypothesis + guess → Lặp lại cho đến khi **Confidence ≥ 90%** |

---

## 2. Quy trình 6 Bước Thực Thi

- **Phase 0 — Scan & Duyệt References (GATE 1):**
  Lấy metadata Jira qua n8n Fast-Path (`node ${AGENT_SKILLS_HOME:-.}/scripts/lib/n8n-client.js prepJiraContext {issueKey}`; nếu n8n offline báo user và DỪNG), quét Confluence links + attachments, kiểm tra cache `workspace/issues/{issueKey}/source/refs/`, trình bảng cho user duyệt → **DỪNG chờ "OK"**. Với link Confluence, dùng `fetchConfluenceDoc {urlOrId}` lấy Markdown sạch ([jira-api-reference.md](references/jira-api-reference.md)).
  *(Bổ trợ nhanh trên Antigravity IDE: nếu ticket có link Figma dùng **Figma Plugin** (`figma-design-to-code`/`figma-spec`) đọc spec/tokens trực tiếp; nếu cần tìm trang Confluence/PR/owner rải rác ngoài Jira dùng `twg-context-discovery` hoặc `twg-agentic-search`, không dùng thay `prepJiraContext`).*

- **Phase 1 — Download (Chỉ tải file thiếu):**
  Tải Jira PDF (`assets/jira-fetch-pdf.sh`) + Confluence PDF (`{slug}-{pageId}.pdf`) + attachments còn thiếu. Nếu đã lấy được Markdown sạch qua Fast-Path Confluence (`fetchConfluenceDoc`), lưu trực tiếp vào `workspace/issues/{issueKey}/source/` và `source/refs/`. Ghi `metadata.json`. *(Tùy chọn cho tài liệu công khai bên ngoài nhiều trang/PDF quy chế lớn: có thể dùng `firecrawl-local` hoặc `firecrawl-cli` local để xuất Markdown sạch — **TUYỆT ĐỐI KHÔNG** gửi URL Jira/Confluence/UAT nội bộ lên Firecrawl Cloud API).*

- **Phase 1.5 — Nhận diện Loại Task & Title Trigger Tracking:**
  Phân loại: 📱 `[APP]`, 🌐 `[WEB]`, hoặc 🔌 `[API]`. Nếu chưa chắc chắn, hỏi user đúng 1 câu ngắn gọn.
  - **Cổng nhận diện Client Tracking (Snowplow / Iglu):** Kiểm tra **tiêu đề task** có chứa từ khóa `tracking`, `theo dõi thao tác`, `lấy dữ liệu thao tác`, `ghi nhận thao tác`, `log thao tác`, `đo lường thao tác`, `snowplow`, `iglu` hay không. Nếu **KHÔNG** có → **MẶC ĐỊNH SKIP 100%** phần tracking (không hỏi trong interview, không tạo `tracking-plan.json`). Nếu **CÓ** → ủy quyền skill `ba-design-tracking` chạy song song ở Phase 2–5.

- **Phase 2 — Đọc Đa Nguồn & Trích Xuất theo Profile:**
  **Đọc TOÀN BỘ** file đã tải. Đối chiếu theo profile tương ứng:
  - 🔌 API / BE / WS: [profile-api.md](references/profile-api.md) (14 chiều)
  - 📱 Mobile App: [profile-app.md](references/profile-app.md) (9 chiều)
  - 🌐 Web: [profile-web.md](references/profile-web.md) (9 chiều)

- **Phase 3 & 4 — Phát Hiện Gaps & Phỏng Vấn (Interview-me):**
  Phát hiện gaps (❌ Thiếu, ⚠️ Mơ hồ, 🔀 Xung đột). Phân cấp: 🔴 Critical, 🟡 Important, 🟢 Nice-to-have.
  Gọi `ba-interview-me`: hỏi từng câu kèm hypothesis & guess. Nếu user "Không biết" → đưa vào Open Questions, không block handoff.

- **Phase 5 — Tổng Hợp `final.md` & `testability-manifest.json` (Handoff Artifact):**
  Dùng template chuẩn: [spec-final-template.md](assets/spec-final-template.md).
  Lưu tại `workspace/issues/{issueKey}/spec/final.md`. Đủ 13 sections, ghi rõ **Business Decision Log** (Section 10 — các trade-off đã chốt để QA/CR không hiểu nhầm). Section 9 (AC) viết dạng **Checklist Tiêu Chí Pass/Fail**, KHÔNG viết Gherkin. Xuất kèm `workspace/issues/{issueKey}/spec/testability-manifest.json` (danh sách `BR-*`/`AC-*`/`EC-*`, sàn, Test Profile) cho `qa-test-design`.
  - **Nếu task kích hoạt Tracking (theo Title Trigger ở Phase 1.5):** Xuất file tách riêng `workspace/issues/{issueKey}/spec/tracking-plan.json` chuẩn Snowplow/Iglu (`io_encapital_*`) qua `ba-design-tracking` (bắt buộc pass `validate-tracking-plan.js`), điền bảng tóm tắt `TRK-xx` vào mục `8.3` và AC Tracking vào mục `9` của `final.md`, đồng thời gắn `"tracking": { "enabled": true, "tracker": "snowplow", "planFile": "spec/tracking-plan.json", "eventIds": [...] }` vào `testability-manifest.json`.
  - Với ticket Fintech/Critical, khuyến nghị chạy phản biện đối kháng (Doubt Cycle 5 bước: `CLAIM → EXTRACT → DOUBT → RECONCILE → STOP`) qua `meta-cross-validation` trước khi chốt. Đính kèm Section `## 📊 Confidence Assessment`.

---

## 3. Tài nguyên mở rộng (Level 3 - Chỉ mở khi cần)

- **Template & Checklist nhanh:** [spec-final-template.md](assets/spec-final-template.md) · [quick-start-checklist.md](references/quick-start-checklist.md)
- **Assets CLI:** [jira-auth-check.sh](assets/jira-auth-check.sh) · [jira-fetch-pdf.sh](assets/jira-fetch-pdf.sh)
- **Tài liệu chi tiết:** [workflow-and-phases.md](references/workflow-and-phases.md) · [rules-and-guidelines.md](references/rules-and-guidelines.md) · [jira-api-reference.md](references/jira-api-reference.md) · [profile-api.md](references/profile-api.md) · [profile-app.md](references/profile-app.md) · [profile-web.md](references/profile-web.md)

---

## 4. Ví dụ mẫu Đầu Ra

> ⚠️ **LƯU Ý MINH HỌA:** Dữ liệu dưới đây là ví dụ định dạng (formatting template). TUYỆT ĐỐI KHÔNG sao chép số liệu mẫu vào kết quả thực tế.

**Input:** `/ba-spec G3PTP-16584` (Task: Đặt lệnh mua cổ phiếu trên Mobile App)

**Output `workspace/issues/G3PTP-16584/spec/final.md` (trích đoạn):**
```markdown
# [G3PTP-16584] Đặt Lệnh Mua Cổ Phiếu Thường (Mobile App)

| Thuộc tính | Giá trị |
|---|---|
| **Jira Issue** | `[G3PTP-16584](https://jira.example.com/browse/G3PTP-16584)` |
| **Loại Task** | 📱 APP |
| **File Nguồn** | `source/G3PTP-16584.pdf`, `source/refs/luong-dat-lenh-v2-45678.pdf` |

## 8. Business Rules & Edge Cases
### 8.1. Quy Tắc Nghiệp Vụ
- **[BR-01] Kiểm tra sức mua:** Giá trị lệnh (Khối lượng * Giá) + Phí tạm tính <= Sức mua khả dụng của tiểu khoản.
- **[BR-02] Tính đối xứng:** Hỗ trợ đầy đủ luồng Mua và Bán, xác thực PIN/OTP tương đương.
- **[BR-03] Biên độ giá sàn HOSE:** Giá đặt phải nằm trong khoảng [Sàn, Trần] = [Giá tham chiếu * 0.93, Giá tham chiếu * 1.07].

## 9. Acceptance Criteria (Reframed — Rule-based)
- [ ] **[AC-01] Đặt lệnh hợp lệ:** Khi người dùng nhập mã CK "FPT", giá 120,000, KL 100 và xác thực Smart OTP thành công → Hệ thống gửi lệnh vào sàn và hiển thị thông báo "Đặt lệnh thành công" kèm mã lệnh ORS.
- [ ] **[AC-02] Chặn vượt sức mua:** Khi giá trị lệnh vượt quá sức mua khả dụng → Chặn nút Đặt lệnh và hiển thị tooltip "Sức mua không đủ".
- [ ] **[AC-03] Xử lý phiên ngoài giờ:** Khi gửi lệnh ngoài giờ giao dịch (sau 15:00) → Hệ thống cảnh báo lệnh sẽ được lưu ở trạng thái "Chờ gửi phiên sau".

## 📊 Confidence Assessment
- **Completeness:** 95% | **Certainty:** 95% | **Overall Confidence:** **95%**
- **Blockers:** Không có. Sẵn sàng bàn giao cho `/qa-test-design G3PTP-16584`.
```

---

## Những lời Biện minh Thường gặp (Common Rationalizations)

| Biện minh | Thực tế |
|---|---|
| "Jira mô tả ngắn gọn đủ rồi, cần gì tải tài liệu đính kèm" | 70% nghiệp vụ chi tiết và logic biên nằm trong file đính kèm hoặc trang Confluence liên kết. Bỏ qua sẽ gây thiếu sót nghiêm trọng. |
| "Cứ viết spec đại đi rồi dev hỏi sau" | Chi phí sửa bug nghiệp vụ ở giai đoạn code/test đắt gấp 10 lần so với làm rõ ngay tại spec. Phải đạt Confidence >= 90% trước khi bàn giao. |
| "Tự suy đoán logic cho nhanh, khỏi phỏng vấn" | Tự đoán yêu cầu dẫn đến sai lệch nghiệp vụ. Bắt buộc dùng `ba-interview-me` để xác thực giả định với user. |

## Dấu hiệu Cảnh báo (Red Flags)

- Tự ý tải file đính kèm mà chưa qua Gate 1 (chờ user duyệt bảng tài liệu).
- Bỏ qua việc đọc tài liệu tham chiếu đính kèm hoặc đọc lướt qua tóm tắt sơ sài.
- Tự ý đoán yêu cầu thay vì phỏng vấn từng câu một qua `ba-interview-me`.
- Bỏ trống các section trong template chuẩn 13 sections của `spec/final.md`.
- Tự động kích hoạt QA downstream khi chưa có lệnh Pipeline hoặc yêu cầu từ user.

## Xác minh (Verification)

- [ ] File `workspace/issues/{issueKey}/spec/final.md` đã được tạo đầy đủ 13 sections chuẩn. **Gọi lại `/ba-spec {issueKey}` → ghi đè hoàn toàn file này.**
- [ ] Mọi Business Rules đều có ID truy vết (`[BR-01]`, `[BR-02]...`).
- [ ] Acceptance Criteria được viết theo dạng kiểm thử được (Rule-based).
- [ ] Đã chạy phỏng vấn đạt Confidence Score >= 90%.

---
