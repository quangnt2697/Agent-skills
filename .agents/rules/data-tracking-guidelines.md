# Data Tracking & Analytics Guidelines (Tóm Tắt & Định Tuyến)

> **Cơ chế hiện dần dữ liệu (Progressive Disclosure):** Rule này chỉ giữ nguyên tắc cốt lõi và bảng định tuyến. **Chỉ mở tài liệu đầy đủ tại [references/data-analytics-guidelines.md](../../references/data-analytics-guidelines.md) khi xử lý task liên quan đến dữ liệu, metric/KR, phân tích, dashboard hoặc thử nghiệm.**

---

## 1. Phân Tách Phạm Vi (Không Đánh Đồng 2 Luồng)

| Loại Task | Nguồn chuẩn áp dụng | Đầu ra mục tiêu |
|---|---|---|
| **Client Event Tracking** (Snowplow / Iglu `io_encapital_*`) | Skill `ba-design-tracking` ([SKILL.md](../../plugins/ba-po/skills/ba-design-tracking/SKILL.md)) | `spec/tracking-plan.json` (pass `validate-tracking-plan.js`) + đồng bộ `testability-manifest.json`. **KHÔNG** ép Research Template 5 mục vào `tracking-plan.json` hay `refined.md`. |
| **Data Analytics, Metric/KR, Research Report, Dashboard, A/B Test** | [references/data-analytics-guidelines.md](../../references/data-analytics-guidelines.md) | Báo cáo phân tích theo Research Template (5 mục) lưu tại `workspace/issues/{issueKey}/trace/research-report.md` hoặc `workspace/adhoc/{slug}/trace/research-report.md`. |

---

## 2. Năm Nguyên Tắc Bất Biến (Always-On Khi Làm Task Dữ Liệu)

1. **Chốt định nghĩa trước khi làm:** Thống nhất rõ goal, metric, dimension, đơn vị, kỳ thời gian và tiêu chí lấy/loại trừ sample trước khi phân tích; thiếu thông tin thì gắn `# NEEDS-SPEC` hoặc hỏi làm rõ (tuân thủ `grounding-contract.md`).
2. **Nguồn dữ liệu UAT READ-ONLY:** Với dữ liệu chứng khoán, chỉ đọc từ Metabase UAT (`$METABASE_UAT_DB_TIMESCALE_ID`, ưu tiên v3) và đối chiếu [references/securities-domain-rules.md](../../references/securities-domain-rules.md); tuyệt đối không bịa số liệu hay truy vấn Production.
3. **Sample hợp lệ & xử lý ngoại lai có chủ đích:** Kiểm tra tính đại diện cả về nghiệp vụ lẫn thống kê (tránh sample bias/quá nhỏ); không mặc định coi outlier là rác mà xác định rõ có cần phân tích riêng hay không.
4. **Mọi nhận định phải kèm bằng chứng:** Mỗi kết luận/argument bắt buộc có evidence kiểm chứng được (số liệu, query, chart, link BI) và tuân thủ quy ước đường dẫn tại `workspace-paths.md`.
5. **Trung thực trong thử nghiệm & bàn giao:** Thử trên tập nhỏ trước khi mở rộng, không can thiệp giữa chừng khi chạy A/B test/experiment, minh bạch kết quả kể cả khi trái kỳ vọng; dừng đúng phạm vi theo `autonomy-contract.md` và gắn `## 📊 Confidence Assessment` theo `confidence-level.md`.

---

## 3. Tra Cứu Nhanh Theo Nhu Cầu (Đọc On-Demand)

| Nhu cầu trong task | Mục cần đọc tại [references/data-analytics-guidelines.md](../../references/data-analytics-guidelines.md) |
|---|---|
| Thuật ngữ dữ liệu & thống kê (Variable, Dimension, P-value, Type I/II…) | **Mục 1** — Thuật Ngữ Cốt Lõi |
| Quy trình xử lý task phân tích, 5 quy tắc thiết kế metric & Pre-mortem 7 điểm | **Mục 2** — Quy Trình & Thiết Kế Metric |
| Đặt mục tiêu (Goal/KR), 3 loại measure & quy mô KR | **Mục 3** — Quy Tắc Đặt Mục Tiêu (Goals & KR) |
| Review / phản biện báo cáo phân tích (Probe Analysis) | **Mục 4** — Đánh Giá Kết Quả Phân Tích |
| Thiết kế thử nghiệm (A/B test) & vòng tròn DDDM 8 bước | **Mục 5** — Thử Nghiệm & Ra Quyết Định |
| Chọn biểu đồ dashboard / báo cáo | **Mục 6** — Trực Quan Hóa & Chọn Biểu Đồ |
| Khung báo cáo 5 mục (Goal / Method / Resource / Answers / Conclusion) | **Mục 7** — Mẫu Báo Cáo Research |
| Rà soát trước khi bàn giao & lỗi cấm | **Mục 8** — Checklist & Anti-Patterns |
