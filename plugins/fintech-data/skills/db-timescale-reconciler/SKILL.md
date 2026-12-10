---
name: db-timescale-reconciler
description: "Quét, đối chiếu và phát hiện sai lệch dữ liệu thị trường KRX MDDS trên TimescaleDB UAT. Bao gồm kiểm tra count parity, value drift (giá/khối lượng), NULL/invalid scan, duplicate key, late-arriving data (created_at vs sending_time), và OHLC gap detection cho 11 topic nghiệp vụ. Kích hoạt khi người dùng gõ /db-recon, yêu cầu \"đối chiếu dữ liệu\", \"kiểm tra lệch tick/topprice/ohlc/giá\", \"so sánh v3 vs v2\", hoặc khi cần xác minh tính toàn vẹn dữ liệu sau deploy pipeline MDDS mới."
metadata:
  version: "1.0.0"
  short-description: "Quét, đối chiếu và phát hiện sai lệch dữ liệu thị trường KRX..."
  disable-auto-invoke: true
---

# db-timescale-reconciler

> 🛡️ **Grounding (grounding-contract):** Mọi số liệu, assertion, endpoint, mã lỗi phải lấy từ nguồn thật (Jira/Spec/DB/Code); thiếu thì ghi `NEEDS-INPUT`/`NEEDS-SPEC` và hỏi lại, KHÔNG suy diễn. Chỉ báo "đã xong" khi có bằng chứng thực (file tồn tại, exit code 0); công cụ/n8n lỗi thì báo nguyên văn và DỪNG, KHÔNG giả lập kết quả. Cấm sao chép số liệu từ ví dụ mẫu.

> 🔒 **Scope & Permission:** Tier 1 (READ-ONLY) · Single-Task Hard Stop sau artifact · Tuân thủ tuyệt đối [autonomy-contract.md](../../../../.agents/rules/autonomy-contract.md).

## Input Bắt Buộc & Bằng Chứng Hoàn Thành
- **Input bắt buộc:** Ngày, suite/topic cần đối chiếu và kết nối Metabase UAT hợp lệ. Thiếu input thì dừng và hỏi lại, không tự điền.
- **Bằng chứng hoàn thành:** Output thật của `db-recon.js` (exit code, số bản ghi); không kết nối được thì dừng, không đưa số liệu.

## Overview (Tổng quan)

Phát hiện sai lệch dữ liệu chứng khoán KRX MDDS trên TimescaleDB UAT qua Metabase UAT API (`${METABASE_UAT_URL}`, DB ID: `${METABASE_UAT_DB_TIMESCALE_ID}`). Bao gồm 11 topic MDDS: Ticks, TopPrices, ExpectedPrice, OHLC, Indices, BoardEvents, SymbolBoardEvents, ForeignTrading, SecurityDefinition, VolatilityInterruption, TradeExtra.

## When to Use (Khi nào sử dụng)

- Kích hoạt khi cần đối chiếu dữ liệu thị trường KRX MDDS Ticks v3 hôm nay hoặc trong quá khứ trên môi trường UAT.
- Kích hoạt khi nghi ngờ có value drift (lệch giá, lệch khối lượng) giữa bảng raw (`prices`) và bảng transformed (`krx_mdds_v3_*`).
- Kích hoạt khi cần rà soát nến OHLC bị thiếu (gap) hoặc bản ghi ghi muộn sau phiên.
- Sau khi deploy phiên bản pipeline dữ liệu MDDS mới lên môi trường UAT.

**Khi KHÔNG sử dụng:**
- Chạy khi chưa có kết nối Metabase/TimescaleDB UAT hợp lệ (`METABASE_UAT_URL`, `METABASE_UAT_API_TOKEN`).
- Thực hiện sửa đổi (mutate/fix) trực tiếp vào DB — skill này 100% Read-Only, chỉ phát hiện và đối chiếu.
- Kiểm thử chức năng API đặt lệnh hoặc luồng giao dịch của người dùng → Dùng `qa-run-test`.

## Quy Tắc An Toàn & Thực Thi (Execution Rules)

1. **Zero-Mutation Policy:** Tuyệt đối READ-ONLY. Mọi query phải qua `sanitizeQuery()` trước khi chạy. Nghiêm cấm INSERT, UPDATE, DELETE, TRUNCATE, DROP.
2. **TimescaleDB Partition-First Rule:** Luôn có điều kiện `WHERE sending_time >= '{{date}}'::date AND sending_time < '{{date}}'::date + INTERVAL '1 day'` để kích hoạt chunk exclusion. Tuyệt đối không filter đơn độc trên `created_at` gây full table scan.
3. **Thực thi qua CLI/Engine (UAT-only):**
   ```bash
   node ${AGENT_SKILLS_HOME:-.}/scripts/db/db-recon.js master-dashboard          # Dashboard tổng quan 11 topic
   node ${AGENT_SKILLS_HOME:-.}/scripts/db/db-recon.js --suite=core              # 4 bài trọng tâm trên UAT
   node ${AGENT_SKILLS_HOME:-.}/scripts/db/db-recon.js recon-ticks               # Đối chiếu ticks
   ```
4. **Tham chiếu chi tiết:**
   - Tra cứu schema bảng, enum phiên và mã lỗi: [references/recon-operational-guide.md](references/recon-operational-guide.md).
   - Danh mục 26 câu SQL chuẩn hóa: [assets/reconciliation-queries.json](assets/reconciliation-queries.json).

## Verification (Xác minh)

- [ ] 100% câu query tuân thủ Read-Only và Partition-First (`sending_time`).
- [ ] Báo cáo ghi nhận đủ số bản ghi, độ trễ latency và tỷ lệ khớp giữa các bảng.
- [ ] Bất kỳ điểm sai lệch (drift) nào vượt ngưỡng đều có symbol, timestamp cụ thể để bàn giao xử lý.

## Red Flags (Cờ đỏ)

- Chạy query không có mệnh đề `WHERE sending_time >= ...` trên bảng TimescaleDB.
- Xuất hiện câu lệnh thay đổi dữ liệu trong catalog query.
- Bỏ qua EXPLAIN check trước khi chạy các query quét sâu vào `created_at`.
- Quên đặt giới hạn LIMIT cho các câu query audit lỗi.

## Common Rationalizations (Những lời Biện minh Thường gặp)

- *"Dữ liệu hôm nay nhìn bình thường trên bảng giá, khỏi cần recon"* → Bảng giá frontend chỉ hiển thị tick mới nhất, không phản ánh mất tick ở giữa phiên.
- *"Query thẳng vào cột created_at cho nhanh"* → TimescaleDB partition theo `sending_time`. Quên partition key sẽ gây Seq Scan làm quá tải database.
- *"Chạy UPDATE tạm để sửa giá sai trên DB"* → Vi phạm nghiêm trọng Zero-Mutation Policy. Mọi sửa đổi phải xử lý từ pipeline gốc.

---
