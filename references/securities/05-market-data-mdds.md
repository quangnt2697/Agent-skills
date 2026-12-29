# Cấp Độ 5: Dữ Liệu Thị Trường Real-time (MDDS / KRX Protocols)

> **Thuộc:** [Cẩm Nang Nghiệp Vụ Chứng Khoán](../securities-domain-rules.md)

## 5. CẤP ĐỘ 5 (NÂNG CAO): Dữ Liệu Thị Trường Real-time (MDDS / KRX Protocols)

### 5.1. Các Bản Tin MDDS Từ Sở (Message Specifications)

Hệ thống nhận luồng dữ liệu Market Data Dissemination System (MDDS) từ SGDCK qua giao thức FIX/FAST hoặc Binary:

| MsgType | Tên Bản Tin | Thời Điểm | Mục Đích Nghiệp Vụ | Bảng DB raw |
|:---:|:---|:---:|:---|:---|
| **`d`** | Security Definition (`IFMDFIX0001`) | Đầu ngày (Batch) | Thông tin mã CK, giá tham chiếu, giá trần, giá sàn, cờ điều kiện Random End (`Tag 30614`); bảng snapshot lưu bản mới nhất theo symbol | `security_definitions`, `security_definition_snapshot` |
| **`f`** | Security Status (`IFMDFIX0002`) | Realtime | Cập nhật cờ phiên (BoardEvent), trạng thái Halt/Unhalt từng mã hoặc toàn sàn | `security_statuses` |
| **`M7`** | Security Information Notification | Sáng (trước 09:00) | Điều chỉnh giá tham chiếu / trần / sàn / listed shares — dùng cập nhật bảng giá | `security_information_notifications` |
| **`M8`** | Symbol Closing Information | Cuối ngày (EOD) | Giá đóng cửa chính thức của từng mã CK | `symbol_closing_informations` |
| **`MD`** | Volatility Interruption | Realtime | Bắt đầu / giải tỏa Volatility Interruption (VI) | `volatility_interruptions` |
| **`MH`** | Market Maker Information | Realtime | Thông tin market maker theo symbol | `market_maker_informations` |
| **`MI`** | Symbol Event | Realtime | Sự kiện của symbol (trading halt, liquidation...) | `symbol_events` |
| **`MJ`** | Drv Product Event | Realtime | Sự kiện sản phẩm phái sinh | `drv_product_events` |
| **`ML`** | Index Constituents Information | Realtime | Thành phần rổ chỉ số (index basket) | `index_constituents_informations` |
| **`X`** | Price | Realtime | Dữ liệu khớp lệnh (Trades) và sổ lệnh độ sâu (Top bids/asks) — raw price message | `prices` |
| **`W`** | Price Recovery (incl. Bond, Block Trade) | Realtime | Phát lại trạng thái giá sau khi mất bản tin | `price_recoveries` |
| **`M1`** | Index | Realtime (1s) | Giá trị chỉ số, độ rộng thị trường, thanh khoản (VNINDEX, VN30, HNX...) | `indices` |
| **`M2`** | Investor per Industry (incl. Bond, Derivatives) | Realtime | Giao dịch theo loại nhà đầu tư và ngành (money flow) — **không phải Foreign Trading** | `investor_per_industries` |
| **`M3`** | Investor per Symbol | Realtime | Giao dịch theo loại nhà đầu tư và từng symbol | `investor_per_symbols` |
| **`M4`** | Top N Members per Symbol | Realtime | Top N thành viên mua/bán theo symbol | `top_n_members_per_symbols` |
| **`MA`** | Open Interest | Realtime/EOD | Open interest và giá thanh toán phái sinh | `open_interests` |
| **`ME`** | Deem Trade Price | Realtime (ATO/ATC) | Giá và khối lượng dự khớp trong phiên định kỳ | `deem_trade_prices` |
| **`MF`** | Foreigner Order Limit | Realtime | Hạn mức sở hữu nước ngoài và room còn lại (Total/Current Room) | `foreigner_order_limits`, `foreigner_order_limit_snapshot` |
| **`MW`** | Random End (`IFMDFIX0023`) | Realtime (Cuối ATO/ATC) | Kích hoạt / giải tỏa khớp lệnh ngẫu nhiên (Tags `30615` đến `30623`) | `random_ends` |
| **`MX`** | Price Limit Expansion | Realtime | Thông báo mở rộng biên độ giá (PLE) | `price_limit_expansions` |
| **`MM`** | ETF iNav | Realtime | Giá trị iNAV của ETF (so với giá thị trường) | `et_fi_navs` |
| **`MN`** | ETF iIndex | Realtime | Giá trị chỉ số tham chiếu của ETF | `et_fi_indices` |
| **`MO`** | ETF TrackingError | Realtime | Tracking error của ETF | `etf_tracking_errors` |
| **`MP`** | Top N Symbols with Trading Quantity | Realtime | Xếp hạng symbol theo khối lượng giao dịch | `top_n_symbols_with_trading_quantities` |
| **`MQ`** | Top N Symbols with Current Price | Realtime | Xếp hạng symbol theo giá hiện tại | `top_n_symbols_with_current_prices` |
| **`MR`** | Top N Symbols with High Ratio of Price | Realtime | Symbol có tỷ lệ tăng giá cao nhất | `top_n_symbols_with_high_ratio_of_prices` |
| **`MS`** | Top N Symbols with Low Ratio of Price | Realtime | Symbol có tỷ lệ giảm giá cao nhất | `top_n_symbols_with_low_ratio_of_prices` |
| **`MT`** | Trading Result of Foreign Investors | Realtime | Kết quả mua/bán của nhà đầu tư nước ngoài | `trading_result_of_foreign_investors`, `trading_result_of_foreign_investor_snapshot` |
| **`MU`** | Disclosure | Realtime/Batch | Thông tin công bố của sở | `disclosures` |
| **`MV`** | Time Stamp (Polling) | Realtime | Tín hiệu thời gian polling để kiểm tra kết nối/độ trễ | `timestamps` |

