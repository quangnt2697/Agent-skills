# Cẩm Nang Vận Hành Đối Chiếu Dữ Liệu TimescaleDB KRX MDDS

Tài liệu tham chiếu chi tiết cho skill `db-timescale-reconciler`: Bảng danh mục query, cấu trúc database, enum phiên giao dịch, bảng lỗi và mẫu báo cáo chuẩn.
Hub schema đầy đủ: [TimescaleDB Schema Hub](../../../../../references/timescale-schema.md) · Chi tiết client models / raw FIX / SFTP: [Bộ tri thức TimescaleDB](../../../../../references/timescale/).

---

## 1. Bảng Tên Bảng DB & Partition Key

| Layer | Bảng | Msg Sở | Partition Key | Ghi chú |
|-------|------|--------|---------------|---------|
| **RAW** | `prices` | Price (X) | `sending_time` | Thay thế bảng deprecated `ticks`; dùng `gross_trade_amt`, OHLC nằm trong `md_entry` JSONB |
| **RAW** | `security_definition_snapshot` | Security Definition (d) | — | Bảng snapshot |
| **V3** | `krx_mdds_v3_ticks` | Price (X) + `highest_price`/`lowest_price`/`open_price` | `sending_time` | **Không có** `side`/`avg_price`/`board_id_original` |
| **V3** | `krx_mdds_v3_ticks_extra` | Price (X) + system calculation (`side`, `avg_price`) | `sending_time` | Extra trade fields |
| **V3** | `krx_mdds_v3_top_prices` | Price (X) — `bid`/`offer` JSONB | `sending_time` | Sổ lệnh 3 giá (không có `bid_price_1`/`ask_price_1`) |
| **V3** | `krx_mdds_v3_market_indices` | Index (M1) | `transact_time` | Chỉ số thị trường |
| **V3** | `krx_mdds_v3_board_events` | Security Status (f) — không có symbol | `sending_time` | Board status đã gộp |
| **V3** | `krx_mdds_v3_symbol_board_events` | Security Status (f) — có symbol | `sending_time` | Trạng thái từng mã (không phải Msg MI `symbol_events`) |
| **V3** | `krx_mdds_v3_trading_foreign_investors` | Trading Foreign (MT) + Foreigner Order Limit (MF) | `sending_time` | Giao dịch khối ngoại + room |
| **V3** | `security_definition_v3` | Security Definition (d) + M7 + MA | — | Danh mục mã niêm yết (19 cột trên UAT) |
| **V3** | `expected_price_v3` | Deem Trade Price (ME) + Symbol Closing Information (M8) | `sending_time` | Giá dự kiến ATO/ATC + `close_price` |
| **V2** | `krx_mdds_v2_ticks` | Price (X) — V2 client model DNSE Web/App/Price Board | `sending_time` | Có `side` + `board_id_original`; đối chiếu V3 vs V2 |
| **V2** | `krx_mdds_v2_top_prices` | Price (X) — V2 client model DNSE Web/App/Price Board | `sending_time` | Đối chiếu V3 vs V2 |
| **V2** | `krx_mdds_v2_stock_ohlc` | OHLC source | `time` | Nguồn nến; `resolution` UAT: `MIN1/MIN3/MIN5/MIN15/MIN30/HOUR1/DAY/WEEK` |
| **Derived** | `stock_ohlc` | Aggregated từ V2 OHLC | `time` | Nến tổng hợp |

