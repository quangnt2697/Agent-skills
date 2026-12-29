# Từ Điển Schema TimescaleDB (Market Info / KRX)

## 1. Tổng Quan
- **Database ID trên Metabase UAT:** `${METABASE_UAT_DB_TIMESCALE_ID}` (Mặc định: `644`)
- **Database ID trên Metabase PROD:** `${METABASE_PROD_DB_TIMESCALE_ID}` (Mặc định: `7`)
- **Hệ quản trị CSDL:** TimescaleDB (PostgreSQL Extension)
- **Tổng số bảng trong schema public:** `118` bảng
- **Công cụ đối chiếu & kiểm định dữ liệu:** `npm run db:recon`, `npm run db:recon:core`, `npm run db:recon:prod`
- **Tài liệu tham chiếu chuẩn:** [`references/securities-domain-rules.md`](./securities-domain-rules.md)
- **Bộ tri thức MDDS chi tiết (on-demand):**
  - [Client Models V2/V3](timescale/01-client-models-v2-v3.md) — 29 bảng client model, enum INT, board grouping, snapshot, công thức dẫn xuất
  - [Exchange Raw — MDDS FIX Realtime](timescale/02-exchange-raw-mdds-fix.md) — 30 MsgType / 33 bảng raw FIX (mô tả đầy đủ từng cột)
  - [Exchange Raw — SFTP EOD](timescale/03-exchange-raw-sftp-eod.md) — 10 file SFTP / 11 bảng raw (spec v1.6)

> [!CAUTION]
> **QUY TẮC BẤT BIẾN VỀ TÊN BẢNG VS ID METABASE:**
> - Cột `ID Metabase` trong tài liệu này chỉ là ID nội bộ của môi trường Metabase UAT để tiện tra cứu GUI.
> - **ID của các bảng trên Metabase Production KHÁC HOÀN TOÀN với UAT** (do Metabase tự sinh ID sequence độc lập khi scan schema).
> - **TUYỆT ĐỐI KHÔNG** dùng Metabase Table ID trong code query. Mọi truy vấn SQL Native qua `/api/dataset` **BẮT BUỘC dùng Tên Bảng (Table Name)** (ví dụ: `FROM security_definition_v3`, `FROM krx_mdds_v3_ticks`). Tên bảng trong PostgreSQL là hằng số đồng nhất 100% giữa UAT và PROD.

---

## 2. Cách Tra Cứu & Đối Chiếu Dữ Liệu

```bash
# Đối chiếu tổng quan TimescaleDB KRX MDDS (Master Dashboard):
npm run db:recon

# Chạy đối chiếu 4 query cốt lõi & volume traded (16:00 daily):
npm run db:recon:core

# Đối chiếu dữ liệu trực tiếp trên Production:
npm run db:recon:prod

# Truy vấn qua n8n Fast-Path:
node scripts/lib/n8n-client.js queryMetabase "SELECT * FROM security_definition_v3 LIMIT 10;"
```

---

## 2.1. Quy Tắc Ưu Tiên Phiên Bản Bảng (V3 > V2 Matrix)

> [!IMPORTANT]
> **QUY TẮC BẮT BUỘC:** Khi truy vấn hoặc tham chiếu dữ liệu chứng khoán trong TimescaleDB, Agent **BẮT BUỘC** ưu tiên sử dụng các bảng chuẩn **v3**. Chỉ khi nghiệp vụ không có bảng v3 tương ứng thì mới fallback sử dụng bảng **v2**.

| Dữ Liệu Nghiệp Vụ | Bảng Ưu Tiên Số 1 (V3) | Bảng Dự Phòng (V2 Fallback) | Ghi Chú Nghiệp Vụ |
| :--- | :--- | :--- | :--- |
| **Khớp lệnh Tick Realtime** | `krx_mdds_v3_ticks` | `krx_mdds_v2_ticks` | v3 thêm `highest_price/lowest_price/open_price`; **không có** `side`/`avg_price`/`board_id_original` (v2 ticks có `side` + `board_id_original`). Snapshot: `krx_mdds_v2_ticks_snapshots` |
| **Khớp lệnh Tick Mở rộng** | `krx_mdds_v3_ticks_extra` | `ticks_statistic_daily_with_side_v2` | Phân loại lệnh mua/bán chủ động: `side` (BUY nếu `match_price ≥ best ask`, SELL nếu `≤ best bid`) và `avg_price` = `GrossTradeAmt / TotalVolumeTraded` (phái sinh chia thêm `contract_multiplier`). Snapshot: `krx_mdds_v3_ticks_extra_snapshots` |
| **Sổ lệnh Top 3/10 Giá** | `krx_mdds_v3_top_prices` | `krx_mdds_v2_top_prices` | Sổ lệnh tốt nhất mua/bán dạng `bid`/`offer` jsonb. Snapshot: `krx_mdds_v3_top_price_snapshots` (V2: `krx_mdds_v2_top_price_snapshots`) |
| **Đặc tả Mã Chứng Khoán** | `security_definition_v3` | `security_definitions` | Thông tin niêm yết, lô chẵn/lẻ, biên độ giá. Snapshot: `security_definition_snapshot_v3` |
| **Sự kiện Bảng Giao Dịch** | `krx_mdds_v3_board_events` | `krx_mdds_v2_board_events` | Cờ chuyển phiên ATO, Liên tục, ATC. Snapshot: `krx_mdds_v3_board_event_snapshots` / `krx_mdds_v2_board_event_snapshots` |
| **Sự kiện Bảng Theo Từng Mã** | `krx_mdds_v3_symbol_board_events` | `krx_mdds_v2_symbol_board_events` | Sự kiện phiên theo từng mã (nguồn `Security Status` có symbol) |
| **Chỉ số Thị Trường** | `krx_mdds_v3_market_indices` | `krx_mdds_v2_market_indices` | VN-Index, VN30, HNX-Index... Snapshot: `krx_mdds_v3_market_index_snapshots` / `krx_mdds_v2_market_index_snapshots` |
| **Giao Dịch Khối Ngoại** | `krx_mdds_v3_trading_foreign_investors` | `trading_result_of_foreign_investors` | Mua/bán ròng và room ngoại real-time (nguồn MT + MF) |
| **Giá Dự Kiến ATO/ATC** | `expected_price_v3` | *(Không có)* | Gồm cả `close_price` (M8); snapshot `expected_price_v3_snapshots` |
| **Giá Trần / Sàn / Tham Chiếu** | `security_definition_v3` | `krx_mdds_v2_stock_infos` | **Bảng v3** có `ceiling_price`, `floor_price`, `basic_price` (=ref) |
| **Biểu đồ Nến (OHLC)** | *(Chưa có v3)* | `krx_mdds_v2_stock_ohlc` | **Dùng v2** cho nến cổ phiếu, index và phái sinh |
| **Phiên giao dịch theo mã** | *(Chưa có v3)* | `krx_mdds_v2_symbol_trading_sessions` | **Dùng v2** để kiểm tra session theo symbol (snapshot: `krx_mdds_v2_symbol_trading_session_snapshots`) |