> **Chi tiết schema từng bảng/cột:** [references/timescale/02-exchange-raw-mdds-fix.md](../timescale/02-exchange-raw-mdds-fix.md). **Lưu ý sửa sai:** bản cũ ghi `M2 = Foreign Trading` — thực tế `M2` = Investor per Industry; foreign trading = `MT`; room ngoại = `MF`.

### 5.2. Các Kênh WebSocket Datafeed Phân Phối Ra Khách Hàng

Hệ thống BE chuẩn hóa dữ liệu MDDS thành các topic WebSocket JSON/Protobuf cung cấp cho Web/App/OpenAPI:

```
  Kênh Socket                   Nội Dung Dữ Liệu
  ───────────────────────────── ─────────────────────────────────────────────────────────────
  market_data:tick              Thông tin khớp lệnh gần nhất (Price, Vol, Side: Mua/Bán chủ động, Timestamp)
  market_data:topprice          3 hoặc 10 mức giá Mua/Bán tốt nhất kèm khối lượng (Sổ lệnh độ sâu)
  market_data:board_event       Sự kiện cờ phiên realtime cấp sàn (ATO, Liên tục, ATC, Nghỉ trưa, Halt)
  quotes:symbol-trading-session Trạng thái phiên giao dịch realtime theo từng mã (tradingSessionId, enableRE)
  market_data:expected_price    Giá và khối lượng dự khớp trong phiên định kỳ ATO/ATC (Deem_Trade_Price)
  market_data:ohlc_realtime     Nến kỹ thuật cập nhật realtime (1m, 5m, 1h, 1D)
  market_data:ohlc_closed       Event xác nhận ĐÓNG nến theo từng resolution (đặc biệt quan trọng cuối ngày)
  market_data:foreigner         Dữ liệu giao dịch khối ngoại: Room còn lại, KL mua/bán trong ngày
  market_data:market_index      Điểm chỉ số VNINDEX, VN30, độ rộng thị trường (Số mã Tăng/Giảm/Trần/Sàn)
```

### 5.3. Tiêu Chuẩn Tuần Tự Thời Gian & Đo Lường Độ Trễ (Latency Tracking)

1. **Quy tắc Time-series Strict Ordering:**
   * Gói tin khớp lệnh hoặc nến phát sinh sau **BẮT BUỘC** phải có timestamp Sở ($T_{\text{exchange}}$) lớn hơn hoặc bằng gói tin trước đó.
   * Client tuyệt đối không được nhận gói tin đảo lộn thời gian (tránh trường hợp nến mới bị đè bởi nến cũ).
2. **Tracking Latency Toàn Trình:**
   $$\text{Total Latency} = T_{\text{client\_receive}} - T_{\text{exchange}}$$
   Bao gồm 3 chặng đo lường:
   * Chặng 1: $T_{\text{gateway\_receive}} - T_{\text{exchange}}$ (Độ trễ từ SGDCK về hạ tầng công ty chứng khoán).
   * Chặng 2: $T_{\text{socket\_broadcast}} - T_{\text{gateway\_receive}}$ (Thời gian xử lý nội bộ BE/Matching Engine/Broker).
   * Chặng 3: $T_{\text{client\_receive}} - T_{\text{socket\_broadcast}}$ (Độ trễ đường truyền mạng internet đến Web/App).