**Bẫy kiểu dữ liệu & JOIN:**
- Raw dùng `text` cho `market_id`/`board_id`/`trading_session_id`; client model dùng INT (`int4`/`bigint`). Ngoại lệ: `krx_mdds_v3_trading_foreign_investors.trading_session_id` là `text`; `*_traded_amount` là `bigint` (raw MT là `double precision`).
- Raw `symbol` thường là ISIN, `ticker_code` là mã ngắn; client model `symbol` là ticker, `isin` là ISIN → JOIN chéo phải qua `security_definition_v3.isin`/`ticker_code` (hoặc `isin_map`), không JOIN trực tiếp `v3.symbol = raw.symbol`.
- `security_definition_v3` hiện có 19 cột trên UAT (gồm `sector_type_code`); `prices` có `created_date`; `disclosures` có `body`; `instrument_sbrs` có `representative_symbol_code` (docx nguồn thiếu 4 cột này).
- **Đơn vị đo raw vs V3 ticks (cổ phiếu/ETF):** raw `prices` lưu giá VNĐ, KL cổ phiếu, GTGD VNĐ; V3 ticks lưu giá nghìn VNĐ (÷1000), KL lô 10 CP (÷10), GTGD tỷ VNĐ (÷1e9). Khi so sánh raw↔V3 phải quy đổi (`×1000` giá, `×10` KL, `×1e9` GTGD); mặc định loại trừ phái sinh `market_id = 3` (hệ số khác).
- **JOIN tick drift theo `sending_time`:** UAT có thể lệch mili-giây giữa raw `prices.sending_time` và `krx_mdds_v3_ticks.sending_time` (ví dụ HPG: raw `.597` vs V3 `.618`), nên JOIN chính xác có thể bỏ sót tick — follow-up nên xem xét window join hoặc join theo `transact_time` nếu bổ sung cột.
- **Foreign trading V3 (`krx_mdds_v3_trading_foreign_investors`)** chứa cả bản tin MT + MF và bản ghi lặp theo board: dùng `MAX(total_buy_volume/total_sell_volume/total_*_traded_amount)` (giá trị lũy kế ngày) khi so sánh, tránh `SUM` gây double-count.

---

## 2. trading_session_id Enum Map (DB lưu INT)

| Giá trị DB (int) | Code Sở (string) | Tên phiên |
|---|---|---|
| 1 | "01" | GT Order Load |
| **2** | **"10"** | **ATO — Opening Call Auction** |
| 3 | "11" | ATO Extension |
| 4 | "20" | Call Auction after Halt |
| 5 | "21" | CA after Halt Extension |
| **6** | **"30"** | **ATC — Closing Call Auction** |
| **7** | **"40"** | **Continuous Auction (Khớp lệnh liên tục)** |
| 8 | "50" | VI Call Auction |
| 9 | "51" | VI CA Extension |
| 10 | "60" | Order Accept Only |
| 12 | "80" | PCA (Periodic Call Auction) |
| 13 | "90" | Trading Halt |
| 14 | "99" | Board Closing |

> Khi filter phiên: dùng **integer** (ví dụ: `trading_session_id IN (2, 6, 7)`), **KHÔNG** dùng string ('10', '30', '40').

---

## 3. board_id Quy Tắc Gộp (theo từng client model)

| Model | board_id | Gộp từ board Sở |
|---|---|---|
| `krx_mdds_v2_stock_infos` | `G1` | **G1 + G7** (G3 tách riêng là post-closing) |
| Ticks / TopPrice / BoardEvent / SymbolBoardEvent | `G1` | G1 + G7 + G3 (lô chẵn + buy-in + post-closing) |
| Tất cả model trên | `T1` | T1 + T2 + T3 (thỏa thuận lô chẵn regular/pre/post) |
| Tất cả model trên | `T4` | T4 + T6 (thỏa thuận lô lẻ regular/post) |
| Tất cả model trên | `G4` | G4 only (lô lẻ) |

## 3.1. OHLC resolution Enum (giá trị thực trên UAT)

`MIN1`, `MIN3`, `MIN5`, `MIN15`, `MIN30`, `HOUR1`, `DAY`, `WEEK` — dùng đúng giá trị này trong SQL (docx nguồn ghi `1m, 3m...`; docs enum ghi `1, 3...`).

---

## 4. Xử Lý Lỗi Thường Gặp

| Lỗi | Nguyên nhân | Cách xử lý |
|---|---|---|
| HTTP 401/403 | Session token hết hạn | Cập nhật `METABASE_UAT_API_TOKEN` hoặc `METABASE_UAT_SESSION_TOKEN` trong `.env` rồi thử lại |
| Query timeout | Scan dữ liệu quá lớn | Kiểm tra điều kiện `sending_time >= ...` (partition pruning), thu hẹp khoảng thời gian |
| Column not found | Sai lệch schema v2/v3 | Xác nhận tên cột qua `\d table_name`, không tự ý đổi tên cột trong SQL |
| Kết quả rỗng | Không có dữ liệu | Xác nhận ngày kiểm tra có phải ngày giao dịch (loại trừ T7, CN, ngày lễ) |