---

## 2.2. Data Lineage 73 Bảng & Schema Gotchas (MDDS)

**Phạm vi tài liệu `market_data_schema_raw_and_models_EN.docx` (2026-12-25): 73 bảng = 65 bảng có định nghĩa cột + 8 bảng "Same structure"**
- **Exchange raw — MDDS FIX realtime:** 30 MsgType → 33 bảng (chi tiết: [02-exchange-raw-mdds-fix.md](timescale/02-exchange-raw-mdds-fix.md))
- **Exchange raw — SFTP EOD:** 10 file (spec v1.6) → 11 bảng, gồm `security_definition_internal` dựng từ `TRDGES0II10` + `TRDGES0II20` (chi tiết: [03-exchange-raw-sftp-eod.md](timescale/03-exchange-raw-sftp-eod.md))
- **Client models:** 29 bảng = 14 V2 (DNSE web/app/price board) + 15 V3 (OpenAPI customers) (chi tiết: [01-client-models-v2-v3.md](timescale/01-client-models-v2-v3.md))
- **45 bảng còn lại** trong 118 bảng là legacy/monitoring (`ticks`, `top_prices`, `stock_infos`, `stock_quote`, `pg_stat_*`, `trend_line_*`...) — chưa có mô tả cột chi tiết.

**Lineage chính (raw → client model):**
| Client model | Nguồn raw |
| :--- | :--- |
| `krx_mdds_v2_stock_infos` (+ snapshot) | Security Definition, Security Information Notification (M7), Open Interest (MA), Deem Trade Price (ME), Symbol Closing Information (M8), Price (X), Trading Result of Foreign Investors (MT), Foreigner Order Limit (MF) |
| `security_definition_v3` (+ snapshot) | Security Definition (d) + M7 + MA |
| `krx_mdds_v*_top_prices` / `*_ticks` / `*_ticks_extra` | Price (X) (+ system calculation: `side`, `avg_price` ở ticks_extra) |
| `expected_price_v3` (+ snapshot) | Deem Trade Price (ME) + Symbol Closing Information (M8) |
| `krx_mdds_v2_*ohlc*` | Aggregated from Price (ticks) |
| `krx_mdds_v*_market_indices` (+ snapshot) | Index (M1) |
| `krx_mdds_v*_board_events` (+ snapshot) | Security Status (f) — messages **without** symbol |
| `krx_mdds_v*_symbol_board_events` | Security Status (f) — messages **with** symbol |
| `krx_mdds_v3_trading_foreign_investors` | Trading Result of Foreign Investors (MT) + Foreigner Order Limit (MF) |