### 5.4. Lớp Lưu Trữ TimescaleDB: Exchange Raw → Client Models (V2/V3)

Dữ liệu MDDS được lưu theo 3 lớp (tổng cộng 73 bảng trong phạm vi schema mới):

| Lớp | Số bảng | Nguồn | Chi tiết |
| :--- | :---: | :--- | :--- |
| Exchange raw — MDDS FIX realtime | 33 | 30 MsgType (§5.1) | [02-exchange-raw-mdds-fix.md](../timescale/02-exchange-raw-mdds-fix.md) |
| Exchange raw — SFTP EOD (spec v1.6) | 11 | 10 file (§5.5) | [03-exchange-raw-sftp-eod.md](../timescale/03-exchange-raw-sftp-eod.md) |
| Client models | 29 | 14 V2 (DNSE web/app/price board) + 15 V3 (OpenAPI) | [01-client-models-v2-v3.md](../timescale/01-client-models-v2-v3.md) |

**Luật cần nhớ khi truy vấn/kiểm thử:**
- **Ưu tiên V3** cho truy vấn chuẩn/OpenAPI; V2 là client model cho DNSE Web/App/Price Board (không phải bảng "legacy").
- **`krx_mdds_v2_stock_infos` tách `G3` riêng** (`G1 = G1 + G7`), còn Ticks / TopPrice / BoardEvent / SymbolBoardEvent **gộp `G1 = G1 + G7 + G3`**. `G4` lô lẻ; `T1 = T1+T2+T3`; `T4 = T4+T6`.
- `symbol` raw là ISIN (thường), `ticker_code` là mã ngắn; client model `symbol` = ticker, `isin` = ISIN → JOIN chéo phải qua `isin`/`ticker_code` (hoặc `isin_map`), không JOIN trực tiếp `v3.symbol = raw.symbol`.
- Enum client model lưu INT (Protobuf): `trading_session_id` 10→2 (ATO), 30→6 (ATC), 40→7 (Continuous), 80→12 (PCA), 90→13 (Halt), 99→14 (Board Closing); ngoại lệ `krx_mdds_v3_trading_foreign_investors.trading_session_id` là `text`.
- `side` (aggressor): BUY nếu `match_price ≥ latest best ask`, SELL nếu `match_price ≤ latest best bid`, còn lại unknown. `avg_price` = `GrossTradeAmt / TotalVolumeTraded` (phái sinh chia thêm `contract_multiplier`).
- `foreigner_buy_possible_quantity` = Total Room; `foreigner_order_limit_quantity` = Current Room.
- OHLC `resolution` giá trị thực trên UAT: `MIN1, MIN3, MIN5, MIN15, MIN30, HOUR1, DAY, WEEK`.
- Snapshot tables = "latest record per key"; 14 bảng snapshot trong docx + `krx_mdds_v2_top_price_snapshots`, `krx_mdds_v2_symbol_trading_session_snapshots`.
- Tên cột typo thật trên DB phải giữ nguyên: `symbol_trading_santion_status_code` (raw), `redumption_date` (raw/v2 stock infos), `et_fi_navs`, `et_fi_indices`, `contauct_acc_trd_vol/val`, `blk_trd_acc_trd_vol/val`.

> Hub schema đầy đủ + 118 bảng: [references/timescale-schema.md](../timescale-schema.md).

### 5.5. File SFTP Cuối Ngày (EOD, spec v1.6)

10 file fixed-length tải sau giờ đóng cửa: `TRDGES0II10` (Instrument [D]), `TRDGES0II20` (Instrument [S/B/R]), `TRDGES0DII0` (Delisted Instrument), `TRDGES0BSC0` (Trading Schedule), `TRDGES0HOL0` (Holiday), `TRDGES0MMC0` (Market Making Contract), `TRDGES0EIC0` (ETF Index Composition), `TRDGES0BCF0` (Coupon Payment Date), `TRDGES0EUC0` (ELW Underlying Assets), `TTSREP10009` (Change of Contract — REPO).
Ngoài ra `security_definition_internal` được dựng từ `TRDGES0II10` + `TRDGES0II20` đầu ngày cho dịch vụ nội bộ DNSE.
Chi tiết cột từng bảng: [03-exchange-raw-sftp-eod.md](../timescale/03-exchange-raw-sftp-eod.md).

---

