# Cẩm Nang Phân Tích Dữ Liệu, Thiết Kế Metric & Trực Quan Hóa (Data Analytics & Metric Guidelines)

> **Phạm vi áp dụng:** Tài liệu tra cứu on-demand cho mọi task liên quan đến thiết kế metric/measure, đặt mục tiêu (Goal/KR), phân tích dữ liệu (Research Report), thiết kế dashboard/biểu đồ, thử nghiệm (Experiment / A-B test) và ra quyết định dựa trên dữ liệu (DDDM).
>
> **Phân tách với Client Event Tracking:** Với task thiết kế kế hoạch theo dõi thao tác người dùng phía Web/App theo chuẩn Snowplow & Iglu (`io_encapital_*`), sử dụng skill `ba-design-tracking` ([SKILL.md](../plugins/ba-po/skills/ba-design-tracking/SKILL.md)). Tài liệu này chỉ đóng vai trò bổ trợ phần định nghĩa metric/KPI nghiệp vụ nếu cần, **không** thay thế `spec/tracking-plan.json` và **không** áp đặt Research Template lên `refined.md`.

---

## Cách Sử Dụng (Progressive Disclosure)

> **CHỈ ĐỌC MỤC PHÙ HỢP VỚI TASK HIỆN TẠI.** Tra bảng dưới đây và mở đúng mục cần thiết.