**Schema Gotchas (bắt buộc nhớ khi viết SQL/assertion):**
- **`symbol` khác bản chất giữa 2 lớp:** raw `symbol` = ISIN (thường), `ticker_code` = mã ngắn; client model `symbol` = ticker, `isin` = ISIN → JOIN chéo phải qua `security_definition_v3.isin`/`ticker_code` (hoặc `isin_map`), không JOIN trực tiếp `v3.symbol = raw.symbol`.
- **Gộp board có chủ đích khác nhau:** `krx_mdds_v2_stock_infos` gộp `G1 = G1 + G7` và **tách `G3`**; Ticks/TopPrice/BoardEvent/SymbolBoardEvent gộp `G1 = G1 + G7 + G3`; chung: `G4` odd lot, `T1 = T1+T2+T3`, `T4 = T4+T6`; `board_id_original` chỉ có ở một số bảng V2.
- **Kiểu dữ liệu:** raw dùng `text` cho `market_id`/`board_id`/`trading_session_id`; client model dùng INT (Protobuf enum). Ngoại lệ: `krx_mdds_v3_trading_foreign_investors.trading_session_id` là `text`; `krx_mdds_v3_trading_foreign_investors.*_traded_amount` là `bigint` (raw MT: `double precision`).
- **Đơn vị đo raw vs client model (cổ phiếu/ETF — xác minh UAT 2026-10-23 HPG):** raw `prices` lưu giá **VNĐ** (21050), KL **cổ phiếu** (1.512.400), GTGD **VNĐ** (31.861.235.000); V3 ticks lưu giá **nghìn VNĐ** (21.05), KL **lô 10 CP** (151.240), GTGD **tỷ VNĐ** (31.861235). Quy đổi khi so sánh raw↔V3: giá `×1000`, KL `×10`, GTGD `×1e9` (xem `scripts/lib/recon-engine.js` cho KL; áp dụng mặc định cho cổ phiếu/ETF, sản phẩm khác cần kiểm tra hệ số).
- **Enum INT client model** (spec MDDS KRX Confluence 2904293396): `market_id`: BDO=1, BDX=2, DVX=3, HCX=4, RPO=5, STO=6, STX=7, UPX=8 · `trading_session_id`: 10→2 (ATO), 30→6 (ATC), 40→7 (Continuous), 80→12 (PCA), 90→13 (Halt), 99→14 (Board Closing) · `event_id`: `BOARD_EVENT_ID_*` (AA1=1 ... GT1=30) — mô tả "3 ký tự" trong docx là mã nguồn Sở. Bảng đầy đủ: [01-client-models-v2-v3.md](timescale/01-client-models-v2-v3.md#enum-int-client-models).
- **Công thức:** `side` (BUY nếu `match_price ≥ latest best ask`; SELL nếu `match_price ≤ latest best bid`); `avg_price` = `GrossTradeAmt / TotalVolumeTraded` (phái sinh chia thêm `contract_multiplier`); `Current Room = Total Room − Foreigner Holding Shares`; `foreigner_buy_possible_quantity` = Total Room, `foreigner_order_limit_quantity` = Current Room.
- **OHLC `resolution` (giá trị thực trên UAT):** `MIN1, MIN3, MIN5, MIN15, MIN30, HOUR1, DAY, WEEK` (docx ghi `1m, 3m...`; docs enum ghi `1, 3...` — luôn dùng giá trị UAT).
- **`index_type_code` (UAT):** 001=VNINDEX, 002=HNX, 100=HNX30, 101=VN30, 151=VNXALLSHARE, 301=UPCOM.
- **Snapshot:** 14 bảng snapshot trong docx + 2 bảng V2 ngoài phạm vi (`krx_mdds_v2_top_price_snapshots`, `krx_mdds_v2_symbol_trading_session_snapshots`) — luôn là "latest record per key".
- **Docx thiếu 4 cột so với UAT:** `prices.created_date`, `disclosures.body`, `instrument_sbrs.representative_symbol_code`, `security_definition_v3.sector_type_code` (snapshot v3 tương ứng 19 cột).
- **Mô tả enum bị cắt `…` (117/1.005 ô):** giữ nguyên phần có, không tự đoán phần sau dấu `…`; đối chiếu enum nội bộ/spec khi cần.
- **Typo tên cột thật trên DB (giữ nguyên khi viết SQL):** `symbol_trading_santion_status_code` (raw `security_definition*`), `redumption_date` (raw/`krx_mdds_v2_stock_infos`), `et_fi_navs`, `et_fi_indices`, `contauct_acc_trd_vol/val`, `blk_trd_acc_trd_vol/val`.

---

## 3. Danh Mục Chi Tiết 118 Bảng Theo Nhóm Nghiệp Vụ

### KRX MDDS Dữ liệu Khớp Lệnh & Sổ Lệnh Realtime (36 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `bid_ask` | `78351` | 4 | bid_ask |
| 2 | `krx_mdds_v2_board_event_snapshots` | `78438` | 7 | krx_mdds_v2_board_event_snapshots |
| 3 | `krx_mdds_v2_board_events` | `83685` | 7 | krx_mdds_v2_board_events |
| 4 | `krx_mdds_v2_derivative_stock_ohlc` | `81034` | 10 | krx_mdds_v2_derivative_stock_ohlc |
| 5 | `krx_mdds_v2_index_ohlc` | `86627` | 10 | krx_mdds_v2_index_ohlc |
| 6 | `krx_mdds_v2_market_index_snapshots` | `80216` | 27 | krx_mdds_v2_market_index_snapshots |
| 7 | `krx_mdds_v2_market_indices` | `75015` | 27 | krx_mdds_v2_market_indices |
| 8 | `krx_mdds_v2_stock_info_snapshots` | `74739` | 62 | krx_mdds_v2_stock_info_snapshots |
| 9 | `krx_mdds_v2_stock_infos` | `82742` | 62 | krx_mdds_v2_stock_infos |
| 10 | `krx_mdds_v2_stock_ohlc` | `82318` | 10 | krx_mdds_v2_stock_ohlc |
| 11 | `krx_mdds_v2_symbol_board_events` | `79543` | 7 | krx_mdds_v2_symbol_board_events |
| 12 | `krx_mdds_v2_symbol_trading_session_snapshots` | `91824` | 9 | krx_mdds_v2_symbol_trading_session_snapshots |
| 13 | `krx_mdds_v2_symbol_trading_sessions` | `91823` | 9 | krx_mdds_v2_symbol_trading_sessions |
| 14 | `krx_mdds_v2_ticks` | `87224` | 13 | krx_mdds_v2_ticks |
| 15 | `krx_mdds_v2_ticks_snapshots` | `97095` | 13 | krx_mdds_v2_ticks_snapshots |
| 16 | `krx_mdds_v2_top_price_snapshots` | `74867` | 12 | krx_mdds_v2_top_price_snapshots |
| 17 | `krx_mdds_v2_top_prices` | `81836` | 12 | krx_mdds_v2_top_prices |
| 18 | `krx_mdds_v3_board_event_snapshots` | `90996` | 7 | krx_mdds_v3_board_event_snapshots |
| 19 | `krx_mdds_v3_board_events` | `90995` | 7 | krx_mdds_v3_board_events |
| 20 | `krx_mdds_v3_market_index_snapshots` | `89299` | 27 | krx_mdds_v3_market_index_snapshots |
| 21 | `krx_mdds_v3_market_indices` | `89300` | 27 | krx_mdds_v3_market_indices |
| 22 | `krx_mdds_v3_symbol_board_events` | `90997` | 7 | krx_mdds_v3_symbol_board_events |
| 23 | `krx_mdds_v3_ticks` | `81368` | 14 | krx_mdds_v3_ticks |
| 24 | `krx_mdds_v3_ticks_extra` | `84710` | 17 | krx_mdds_v3_ticks_extra |
| 25 | `krx_mdds_v3_ticks_extra_snapshots` | `89101` | 16 | krx_mdds_v3_ticks_extra_snapshots |
| 26 | `krx_mdds_v3_top_price_snapshots` | `91276` | 10 | krx_mdds_v3_top_price_snapshots |
| 27 | `krx_mdds_v3_top_prices` | `74604` | 11 | krx_mdds_v3_top_prices |
| 28 | `krx_mdds_v3_trading_foreign_investors` | `89055` | 17 | krx_mdds_v3_trading_foreign_investors |
| 29 | `prices` | `86838` | 15 | prices |
| 30 | `stock_quote` | `76791` | 35 | stock_quote |
| 31 | `ticks` | `81791` | 8 | ticks |
| 32 | `ticks_ol` | `81534` | 4 | ticks_ol |
| 33 | `ticks_statistic_daily_with_side_v2` | `81344` | 8 | ticks_statistic_daily_with_side_v2 |
| 34 | `ticks_v2_statistic_daily` | `79865` | 5 | ticks_v2_statistic_daily |
| 35 | `top_prices` | `77650` | 8 | top_prices |
| 36 | `top_prices_ol` | `74892` | 6 | top_prices_ol |

---

### Định Nghĩa Chứng Khoán & Mã Niêm Yết (14 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `delisted_instruments` | `87319` | 12 | delisted_instruments |
| 2 | `elw_underlying_assets` | `80723` | 10 | elw_underlying_assets |
| 3 | `imported_symbol` | `74952` | 1 | imported_symbol |
| 4 | `instrument_derivatives` | `75972` | 48 | instrument_derivatives |
| 5 | `instrument_sbrs` | `78323` | 82 | instrument_sbrs |
| 6 | `security_definition_internal` | `86075` | 48 | security_definition_internal |
| 7 | `security_definition_snapshot` | `78277` | 48 | security_definition_snapshot |
| 8 | `security_definition_snapshot_v3` | `89302` | 19 | security_definition_snapshot_v3 |
| 9 | `security_definition_v3` | `77534` | 19 | security_definition_v3 |
| 10 | `security_definitions` | `82602` | 48 | security_definitions |
| 11 | `security_information_notifications` | `82627` | 12 | security_information_notifications |
| 12 | `security_statuses` | `78896` | 10 | security_statuses |
| 13 | `sessions` | `80445` | 3 | sessions |
| 14 | `symbols` | `81065` | 6 | symbols |

---

### Biểu Đồ Nến & Xu Hướng (OHLC & Trendlines) (17 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `deem_trade_prices` | `75368` | 7 | deem_trade_prices |
| 2 | `expected_price_v3` | `82165` | 10 | expected_price_v3 |
| 3 | `expected_price_v3_snapshots` | `89366` | 9 | expected_price_v3_snapshots |
| 4 | `global_index_ohlc` | `76153` | 10 | global_index_ohlc |
| 5 | `index_ohlc` | `74734` | 10 | index_ohlc |
| 6 | `krx_mdds_v2_derivative_stock_ohlc` | `81034` | 10 | krx_mdds_v2_derivative_stock_ohlc |
| 7 | `krx_mdds_v2_index_ohlc` | `86627` | 10 | krx_mdds_v2_index_ohlc |
| 8 | `krx_mdds_v2_ohlc_snapshot` | `95966` | 10 | krx_mdds_v2_ohlc_snapshot |
| 9 | `krx_mdds_v2_stock_ohlc` | `82318` | 10 | krx_mdds_v2_stock_ohlc |
| 10 | `ohlc` | `78557` | 10 | ohlc |
| 11 | `ohlc_normalization_details` | `75299` | 16 | ohlc_normalization_details |
| 12 | `stock_ohlc` | `85775` | 10 | stock_ohlc |
| 13 | `stock_ohlc_days` | `87510` | 10 | stock_ohlc_days |
| 14 | `stock_ohlc_min1_view` | `84473` | 10 | stock_ohlc_min1_view |
| 15 | `symbol_closing_informations` | `78419` | 7 | symbol_closing_informations |
| 16 | `trend_line_5m` | `83155` | 4 | trend_line_5m |
| 17 | `trend_line_5m_krx` | `76397` | 4 | trend_line_5m_krx |

---

### Thông Tin Mã & Trạng Thái Cổ Phiếu (4 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `stock_info_price_temporary` | `77386` | 9 | stock_info_price_temporary |
| 2 | `stock_infos` | `78064` | 39 | stock_infos |
| 3 | `stock_infos_history` | `88135` | 38 | stock_infos_history |
| 4 | `stock_infos_ol` | `82487` | 32 | stock_infos_ol |

---

### Thị Trường Phái Sinh (Derivatives) (8 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `derivative_price` | `79717` | 24 | derivative_price |
| 2 | `derivative_stock_info_hist` | `78376` | 34 | derivative_stock_info_hist |
| 3 | `derivative_stock_infos` | `87092` | 33 | derivative_stock_infos |
| 4 | `difference_derivative_and_index` | `79354` | 7 | difference_derivative_and_index |
| 5 | `drv_product_events` | `78227` | 6 | drv_product_events |
| 6 | `instrument_derivatives` | `75972` | 48 | instrument_derivatives |
| 7 | `krx_mdds_v2_derivative_stock_ohlc` | `81034` | 10 | krx_mdds_v2_derivative_stock_ohlc |
| 8 | `open_interests` | `81594` | 6 | open_interests |

---

### Quản Trị Rủi Ro Biến Động (Circuit Breaker / VI) (5 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `price_limit_expansions` | `82623` | 9 | price_limit_expansions |
| 2 | `price_recoveries` | `77909` | 20 | price_recoveries |
| 3 | `random_ends` | `78421` | 14 | random_ends |
| 4 | `sector_volatility` | `81625` | 6 | sector_volatility |
| 5 | `volatility_interruptions` | `77808` | 11 | volatility_interruptions |

---

### Giao Dịch Khối Ngoại & Cơ Cấu Nhà Đầu Tư (9 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `foreigner_order_limit_snapshot` | `76337` | 5 | foreigner_order_limit_snapshot |
| 2 | `foreigner_order_limits` | `85510` | 5 | foreigner_order_limits |
| 3 | `investor_per_industries` | `80804` | 13 | investor_per_industries |
| 4 | `investor_per_symbols` | `86388` | 8 | investor_per_symbols |
| 5 | `krx_mdds_v3_trading_foreign_investors` | `89055` | 17 | krx_mdds_v3_trading_foreign_investors |
| 6 | `market_maker_informations` | `76822` | 4 | market_maker_informations |
| 7 | `member_traders` | `87844` | 6 | member_traders |
| 8 | `trading_result_of_foreign_investor_snapshot` | `84398` | 15 | trading_result_of_foreign_investor_snapshot |
| 9 | `trading_result_of_foreign_investors` | `79558` | 15 | trading_result_of_foreign_investors |

---

### Chỉ Số Thị Trường & Quỹ ETF (17 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `difference_derivative_and_index` | `79354` | 7 | difference_derivative_and_index |
| 2 | `et_fi_indices` | `84728` | 5 | et_fi_indices |
| 3 | `et_fi_navs` | `79434` | 5 | et_fi_navs |
| 4 | `etf_index_compositions` | `75029` | 13 | etf_index_compositions |
| 5 | `etf_tracking_errors` | `82728` | 6 | etf_tracking_errors |
| 6 | `exchange_rate_snapshot` | `91056` | 6 | exchange_rate_snapshot |
| 7 | `global_index_ohlc` | `76153` | 10 | global_index_ohlc |
| 8 | `index_constituents_informations` | `80271` | 10 | index_constituents_informations |
| 9 | `index_ohlc` | `74734` | 10 | index_ohlc |
| 10 | `indices` | `81499` | 22 | indices |
| 11 | `krx_mdds_v2_index_ohlc` | `86627` | 10 | krx_mdds_v2_index_ohlc |
| 12 | `krx_mdds_v2_market_index_snapshots` | `80216` | 27 | krx_mdds_v2_market_index_snapshots |
| 13 | `krx_mdds_v2_market_indices` | `75015` | 27 | krx_mdds_v2_market_indices |
| 14 | `krx_mdds_v3_market_index_snapshots` | `89299` | 27 | krx_mdds_v3_market_index_snapshots |
| 15 | `krx_mdds_v3_market_indices` | `89300` | 27 | krx_mdds_v3_market_indices |
| 16 | `market_breadth` | `78261` | 8 | market_breadth |
| 17 | `view_market_index_krx_eod` | `87712` | 4 | view_market_index_krx_eod |

---

### Lịch Giao Dịch, Sự Kiện Quyền & REPO (16 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `change_of_contracts` | `87554` | 19 | change_of_contracts |
| 2 | `coupon_payment_dates` | `87188` | 11 | coupon_payment_dates |
| 3 | `disclosures` | `80121` | 15 | disclosures |
| 4 | `drv_product_events` | `78227` | 6 | drv_product_events |
| 5 | `events` | `81644` | 1 | events |
| 6 | `events_view` | `75198` | 22 | events_view |
| 7 | `holidays` | `78934` | 7 | holidays |
| 8 | `krx_mdds_v2_board_event_snapshots` | `78438` | 7 | krx_mdds_v2_board_event_snapshots |
| 9 | `krx_mdds_v2_board_events` | `83685` | 7 | krx_mdds_v2_board_events |
| 10 | `krx_mdds_v2_symbol_board_events` | `79543` | 7 | krx_mdds_v2_symbol_board_events |
| 11 | `krx_mdds_v3_board_event_snapshots` | `90996` | 7 | krx_mdds_v3_board_event_snapshots |
| 12 | `krx_mdds_v3_board_events` | `90995` | 7 | krx_mdds_v3_board_events |
| 13 | `krx_mdds_v3_symbol_board_events` | `90997` | 7 | krx_mdds_v3_symbol_board_events |
| 14 | `search_events` | `87730` | 3 | search_events |
| 15 | `symbol_events` | `74833` | 7 | symbol_events |
| 16 | `trading_schedules` | `76986` | 8 | trading_schedules |

---

### Hệ Thống & Thống Kê Giám Sát (8 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `pg_stat_kcache` | `77911` | 30 | pg_stat_kcache |
| 2 | `pg_stat_kcache_detail` | `79742` | 33 | pg_stat_kcache_detail |
| 3 | `pg_stat_statements` | `79287` | 52 | pg_stat_statements |
| 4 | `pg_stat_statements_info` | `84592` | 2 | pg_stat_statements_info |
| 5 | `prices_growth_observation` | `95547` | 5 | prices_growth_observation |
| 6 | `prices_read_observation` | `94769` | 7 | prices_read_observation |
| 7 | `search_events` | `87730` | 3 | search_events |
| 8 | `timestamps` | `85817` | 2 | timestamps |

---

### Bảng Nghiệp Vụ Khác (6 bảng)

| STT | Tên Bảng | ID Metabase | Số Cột | Tên Hiển Thị |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `market_making_contracts` | `78961` | 9 | market_making_contracts |
| 2 | `top_n_members_per_symbols` | `83003` | 12 | top_n_members_per_symbols |
| 3 | `top_n_symbols_with_current_prices` | `83350` | 6 | top_n_symbols_with_current_prices |
| 4 | `top_n_symbols_with_high_ratio_of_prices` | `74497` | 6 | top_n_symbols_with_high_ratio_of_prices |
| 5 | `top_n_symbols_with_low_ratio_of_prices` | `87270` | 6 | top_n_symbols_with_low_ratio_of_prices |
| 6 | `top_n_symbols_with_trading_quantities` | `87415` | 6 | top_n_symbols_with_trading_quantities |

---

## 4. Chi Tiết Cấu Trúc Các Bảng Cốt Lõi (Core Tables)

### 4.1. Bảng Chuẩn Thế Hệ Mới (V3 Core Tables - Bắt Buộc Ưu Tiên)

#### Cấu trúc bảng: `security_definition_v3` (ID: 77534)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `market_id` | `int4` | `type/Integer` | - |
| 3 | `board_id` | `int4` | `type/Integer` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `isin` | `text` | `type/Text` | - |
| 6 | `product_id` | `text` | `type/Text` | - |
| 7 | `product_grp_id` | `int4` | `type/Integer` | - |
| 8 | `security_group_id` | `int4` | `type/Integer` | - |
| 9 | `basic_price` | `float8` | `type/Float` | - |
| 10 | `ceiling_price` | `float8` | `type/Float` | - |
| 11 | `floor_price` | `float8` | `type/Float` | - |
| 12 | `open_interest_quantity` | `int8` | `type/BigInteger` | - |
| 13 | `security_status` | `int4` | `type/Integer` | - |
| 14 | `symbol_admin_status_code` | `int4` | `type/Integer` | - |
| 15 | `symbol_trading_method_status_code` | `int4` | `type/Integer` | - |
| 16 | `symbol_trading_sanction_status_code` | `int4` | `type/Integer` | - |
| 17 | `final_trade_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 18 | `listing_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 19 | `sector_type_code` | `varchar` | `type/Text` | - |

#### Cấu trúc bảng: `krx_mdds_v3_ticks` (ID: 81368)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `market_id` | `int4` | `type/Integer` | - |
| 2 | `board_id` | `int4` | `type/Integer` | - |
| 3 | `isin` | `text` | `type/Text` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `match_price` | `float8` | `type/Float` | - |
| 6 | `match_qtty` | `float8` | `type/Float` | - |
| 7 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 8 | `trading_session_id` | `int4` | `type/Integer` | - |
| 9 | `total_volume_traded` | `int8` | `type/BigInteger` | - |
| 10 | `gross_trade_amount` | `float8` | `type/Float` | - |
| 11 | `highest_price` | `float8` | `type/Float` | - |
| 12 | `lowest_price` | `float8` | `type/Float` | - |
| 13 | `open_price` | `float8` | `type/Float` | - |
| 14 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `krx_mdds_v3_ticks_extra` (ID: 84710)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `id` | `int8` | `type/BigInteger` | PK |
| 2 | `market_id` | `int4` | `type/Integer` | - |
| 3 | `board_id` | `int4` | `type/Integer` | - |
| 4 | `isin` | `text` | `type/Text` | - |
| 5 | `symbol` | `text` | `type/Text` | - |
| 6 | `match_price` | `float8` | `type/Float` | - |
| 7 | `match_qtty` | `float8` | `type/Float` | - |
| 8 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 9 | `trading_session_id` | `int4` | `type/Integer` | - |
| 10 | `side` | `int4` | `type/Integer` | - |
| 11 | `avg_price` | `float8` | `type/Float` | - |
| 12 | `total_volume_traded` | `int8` | `type/BigInteger` | - |
| 13 | `gross_trade_amount` | `float8` | `type/Float` | - |
| 14 | `highest_price` | `float8` | `type/Float` | - |
| 15 | `lowest_price` | `float8` | `type/Float` | - |
| 16 | `open_price` | `float8` | `type/Float` | - |
| 17 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `krx_mdds_v3_top_prices` (ID: 74604)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `id` | `int8` | `type/BigInteger` | PK |
| 2 | `market_id` | `int4` | `type/Integer` | - |
| 3 | `board_id` | `int4` | `type/Integer` | - |
| 4 | `isin` | `text` | `type/Text` | - |
| 5 | `symbol` | `text` | `type/Text` | - |
| 6 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 7 | `bid` | `jsonb` | `type/JSON` | - |
| 8 | `offer` | `jsonb` | `type/JSON` | - |
| 9 | `total_offer_qtty` | `float8` | `type/Float` | - |
| 10 | `total_bid_qtty` | `float8` | `type/Float` | - |
| 11 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `expected_price_v3` (ID: 82165)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `id` | `int8` | `type/BigInteger` | PK |
| 2 | `market_id` | `int4` | `type/Integer` | - |
| 3 | `board_id` | `int4` | `type/Integer` | - |
| 4 | `isin` | `text` | `type/Text` | - |
| 5 | `symbol` | `text` | `type/Text` | - |
| 6 | `close_price` | `float8` | `type/Float` | - |
| 7 | `expected_trade_price` | `float8` | `type/Float` | - |
| 8 | `expected_trade_quantity` | `int8` | `type/BigInteger` | - |
| 9 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 10 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `krx_mdds_v3_trading_foreign_investors` (ID: 89055)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `market_id` | `int4` | `type/Integer` | - |
| 3 | `board_id` | `int4` | `type/Integer` | - |
| 4 | `trading_session_id` | `text` | `type/Text` | - |
| 5 | `symbol` | `text` | `type/Text` | - |
| 6 | `transact_time` | `text` | `type/Text` | - |
| 7 | `foreign_investor_type_code` | `text` | `type/Text` | - |
| 8 | `sell_volume` | `int8` | `type/BigInteger` | - |
| 9 | `sell_traded_amount` | `int8` | `type/BigInteger` | - |
| 10 | `buy_volume` | `int8` | `type/BigInteger` | - |
| 11 | `buy_traded_amount` | `int8` | `type/BigInteger` | - |
| 12 | `total_sell_volume` | `int8` | `type/BigInteger` | - |
| 13 | `total_sell_traded_amount` | `int8` | `type/BigInteger` | - |
| 14 | `total_buy_volume` | `int8` | `type/BigInteger` | - |
| 15 | `total_buy_traded_amount` | `int8` | `type/BigInteger` | - |
| 16 | `foreigner_order_limit_quantity` | `int8` | `type/BigInteger` | - |
| 17 | `foreigner_buy_possible_quantity` | `int8` | `type/BigInteger` | - |

#### Cấu trúc bảng: `krx_mdds_v3_market_indices` (ID: 89300)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `market_id` | `int4` | `type/Integer` | - |
| 2 | `trading_session_id` | `int4` | `type/Integer` | - |
| 3 | `market_index_class` | `int4` | `type/Integer` | - |
| 4 | `index_type_code` | `text` | `type/Text` | - |
| 5 | `currency_code` | `text` | `type/Text` | - |
| 6 | `transact_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 7 | `value_indexes` | `float8` | `type/Float` | - |
| 8 | `total_volume_traded` | `int8` | `type/BigInteger` | - |
| 9 | `gross_trade_amount` | `float8` | `type/Float` | - |
| 10 | `contauct_acc_trd_vol` | `int8` | `type/BigInteger` | - |
| 11 | `contauct_acc_trd_val` | `float8` | `type/Float` | - |
| 12 | `blk_trd_acc_trd_vol` | `int8` | `type/BigInteger` | - |
| 13 | `blk_trd_acc_trd_val` | `float8` | `type/Float` | - |
| 14 | `fluctuation_upper_limit_issue_count` | `int8` | `type/BigInteger` | - |
| 15 | `fluctuation_up_issue_count` | `int8` | `type/BigInteger` | - |
| 16 | `fluctuation_steadiness_issue_count` | `int8` | `type/BigInteger` | - |
| 17 | `fluctuation_down_issue_count` | `int8` | `type/BigInteger` | - |
| 18 | `fluctuation_lower_limit_issue_count` | `int8` | `type/BigInteger` | - |
| 19 | `fluctuation_up_issue_volume` | `int8` | `type/BigInteger` | - |
| 20 | `fluctuation_steadiness_issue_volume` | `int8` | `type/BigInteger` | - |
| 21 | `fluctuation_down_issue_volume` | `int8` | `type/BigInteger` | - |
| 22 | `highest_value_indexes` | `float8` | `type/Float` | - |
| 23 | `lowest_value_indexes` | `float8` | `type/Float` | - |
| 24 | `changed_value` | `float8` | `type/Float` | - |
| 25 | `changed_ratio` | `float8` | `type/Float` | - |
| 26 | `prior_value_indexes` | `float8` | `type/Float` | - |
| 27 | `index_name` | `text` | `type/Text` | - |

---

### 4.2. Bảng Snapshots & Thống Kê Giám Sát Mới Bổ Sung (New Tables)

#### Cấu trúc bảng: `krx_mdds_v2_ticks_snapshots` (ID: 97095)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `market_id` | `int4` | `type/Integer` | - |
| 2 | `board_id` | `int4` | `type/Integer` | - |
| 3 | `isin` | `text` | `type/Text` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `match_price` | `float8` | `type/Float` | - |
| 6 | `match_qtty` | `float8` | `type/Float` | - |
| 7 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 8 | `board_id_original` | `int4` | `type/Integer` | - |
| 9 | `trading_session_id` | `int4` | `type/Integer` | - |
| 10 | `total_volume_traded` | `int8` | `type/BigInteger` | - |
| 11 | `gross_trade_amount` | `float8` | `type/Float` | - |
| 12 | `side` | `int4` | `type/Integer` | - |
| 13 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `krx_mdds_v2_ohlc_snapshot` (ID: 95966)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `timestamp` | `int8` | `type/BigInteger` | - |
| 3 | `open` | `float8` | `type/Float` | - |
| 4 | `high` | `float8` | `type/Float` | - |
| 5 | `low` | `float8` | `type/Float` | - |
| 6 | `close` | `float8` | `type/Float` | - |
| 7 | `volume` | `int8` | `type/BigInteger` | - |
| 8 | `symbol` | `text` | `type/Text` | - |
| 9 | `resolution` | `text` | `type/Text` | - |
| 10 | `last_updated` | `int8` | `type/BigInteger` | - |

#### Cấu trúc bảng: `prices_growth_observation` (ID: 95547)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `snapshot_at` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `total_rows` | `int8` | `type/BigInteger` | - |
| 3 | `chunk_count` | `int4` | `type/Integer` | - |
| 4 | `bytes_total` | `int8` | `type/BigInteger` | - |
| 5 | `volume_pct` | `int4` | `type/Integer` | - |

#### Cấu trúc bảng: `prices_read_observation` (ID: 94769)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `snapshot_at` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `queryid` | `int8` | `type/BigInteger` | - |
| 3 | `calls` | `int8` | `type/BigInteger` | - |
| 4 | `total_exec_time` | `float8` | `type/Float` | - |
| 5 | `mean_exec_time` | `float8` | `type/Float` | - |
| 6 | `rows_returned` | `int8` | `type/BigInteger` | - |
| 7 | `query_text` | `text` | `type/Text` | - |

---

### 4.3. Client Models V2 (DNSE Web/App/Price Board) — dùng khi không có bảng V3 tương ứng

#### Cấu trúc bảng: `krx_mdds_v2_ticks` (ID: 87224)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `market_id` | `int4` | `type/Integer` | - |
| 2 | `board_id` | `int4` | `type/Integer` | - |
| 3 | `isin` | `text` | `type/Text` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `match_price` | `float8` | `type/Float` | - |
| 6 | `match_qtty` | `float8` | `type/Float` | - |
| 7 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 8 | `board_id_original` | `int4` | `type/Integer` | - |
| 9 | `trading_session_id` | `int4` | `type/Integer` | - |
| 10 | `total_volume_traded` | `int8` | `type/BigInteger` | - |
| 11 | `gross_trade_amount` | `float8` | `type/Float` | - |
| 12 | `side` | `int4` | `type/Integer` | - |
| 13 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `krx_mdds_v2_top_prices` (ID: 81836)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `market_id` | `int4` | `type/Integer` | - |
| 2 | `board_id` | `int4` | `type/Integer` | - |
| 3 | `isin` | `text` | `type/Text` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 6 | `bid` | `jsonb` | `type/JSON` | - |
| 7 | `offer` | `jsonb` | `type/JSON` | - |
| 8 | `total_offer_qtty` | `float8` | `type/Float` | - |
| 9 | `total_bid_qtty` | `float8` | `type/Float` | - |
| 10 | `board_id_original` | `int4` | `type/Integer` | - |
| 11 | `symbol_type` | `text` | `type/Text` | - |
| 12 | `created_date` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |

#### Cấu trúc bảng: `security_definitions` (ID: 82602)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `market_id` | `text` | `type/Text` | - |
| 3 | `board_id` | `text` | `type/Text` | - |
| 4 | `tot_num_reports` | `int8` | `type/BigInteger` | - |
| 5 | `security_exchange` | `text` | `type/Text` | - |
| 6 | `symbol` | `text` | `type/Text` | - |
| 7 | `ticker_code` | `text` | `type/Text` | - |
| 8 | `symbol_short_code` | `text` | `type/Text` | - |
| 9 | `symbol_name` | `text` | `type/Text` | - |
| 10 | `symbol_english_name` | `text` | `type/Text` | - |
| 11 | `product_id` | `text` | `type/Text` | - |
| 12 | `product_grp_id` | `text` | `type/Text` | - |
| 13 | `security_group_id` | `text` | `type/Text` | - |
| 14 | `put_or_call` | `text` | `type/Text` | - |
| 15 | `exercise_style` | `text` | `type/Text` | - |
| 16 | `maturity_month_year` | `text` | `type/Text` | - |
| 17 | `maturity_date` | `text` | `type/Text` | - |
| 18 | `issuer_id` | `text` | `type/Text` | - |
| 19 | `issue_date` | `text` | `type/Text` | - |
| 20 | `contract_multiplier` | `float8` | `type/Float` | - |
| 21 | `coupon_rate` | `float8` | `type/Float` | - |
| 22 | `currency` | `text` | `type/Text` | - |
| 23 | `listed_shares` | `int8` | `type/BigInteger` | - |
| 24 | `high_limit_price` | `float8` | `type/Float` | - |
| 25 | `low_limit_price` | `float8` | `type/Float` | - |
| 26 | `strike_price` | `float8` | `type/Float` | - |
| 27 | `security_status` | `text` | `type/Text` | - |
| 28 | `contract_size` | `float8` | `type/Float` | - |
| 29 | `settle_method` | `text` | `type/Text` | - |
| 30 | `yield` | `float8` | `type/Float` | - |
| 31 | `reference_price` | `float8` | `type/Float` | - |
| 32 | `evaluation_price` | `float8` | `type/Float` | - |
| 33 | `highest_order_price` | `float8` | `type/Float` | - |
| 34 | `lowest_order_price` | `float8` | `type/Float` | - |
| 35 | `prev_close_px` | `float8` | `type/Float` | - |
| 36 | `symbol_close_info_px_type` | `text` | `type/Text` | - |
| 37 | `first_trading_date` | `text` | `type/Text` | - |
| 38 | `final_trade_date` | `text` | `type/Text` | - |
| 39 | `final_settle_date` | `text` | `type/Text` | - |
| 40 | `listing_date` | `text` | `type/Text` | - |
| 41 | `random_end_triggering_condition_code` | `text` | `type/Text` | - |
| 42 | `ex_class_type` | `text` | `type/Text` | - |
| 43 | `vwap` | `float8` | `type/Float` | - |
| 44 | `symbol_admin_status_code` | `text` | `type/Text` | - |
| 45 | `symbol_trading_method_status_code` | `text` | `type/Text` | - |
| 46 | `symbol_trading_santion_status_code` | `text` | `type/Text` | - |
| 47 | `sector_type_code` | `text` | `type/Text` | - |
| 48 | `redumption_date` | `text` | `type/Text` | - |

#### Cấu trúc bảng: `volatility_interruptions` (ID: 77808)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `market_id` | `text` | `type/Text` | - |
| 3 | `board_id` | `text` | `type/Text` | - |
| 4 | `symbol` | `text` | `type/Text` | - |
| 5 | `vi_type_code` | `text` | `type/Text` | - |
| 6 | `vi_kind_code` | `text` | `type/Text` | - |
| 7 | `static_vi_base_price` | `float8` | `type/Float` | - |
| 8 | `dynamic_vi_base_price` | `float8` | `type/Float` | - |
| 9 | `vi_price` | `float8` | `type/Float` | - |
| 10 | `static_vi_disparity_ratio` | `float8` | `type/Float` | - |
| 11 | `dynamic_vi_disparity_ratio` | `float8` | `type/Float` | - |

#### Cấu trúc bảng: `trading_result_of_foreign_investors` (ID: 79558)

| STT | Tên Cột (Column) | Kiểu Dữ Liệu | Base Type | Khóa (PK/FK) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `sending_time` | `timestamptz` | `type/DateTimeWithLocalTZ` | - |
| 2 | `market_id` | `text` | `type/Text` | - |
| 3 | `board_id` | `text` | `type/Text` | - |
| 4 | `trading_session_id` | `text` | `type/Text` | - |
| 5 | `symbol` | `text` | `type/Text` | - |
| 6 | `transact_time` | `text` | `type/Text` | - |
| 7 | `foreign_investor_type_code` | `text` | `type/Text` | - |
| 8 | `sell_volume` | `int8` | `type/BigInteger` | - |
| 9 | `sell_traded_amount` | `float8` | `type/Float` | - |
| 10 | `buy_volume` | `int8` | `type/BigInteger` | - |
| 11 | `buy_traded_amount` | `float8` | `type/Float` | - |
| 12 | `total_sell_volume` | `int8` | `type/BigInteger` | - |
| 13 | `total_sell_traded_amount` | `float8` | `type/Float` | - |
| 14 | `total_buy_volume` | `int8` | `type/BigInteger` | - |
| 15 | `total_buy_traded_amount` | `float8` | `type/Float` | - |