| Task đang làm | Mục cần đọc |
|---|---|
| Tra cứu thuật ngữ dữ liệu, thống kê, mô hình | [1. Thuật Ngữ Cốt Lõi (Glossary)](#1-thuật-ngữ-cốt-lõi-glossary) |
| Thiết kế metric/measure, rà soát rủi ro trước khi phân tích | [2. Quy Trình Phân Tích & Thiết Kế Metric](#2-quy-trình-phân-tích--thiết-kế-metric) |
| Viết Goal / OKR / Key Results cho sản phẩm/feature | [3. Quy Tắc Đặt Mục Tiêu (Goals & KR)](#3-quy-tắc-đặt-mục-tiêu-goals--kr) |
| Review, phản biện bài research / báo cáo dữ liệu | [4. Đánh Giá Kết Quả Phân Tích (Probe Analysis)](#4-đánh-giá-kết-quả-phân-tích-probe-analysis) |
| Thiết kế A/B test, thử nghiệm, vòng lặp DDDM | [5. Thử Nghiệm & Ra Quyết Định Data-Driven](#5-thử-nghiệm--ra-quyết-định-data-driven) |
| Chọn loại biểu đồ cho dashboard / báo cáo | [6. Trực Quan Hóa & Chọn Biểu Đồ](#6-trực-quan-hóa--chọn-biểu-đồ) |
| Soạn báo cáo nghiên cứu / phân tích dữ liệu | [7. Mẫu Báo Cáo Research (Research Template)](#7-mẫu-báo-cáo-research-research-template) |
| Kiểm tra hoàn tất & tránh lỗi thường gặp | [8. Checklist Bàn Giao & Anti-Patterns](#8-checklist-bàn-giao--anti-patterns) |

---

## 1. Thuật Ngữ Cốt Lõi (Glossary)

| Thuật ngữ | Nghĩa & cách dùng chuẩn |
|---|---|
| **Variable (biến)** | Biến $X$ (độc lập) tác động lên biến $Y$ (phụ thuộc/mục tiêu cần focus). Gồm định lượng (*quantitative*) và định tính (*qualitative*). |
| **Dimension (chiều)** | Thuộc tính/đặc điểm phân loại của dữ liệu (phần lớn là chữ, đôi khi là số dạng rời rạc); dùng làm trục X hoặc legend để tạo ngữ cảnh cho trục Y. |
| **Metric / Measure (chỉ số)** | Đo lường định lượng của dữ liệu; luôn biểu thị bằng số (VND, %, số lượng, độ trễ…). |
| **Sample (mẫu)** | Tập giá trị quan sát có cùng đặc điểm. Phải kiểm tra tính đại diện cho tổng thể, tránh bias do mẫu nhỏ hoặc chọn sai tập quan sát. |
| **Statistic (thống kê)** | Giá trị đo lường (measure) được tính trên một tập sample (ví dụ: trung bình, trung vị, phương sai mẫu). |
| **Probability (xác suất)** | Khả năng xảy ra của một biến cố. |
| **Hypothesis (giả thuyết)** | Cặp giả thuyết đối lập $H_0$ (giả thuyết không) và $H_1$ (giả thuyết đối), dùng kiểm định thống kê để đánh giá bằng chứng bác bỏ $H_0$. |
| **Significant (có ý nghĩa thống kê)** | Kết quả quan sát khó xảy ra chỉ do ngẫu nhiên dưới mức ý nghĩa ($\alpha$) đã chọn trước (ví dụ $\alpha = 0.05$). *Lưu ý: có ý nghĩa thống kê không đồng nghĩa với có ý nghĩa kinh doanh (practical significance).* |
| **P-value** | Xác suất thu được kết quả cực đoan bằng hoặc hơn quan sát thực tế **với giả định $H_0$ là đúng**. P-value nhỏ củng cố bằng chứng bác bỏ $H_0$, nhưng **không phải** "xác suất kết luận sai" và **không đo lường hay loại trừ được sample/design bias**. |
| **Pattern (đặc điểm)** | Giá trị hoặc khoảng giá trị đặc trưng của metric trong sample, có thể gắn nhãn định tính nhưng **không cố định** (ngưỡng định nghĩa thay đổi khi phân phối dữ liệu/sample thay đổi theo thời gian). |
| **Modeling (mô hình)** | Phương pháp toán học có cơ sở chứng minh phục vụ dự đoán, phân nhóm hoặc phân cụm. Khái niệm con: tập **train/test**, **observation** (1 bản ghi quan sát), **feature** (biến đầu vào $X$), và **độ chính xác / sai số phân loại** gồm **Lỗi loại I (Type I / False Positive)** và **Lỗi loại II (Type II / False Negative)** *(tránh nhầm với L1/L2 loss hay regularization trong tối ưu mô hình)*. |

---

## 2. Quy Trình Phân Tích & Thiết Kế Metric

### Nguyên tắc nền tảng
1. **Không chọn được dữ liệu, nhưng phải chọn đúng metric:** Dữ liệu luôn bị giới hạn bởi sản phẩm, vận hành và thời gian lưu trữ → thận trọng khi chọn chỉ số đại diện.
2. **Đơn giản trước, phức tạp sau:** Chỉ áp dụng mô hình/phương pháp phức tạp khi phương pháp đơn giản không trả lời được bài toán.
3. **Đồng nhất định nghĩa & Grounding:** Mọi định nghĩa metric, nguồn dữ liệu và kỳ thời gian phải chốt trước; thiếu nguồn thật → gắn `# NEEDS-SPEC` / hỏi qua `ba-interview-me` (chi tiết tại `.agents/rules/grounding-contract.md`).

### Quy trình thực thi 6 bước

#### Bước 1 — Xác định mục tiêu & phạm vi
- Xác định rõ **goal** (kết quả mô tả bằng tính từ, có mốc thời gian, đo lường được) và bộ câu hỏi cần trả lời (có thể tách bằng *logic tree*).
- Ghi nhận đầy đủ context, issue, dữ liệu liên quan, tài liệu tham khảo và các bài phân tích trước đó (nếu có).
- Không tự ý mở rộng sang metric/event ngoài mục tiêu của task.

#### Bước 2 — Thiết kế metric/measure theo 5 quy tắc
- **Simple:** Đủ đơn giản để truyền tải không nhầm lẫn và tính toán chính xác.
- **Standardized:** Ưu tiên metric chuẩn ngành/tổ chức; chỉ tùy biến khi có lý do nghiệp vụ rõ ràng (VD: ngành chứng khoán/tài chính ưu tiên **Active user rate** thay vì *churn rate* để đo retention, vì nhà đầu tư vẫn lưu tài sản trên app dù không giao dịch thường xuyên).
- **Relevant:** Ưu tiên đo lường trực tiếp; chỉ dùng chỉ số gián tiếp (proxy) khi không thể đo trực tiếp. Khám phá dữ liệu bằng biểu đồ trước khi chốt metric.
- **Precise:** Phải tái lập được cùng kết quả khi chạy lại ở cùng điều kiện (dùng làm tiêu chí kiểm thử report/dashboard).
- **Relative vs Absolute:** Cân nhắc chọn giá trị tương đối, tuyệt đối hoặc kết hợp cả hai tùy ngữ cảnh theo dõi biến động.

#### Bước 3 — Rút trích measure từ quy trình vận hành
- Liệt kê quy trình cần quản lý → tách thành từng step nhỏ → xác định mục tiêu chất lượng và rủi ro từng step → suy ra nhu cầu đo lường.
- Xếp **priority** cho từng measure, chỉ giữ nhóm tác động lớn nhất tới khách hàng/team.
- Đối chiếu danh mục metric chuẩn của domain trước khi tự định nghĩa mới.

#### Bước 4 — Pre-mortem 7 rủi ro trước khi phân tích
Làm rõ và thống nhất trước với stakeholder về 7 điểm:
1. Có xung đột (conflict) định nghĩa nào dùng xuyên suốt bài phân tích không.
2. Cách lấy sample có hợp lệ cả về business lẫn thống kê không (kích thước, tiêu chí loại trừ).
3. Định nghĩa outlier và quyết định có phân tích riêng tập ngoại lai hay không.
4. Cách dữ liệu được thu thập và các đặc thù nghiệp vụ cần biết.
5. Dữ liệu đã được lưu trữ đầy đủ chưa; nếu thiếu thì phương án bổ sung/thu thập là gì.
6. Danh sách variable, measure, dimension cần đưa vào kiểm tra.
7. Tiêu chí đánh giá outcome và cách đo lường độ tin cậy / uncertainty.

#### Bước 5 — Thực thi, tự phản biện & xuất báo cáo
- Thực thi truy vấn/phân tích, xuất báo cáo theo **Research Template** ([Mục 7](#7-mẫu-báo-cáo-research-research-template)).
- Tự phản biện báo cáo theo khung **Probe Analysis** ([Mục 4](#4-đánh-giá-kết-quả-phân-tích-probe-analysis)) trước khi bàn giao.
- Kết luận bắt buộc có `findings` + `suggestion/next step`; mọi đề xuất hành động lớn phải ưu tiên thử nghiệm trên tập nhỏ trước.

#### Bước 6 — Kiểm định & bàn giao
- Đối chiếu kết quả với dữ liệu UAT READ-ONLY từ Metabase (`$METABASE_UAT_DB_TIMESCALE_ID`, ưu tiên v3) và ràng buộc nghiệp vụ tại [securities-domain-rules.md](securities-domain-rules.md) (biên độ giá, bước giá, phiên giao dịch…).
- Nếu task có kèm hạng mục **Client Event Tracking (Snowplow/Iglu)** → thực thi riêng theo `ba-design-tracking` (`spec/tracking-plan.json` + pass `validate-tracking-plan.js` + không PII plaintext).
- Lưu artifact đúng đường dẫn quy định tại `.agents/rules/workspace-paths.md`, dừng đúng phạm vi (`.agents/rules/autonomy-contract.md`) và kèm `## 📊 Confidence Assessment` (`.agents/rules/confidence-level.md`).

---

## 3. Quy Tắc Đặt Mục Tiêu (Goals & KR)

1. **Goal là kết quả**, diễn đạt bằng **tính từ / trạng thái đạt được**, không viết bằng động từ mô tả hành động.
2. **Gắn mốc thời gian rõ ràng** (tháng/quý/năm); không quá dễ đến mức vô nghĩa và không kéo dài vô hạn.
3. **Đo lường được nhưng không nên chỉ bó hẹp vào một con số đơn lẻ** (VD: *"Trở thành top 10 thị phần giao dịch cuối năm"* thay vì chỉ *"chiếm 3% thị phần"*, giúp mở rộng tư duy sang các điều kiện đi kèm).
4. **Tập trung 2–5 goal** trọng yếu nhất tại một thời điểm (nguyên tắc 80–20).
5. **Align bottom-up:** Hoàn thành các goal nhánh phải đóng góp trực tiếp vào hoàn thành goal tổng.

**Ràng buộc Key Results (KR) / Metric đo lường:**
- Mỗi goal chỉ chọn **1–3 chỉ số** cốt lõi (tối đa **5** chỉ số để tránh loãng).
- **3 dạng measure phổ biến:**
  1. *Số tuyệt đối trung bình* — VD: lượng lệnh giao dịch trung bình ngày.
  2. *Tỉ lệ đạt ngưỡng (threshold rate)* — VD: tỉ lệ hồ sơ margin xử lý dưới 3 ngày; tỉ lệ lệnh vay được giải ngân thành công mỗi ngày trên 70%.
  3. *Giá trị phân vị (percentile X%)* — VD: **P95 thời gian xử lý giải ngân ≤ 2 giờ** hoặc **P90 độ trễ khớp lệnh < 50 ms**.
- KR phải tạo thách thức thực chất, kịp thời thay thế khi lỗi thời (*outdated*), và đạt đủ KR phải đảm bảo đạt goal.
- *Quy mô tham chiếu (tránh quá tải metric):* 1 owner quản lý 1–3 sản phẩm × 2–5 goal/sản phẩm × 1–3 KR/goal → ngưỡng hợp lý khoảng **20–30 KR**.

---

## 4. Đánh Giá Kết Quả Phân Tích (Probe Analysis)

Áp dụng khung 4 bước này khi review hoặc tự kiểm định bất kỳ báo cáo phân tích/dashboard nào:

1. **Clarify how to collect data:** Kiểm tra điều kiện lọc dữ liệu có khớp ngữ cảnh nghiệp vụ không; rà lỗi dữ liệu lỗi thời (outdated), quan sát nhầm tập đối tượng, nguồn thiếu tin cậy hoặc giá trị ngoài miền hợp lý (VD: giá vượt trần/sàn).
2. **What method is applied?** Xác minh phương pháp phân tích đã chọn có phù hợp loại outcome không; diễn giải ngắn gọn phương pháp bằng ngôn ngữ nghiệp vụ (3–5 câu). Nếu báo cáo gốc không nêu rõ phương pháp → gắn `# NEEDS-SPEC` hoặc yêu cầu làm rõ.
3. **Evaluate arguments:** Đánh giá độc lập từng nhận định chính (*Main answer / argument*) bằng tư duy logic & phản biện; kiểm tra tính liên quan với goal, tránh bị dẫn dắt bởi con số chọn lọc, và xác nhận có đề xuất next step đủ dùng.
4. **How impact to business:** Ước lượng rủi ro nếu ra quyết định theo kết quả:
   - Độ tin cậy thấp → khuyến nghị làm lại hoặc đổi phương pháp phân tích.
   - Độ tin cậy cao → khuyến nghị thí điểm trên tập nhỏ, quan sát kết quả rồi mới mở rộng.

---

## 5. Thử Nghiệm & Ra Quyết Định Data-Driven

### Tiêu chuẩn một thử nghiệm (Experiment / A-B Test) hợp lệ
- Xuất phát từ câu hỏi cụ thể, phạm vi hẹp, không dàn trải.
- Thử nghiệm trên tập nhỏ trước khi mở rộng.
- Kiểm tra pipeline ghi nhận trước khi chạy, đảm bảo dữ liệu thử nghiệm được lưu trữ và truy xuất được.
- Phân bổ sample ngẫu nhiên (*randomization*), tránh selection bias.
- Tuân thủ kế hoạch ban đầu, **không can thiệp giữa chừng** hay dừng sớm vì kết quả tạm thời chưa như kỳ vọng (*peeking*).
- Minh bạch kết quả dù tích cực hay tiêu cực; nếu độ tin cậy chưa đủ thì thiết kế chạy lại thay vì ép kết luận.

### Vòng tròn ra quyết định DDDM (8 bước)
1. Bắt đầu từ goal và sắp xếp ưu tiên (*prioritize*).
2. Thống nhất bài toán & giả thuyết với Stakeholder / Data team (dùng `ba-interview-me` nếu còn điểm mờ).
3. Thực hiện phân tích dữ liệu.
4. Đánh giá và phản biện kết quả phân tích (Probe Analysis).
5. Đánh giá độ tin cậy và mức độ bất định (*uncertainty*).
6. Ước tính tác động nghiệp vụ nếu triển khai hành động.
7. Lên kế hoạch hành động tiếp theo (experiment / A-B test / survey) và triển khai trên tập nhỏ.
8. Kết thúc giai đoạn thử nghiệm, review hiệu quả, đặt goal mới và lặp lại vòng tròn.

---

## 6. Trực Quan Hóa & Chọn Biểu Đồ

> Nguyên tắc chung: Chọn biểu đồ dựa trên **câu hỏi cần trả lời (purpose)** trước, không chọn để trang trí. Nếu người xem cần tự rút insight, ưu tiên biểu đồ đơn giản, dễ đọc.

| Mục tiêu thể hiện | Loại biểu đồ phù hợp | Lưu ý áp dụng |
|---|---|---|
| **Single value – Value** | Number chart | Làm nổi bật 1 chỉ số đơn lẻ (doanh thu, chi phí, khối lượng giao dịch…). |
| **Single value – Indicator** | Number compare / Number with trendline | Kèm chỉ báo tăng/giảm so với kỳ liền trước. |
| **Compare with goals (KPI)** | Bullet chart, Gauge chart | Phản ánh tiến độ thực tế so với ngưỡng mục tiêu/KPI. |
| **Comparison** | Bar chart, Column chart, Line chart, Combine chart | **Line chart giới hạn tối đa 3–4 đường**/biểu đồ để tránh rối mắt. |
| **Composition** | Pie chart, Area chart | Pie chỉ dùng khi ít danh mục; Area nhấn mạnh xu hướng tổng thể hơn là giá trị chi tiết từng điểm. |
| **Distribution & Flow** | Histogram, Box plot, Map chart *(geospatial)*, Funnel chart *(conversion flow)* | **Histogram:** phân bố tần suất theo bin. **Box plot:** tóm tắt Q1, median, Q3 cùng 2 đầu râu (min/max trong ngưỡng không ngoại lai, thường `Q1 − 1.5×IQR` đến `Q3 + 1.5×IQR`), kèm tổng observation và outlier — tiết kiệm không gian khi so sánh nhiều nhóm. **Funnel:** tỉ lệ chuyển đổi qua từng giai đoạn. **Map:** phân bố theo địa lý. |
| **Relationship** | Scatter plot, Bubble plot | Scatter cho 2 biến định lượng; Bubble cho 3 biến (x, y, kích thước z), giới hạn số điểm để tránh chồng lấp. |
| **Tra cứu chi tiết** | Table chart | Dùng khi cần xem số liệu chi tiết từng dòng/cột. |

---

## 7. Mẫu Báo Cáo Research (Research Template)

> Áp dụng cho bài phân tích dữ liệu / research report (lưu tại `workspace/issues/{issueKey}/trace/` hoặc `workspace/adhoc/{slug}/trace/`). **Không** áp dụng cho `spec/tracking-plan.json` hay `refined.md` của `ba-design-tracking`.

Mọi báo cáo phân tích gồm đủ **5 mục**:
1. **Goal:** Bối cảnh yêu cầu (gắn link Jira/thread/tài liệu) + danh sách mục tiêu cần đạt.
2. **Method:** Cách tiếp cận goal (logic tree / bộ câu hỏi), phương pháp phân tích, và mô tả chi tiết sample dữ liệu (kỳ thời gian, bộ lọc, tiêu chí loại trừ).
3. **Resource:** Link dashboard, dataset, SQL/code; file dữ liệu bổ trợ lưu đúng thư mục `source/` hoặc `trace/` trong workspace tương ứng theo `workspace-paths.md`.
4. **Answers:** Trình bày theo cấu trúc *top-down* hoặc *bottom-up*; mỗi nhận định (argument) bắt buộc đi kèm evidence (số liệu, chart, link BI/query).
5. **Conclusion:** Tóm tắt findings chính + suggestion/next step cụ thể, kèm rủi ro/uncertainty và 1 hành động tiếp theo rõ ràng.

---

## 8. Checklist Bàn Giao & Anti-Patterns

### Checklist rà soát (Task phân tích / metric / dashboard)
- [ ] Goal, câu hỏi và kỳ vọng đầu ra đã rõ ràng, khớp mục tiêu tổng.
- [ ] Định nghĩa metric/dimension, đơn vị và kỳ thời gian thống nhất xuyên suốt.
- [ ] Metric đạt 5 tiêu chí (*Simple, Standardized, Relevant, Precise, Relative vs Absolute*).
- [ ] Sample hợp lệ (không bias/quá nhỏ); outlier được xác định và xử lý có chủ đích.
- [ ] Dữ liệu đã xác minh từ nguồn UAT READ-ONLY (hoặc nguồn được cấp phép), khớp ràng buộc nghiệp vụ.
- [ ] Mọi kết luận có evidence kiểm chứng được (số liệu, chart, link BI, query).
- [ ] Báo cáo đủ 5 mục Research Template và lưu đúng đường dẫn `workspace-paths.md`.
- [ ] Đã tự kiểm định bằng Probe Analysis; có suggestion/next step và `## 📊 Confidence Assessment`.

### Anti-Patterns (Cấm)
- Đặt goal bằng động từ hành động, thiếu mốc thời gian hoặc dàn trải quá nhiều goal/KR.
- Chỉ đưa giá trị tuyệt đối hoặc chỉ tương đối khi bối cảnh cần cả hai để tránh hiểu nhầm quy mô.
- Khái quát hóa kết luận cho toàn bộ tổng thể từ sample nhỏ hoặc bị bias.
- Mặc định xóa bỏ ngoại lai mà không kiểm tra ý nghĩa nghiệp vụ.
- Trình bày con số/kết luận không có evidence hoặc không có suggestion/next step.
- Can thiệp giữa chừng khi chạy experiment/A-B test hoặc che giấu kết quả trái kỳ vọng.
- Diễn giải sai thống kê (đánh đồng p-value với "xác suất kết luận sai", nhầm threshold rate với percentile, nhầm Type I/II error với L1/L2 loss).
- Tự bịa dữ liệu/metric khi chưa xác minh nguồn thật.
