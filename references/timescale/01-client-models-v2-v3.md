# Client Models — V2 (DNSE Web/App/Price Board) & V3 (OpenAPI)

> **Hub:** [timescale-schema.md](../timescale-schema.md) · **Modules:** [02-exchange-raw-mdds-fix.md](02-exchange-raw-mdds-fix.md) · [03-exchange-raw-sftp-eod.md](03-exchange-raw-sftp-eod.md)

Nguồn: `market_data_schema_raw_and_models_EN.docx` (mục 4 — *Client models (aggregated from raw messages)*; mục 1 overview). V2 phục vụ DNSE web/app/price board; V3 phục vụ khách hàng OpenAPI. Mô tả `[truncated in source]` là phần bị cắt trong docx nguồn.

## Danh mục bảng client model (29 bảng: 14 V2 · 15 V3)
| Bảng | Model | Audience | Mục đích | Nguồn raw |
| :--- | :--- | :--- | :--- | :--- |
| `krx_mdds_v2_stock_infos` | Stock Info | V2 | One record per symbol combining reference data and live price, volume and foreign trading, for price boards and symbol screens | Security Definition, Security Information Notification, Open Interest, Deem Trade Price, Symbol Closing Information, Price, Trading Result of Foreign Investors, Foreigner Order Limit |
| `krx_mdds_v2_stock_info_snapshots` | Stock Info | V2 | One record per symbol combining reference data and live price, volume and foreign trading, for price boards and symbol screens. Latest record per key | Security Definition, Security Information Notification, Open Interest, Deem Trade Price, Symbol Closing Information, Price, Trading Result of Foreign Investors, Foreigner Order Limit |
| `security_definition_v3` | Security Definition (client model) | V3 | Static symbol data for the day: price limits, reference price, status, open interest | Security Definition, Security Information Notification, Open Interest |
| `security_definition_snapshot_v3` | Security Definition (client model) | V3 | Static symbol data for the day: price limits, reference price, status, open interest. Latest record per key | Security Definition, Security Information Notification, Open Interest |
| `krx_mdds_v2_top_prices` | Quote (Top Price) | V2 | Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message | Price |
| `krx_mdds_v3_top_prices` | Quote (Top Price) | V3 | Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message | Price |
| `krx_mdds_v3_top_price_snapshots` | Quote (Top Price) | V3 | Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message. Latest record per key | Price |
| `krx_mdds_v2_ticks` | Trade (Tick) | V2 | Matched trades with cumulative volume and value, for screens needing the latest match quickly | Price |
| `krx_mdds_v2_ticks_snapshots` | Trade (Tick) | V2 | Matched trades with cumulative volume and value, for screens needing the latest match quickly. Latest record per key | Price |
| `krx_mdds_v3_ticks` | Trade (Tick) | V3 | Matched trades with cumulative volume and value, for screens needing the latest match quickly | Price |
| `krx_mdds_v3_ticks_extra` | Trade Extra | V3 | Trades with aggressor side and average price, for the matched order history screen | Price, plus system calculation |
| `krx_mdds_v3_ticks_extra_snapshots` | Trade Extra | V3 | Trades with aggressor side and average price, for the matched order history screen. Latest record per key | Price, plus system calculation |
| `expected_price_v3` | Expected Price | V3 | Expected price and volume during ATO and ATC, and the closing price | Deem Trade Price, Symbol Closing Information |
| `expected_price_v3_snapshots` | Expected Price | V3 | Expected price and volume during ATO and ATC, and the closing price. Latest record per key | Deem Trade Price, Symbol Closing Information |
| `krx_mdds_v2_stock_ohlc` | OHLC | V2 | Candle data for charts by interval, for stocks symbols | Aggregated from Price (ticks) |
| `krx_mdds_v2_derivative_stock_ohlc` | OHLC | V2 | Candle data for charts by interval, for derivatives symbols | Aggregated from Price (ticks) |
| `krx_mdds_v2_index_ohlc` | OHLC | V2 | Candle data for charts by interval, for indices | Aggregated from Price (ticks) |
| `krx_mdds_v2_ohlc_snapshot` | OHLC | V2 | Candle data for charts by interval, for stocks, derivatives and indices. Latest record per key | Aggregated from Price (ticks) |
| `krx_mdds_v2_market_indices` | Market Index | V2 | Index values, breadth and liquidity | Index |
| `krx_mdds_v2_market_index_snapshots` | Market Index | V2 | Index values, breadth and liquidity. Latest record per key | Index |
| `krx_mdds_v3_market_indices` | Market Index | V3 | Index values, breadth and liquidity | Index |
| `krx_mdds_v3_market_index_snapshots` | Market Index | V3 | Index values, breadth and liquidity. Latest record per key | Index |
| `krx_mdds_v2_board_events` | Board Event (Session) | V2 | Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3) | Security Status (without symbol) |
| `krx_mdds_v2_board_event_snapshots` | Board Event (Session) | V2 | Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3). Latest record per key | Security Status (without symbol) |
| `krx_mdds_v3_board_events` | Board Event (Session) | V3 | Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3) | Security Status (without symbol) |
| `krx_mdds_v3_board_event_snapshots` | Board Event (Session) | V3 | Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3). Latest record per key | Security Status (without symbol) |
| `krx_mdds_v2_symbol_board_events` | Symbol Board Event | V2 | Session events per symbol | Security Status (with symbol) |
| `krx_mdds_v3_symbol_board_events` | Symbol Board Event | V3 | Session events per symbol | Security Status (with symbol) |
| `krx_mdds_v3_trading_foreign_investors` | Foreign Investor | V3 | Foreign buying, selling and room per symbol | Trading Result of Foreign Investors, Foreigner Order Limit |

## Ngữ nghĩa & luật nghiệp vụ dùng chung

### Snapshot tables ("Latest record per key")
Docx liệt kê **14 bảng snapshot** trên toàn tài liệu (3 raw + 11 client model; tra cứu trạng thái mới nhất theo khóa, dùng thay vì time-series khi cần current state):
- `security_definition_snapshot`, `foreigner_order_limit_snapshot`, `trading_result_of_foreign_investor_snapshot`, `krx_mdds_v2_stock_info_snapshots`, `security_definition_snapshot_v3`, `krx_mdds_v3_top_price_snapshots`, `krx_mdds_v2_ticks_snapshots`, `krx_mdds_v3_ticks_extra_snapshots`, `expected_price_v3_snapshots`, `krx_mdds_v2_ohlc_snapshot`, `krx_mdds_v2_market_index_snapshots`, `krx_mdds_v3_market_index_snapshots`, `krx_mdds_v2_board_event_snapshots`, `krx_mdds_v3_board_event_snapshots`
- Ngoài phạm vi docx nhưng có trong DB (118 bảng): `krx_mdds_v2_top_price_snapshots`, `krx_mdds_v2_symbol_trading_session_snapshots`, `krx_mdds_v2_symbol_trading_sessions`.

### Gộp board theo từng model (quan trọng — luật khác nhau có chủ đích)
| Model | `G1` (lô chẵn) | Ghi chú |
| :--- | :--- | :--- |
| `krx_mdds_v2_stock_infos` (Stock Info) | `G1 = G1 + G7`; **`G3` tách riêng** (post-closing) | `G4` lô lẻ; `T1 = T1 + T2 + T3`; `T4 = T4 + T6` |
| Ticks, TopPrice, BoardEvent, SymbolBoardEvent | `G1 = G1 + G7 + G3` | `G4` lô lẻ; `T1 = T1 + T2 + T3`; `T4 = T4 + T6` |

Nguồn xác nhận: spec nội bộ MDDS KRX (Confluence 2904293396) — SI: *"G1 ~ gộp BoardID (G1, G7)"*, *"Lô chẵn Post closing = G3"*; Ticks: *"Tick vẫn gộp cả board G3 - post closing vào G1 chứ ko tách như SI"*; BoardEvent/TopPrice/SymbolBoardEvent tương tự Ticks.

### Enum INT (client models)
Client models lưu `market_id`, `board_id`, `trading_session_id`, `security_status`, `symbol_*_status_code` dưới dạng **INT** (Protobuf enum), trừ ngoại lệ ghi chú. Mô tả docx ghi theo mã Sở (`10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed`).

| Enum | Giá trị INT (tham chiếu spec MDDS KRX 2904293396) |
| :--- | :--- |
| `market_id` | `BDO=1, BDX=2, DVX=3, HCX=4, RPO=5, STO=6, STX=7, UPX=8` |
| `board_id` | `AL=1, G1=2, G2=3, G3=4, G4=5, G7=6, G8=7, R1=8, T1=9, T2=10, T3=11, T4=12, T6=13` |
| `trading_session_id` | `01=1 (GT Order Load), 10=2 (ATO), 11=3, 20=4, 21=5, 30=6 (ATC), 40=7 (Continuous), 50=8, 51=9, 60=10, 70=11, 80=12 (PCA), 90=13 (Halt), 99=14 (Board Closing)` |
| `security_status` | `1=HALT, 2=NO_HALT` (enum `SISecurityStatus`) |
| `symbol_admin_status_code` | `CR=1, CTR=2, NRM=3, RES=4, WFR=5, WID=6, WOV=7` |
| `symbol_trading_method_status_code` | `NRM=1, NWE=2, NWN=3, SLS=4, SNE=5` |
| `symbol_trading_sanction_status_code` | `NRM=1, SUS=2, DTL=3, TFR=4` |
| `event_id` (board events) | `BOARD_EVENT_ID` enum: `AA1=1, AB1=2, AB2=3, AC2=4, AD1=5, AD2=6, AE1=7, AE8=8, AF1=9, AF6=10, AF7=11, AF8=12, AQ3=13, AT6=14, AW8=15, AW9=16, AX1=17, BB1=18, BC1=19, BE9=20, BF9=21, CC1=22, CD1=23, CD3=24, DB2=25, DC2=26, EI1=27, EI8=28, EI9=29, GT1=30` (docx mô tả 3 ký tự là mã nguồn Sở) |
| `put_or_call` | `PUT=1, CALL=2` |
| `exercise_style` | `AMERICAN=1, EUROPEAN=2, BERMUDA_STYLE=3, ETC=4` |
| `settle_method` | `CASH=1, ASSET=2, CASH_ASSET=3, NONE=4` |
| `side` | `BUY=1, SELL=2` (`0`/UNSPECIFIED = chưa xác định) |
| `foreign_investor_type_code` | `00` = Domestic, `10` = Foreigner (text, không phải INT) |

### Công thức & trường hệ thống tính
- `side` (aggressor): `BUY` nếu `match_price ≥ latest best ask`; `SELL` nếu `match_price ≤ latest best bid`; còn lại `UNKNOWN/0`. Áp dụng ở `krx_mdds_v2_ticks`, `krx_mdds_v3_ticks_extra[_snapshots]`.
- `avg_price` (chỉ `krx_mdds_v3_ticks_extra[_snapshots]`): `GrossTradeAmt / TotalVolumeTraded`; phái sinh chia thêm `contract_multiplier`.
- `match_value` = `match_price * match_quantity`; `changed_value` = `match_price - reference_price`; `changed_ratio` = `(match_price - reference_price) / reference_price` (do hệ thống tính).
- Foreign room: `foreigner_buy_possible_quantity` = **Total Room** (Tổng room nước ngoài); `foreigner_order_limit_quantity` = **Current Room** (Room còn lại); `Current Room = Total Room − Foreigner Holding Shares`.
- `index_name` / `index_type_code`: `001`=VNINDEX, `002`=HNX, `100`=HNX30, `101`=VN30, `151`=VNXALLSHARE, `301`=UPCOM (UAT có thêm 104=VN100, 504=VNMITECH, 505=VN50GROWTH, 506=VNDIVIDEND, 508=VNPRIVGRO, 608=VNPRIVGROTRI).
- `resolution` (OHLC): giá trị thực trên UAT là `MIN1, MIN3, MIN5, MIN15, MIN30, HOUR1, DAY, WEEK` (docx ghi `1m, 3m...`; docs enum ghi `1, 3...` — dùng giá trị UAT khi query).

### Khác biệt kiểu dữ liệu & cảnh báo
- Raw dùng `text` cho `market_id`/`board_id`/`trading_session_id`; client model dùng `int` (riêng `krx_mdds_v3_trading_foreign_investors.trading_session_id` là `text`; `board_events`/`symbol_board_events` dùng `bigint`/`integer`).
- `krx_mdds_v3_trading_foreign_investors`: các cột `*_traded_amount` kiểu `bigint` (raw MT: `double precision`) → chú ý cast/rounding khi đối chiếu.
- `krx_mdds_v3_ticks` có `highest_price/lowest_price/open_price` (không có `side`/`avg_price`/`board_id_original`); `krx_mdds_v2_ticks` có `side` + `board_id_original`.
- **Đơn vị đo raw vs client (cổ phiếu/ETF, xác minh UAT):** raw `prices` lưu giá VNĐ (21050), KL cổ phiếu (1.512.400), GTGD VNĐ (31.861.235.000); V3 ticks lưu giá nghìn VNĐ (21.05), KL lô 10 CP (151.240), GTGD tỷ VNĐ (31.861235). Quy đổi raw↔V3: giá `÷1000` (RAW→V3), KL `÷10`, GTGD `÷1e9` khi đưa RAW về thang V3.
- `krx_mdds_v3_top_prices` dùng `bid`/`offer` `jsonb` (không có `*_price_1`); `krx_mdds_v2_top_prices` có thêm `board_id_original`, `symbol_type`.
- `krx_mdds_v2_stock_infos`: `reference_price`, `high_limit_price`, `low_limit_price`; `security_definition_v3`: `basic_price`, `ceiling_price`, `floor_price` (và UAT hiện có thêm `sector_type_code` — docx thiếu).
- Cột UAT bổ sung so với docx: `prices.created_date`, `disclosures.body`, `instrument_sbrs.representative_symbol_code`, `security_definition_v3.sector_type_code` (và snapshot v3 tương ứng 19 cột).
- Chính tả gốc DB cần giữ nguyên: `redumption_date` (raw/v2 stock infos), `et_fi_navs`, `et_fi_indices`, `contauct_acc_trd_vol/val`, `blk_trd_acc_trd_vol/val`, `symbol_trading_santion_status_code` (raw).

### Bảng "Same structure" (8 bảng — dùng chung định nghĩa cột)
| Bảng snapshot/alias | Dùng định nghĩa cột của |
| :--- | :--- |
| `krx_mdds_v2_stock_info_snapshots` | `krx_mdds_v2_stock_infos` (62 cột) |
| `security_definition_snapshot_v3` | `security_definition_v3` (19 cột trên UAT, gồm `sector_type_code`) |
| `krx_mdds_v2_ticks_snapshots` | `krx_mdds_v2_ticks` (13 cột) |
| `krx_mdds_v2_derivative_stock_ohlc`, `krx_mdds_v2_index_ohlc`, `krx_mdds_v2_ohlc_snapshot` | `krx_mdds_v2_stock_ohlc` (10 cột) |
| `krx_mdds_v2_board_event_snapshots` | `krx_mdds_v2_board_events` (7 cột) |
| `krx_mdds_v3_board_event_snapshots` | `krx_mdds_v3_board_events` (7 cột) |

## Định nghĩa chi tiết

### 4.1 Stock Info

- **Mô tả:** One record per symbol combining reference data and live price, volume and foreign trading, for price boards and symbol screens.
- **Nguồn raw:** Security Definition, Security Information Notification, Open Interest, Deem Trade Price, Symbol Closing Information, Price, Trading Result of Foreign Investors, Foreigner Order Limit.

#### `krx_mdds_v2_stock_infos`
- **Mục đích:** One record per symbol combining reference data and live price, volume and foreign trading, for price boards and symbol screens
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- Same structure: krx_mdds_v2_stock_info_snapshots.
- **Số cột:** 62

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7; G3 post close; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `trading_time` | `timestamptz` | Data time |
| 6 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 7 | `product_grp_id` | `integer` | Indicates Product Group ID which is defined in the trading system. Product Group is a group of Products that share the trading schedule. STO : Stock Market Product Group BDO : Bond Market Product Group RPO : Repo Market … `[truncated in source]` |
| 8 | `security_group_id` | `integer` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 9 | `reference_price` | `double precision` | Reference price (Security Definition, Security Information Notification) |
| 10 | `high_limit_price` | `double precision` | Ceiling price (Security Definition) |
| 11 | `low_limit_price` | `double precision` | Floor price (Security Definition) |
| 12 | `highest_price` | `double precision` | Highest price of the day (Price) |
| 13 | `lowest_price` | `double precision` | Lowest price of the day (Price) |
| 14 | `open_price` | `double precision` | Opening price (Price) |
| 15 | `close_price` | `double precision` | Closing price (Symbol Closing Information) |
| 16 | `average_price` | `double precision` | Average price, calculated by the system |
| 17 | `buy_foreign_quantity` | `bigint` | Foreign buy volume (Trading Result of Foreign Investors) |
| 18 | `sell_foreign_quantity` | `bigint` | Foreign sell volume (Trading Result of Foreign Investors) |
| 19 | `security_status` | `integer` | Halt status (halt or not halt) |
| 20 | `foreigner_order_limit_quantity` | `bigint` | Current foreign room (Foreigner Order Limit) |
| 21 | `expected_trade_price` | `double precision` | Expected matched price in call auctions (Deem Trade Price) |
| 22 | `expected_trade_quantity` | `bigint` | Expected matched quantity in call auctions (Deem Trade Price) |
| 23 | `open_interest_quantity` | `bigint` | Open interest quantity (Open Interest) |
| 24 | `total_volume_traded` | `bigint` | Cumulative traded volume (Price) |
| 25 | `gross_trade_amount` | `double precision` | Cumulative traded value (Price) |
| 26 | `sell_total_order_quantity` | `bigint` | Total remaining ask quantity (Price) |
| 27 | `buy_total_order_quantity` | `bigint` | Total remaining bid quantity (Price) |
| 28 | `match_price` | `double precision` | Latest matched price (Price) |
| 29 | `match_quantity` | `bigint` | Latest matched quantity (Price) |
| 30 | `match_value` | `double precision` | Latest matched value (Price) |
| 31 | `changed_value` | `double precision` | Price change (calculated by the system) |
| 32 | `changed_ratio` | `double precision` | Price change ratio (calculated by the system) |
| 33 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 34 | `bid_quantity` | `bigint` | Bid quantity |
| 35 | `offer_quantity` | `bigint` | Ask quantity |
| 36 | `last_trading_date` | `timestamptz` | Last trading date |
| 37 | `symbol_type` | `text` | Symbol type |
| 38 | `put_or_call` | `integer` | Rights type code of derivatives P = Put C = Call |
| 39 | `exercise_style` | `integer` | Rights exercise type code of a derivatives A: American-style E: European-style B: Bermuda-style Z: Etc. |
| 40 | `maturity_date` | `timestamptz` | Expiration or maturity date YYYYMMDD |
| 41 | `issuer` | `text` | Issuer ID (Security Definition) |
| 42 | `issue_date` | `timestamptz` | Issued date YYYYMMDD |
| 43 | `contract_multiplier` | `double precision` | Trading multiplier for calculating trading or settlement amount |
| 44 | `strike_price` | `double precision` | Exercise (strike) price of options or Subscription Warrant |
| 45 | `listed_shares` | `bigint` | Number of listed stocks |
| 46 | `settlement_method` | `integer` | Settlement method (Security Definition) |
| 47 | `first_trading_date` | `timestamptz` | First trading date YYYYMMDD |
| 48 | `final_settlement_date` | `timestamptz` | Final settlement date |
| 49 | `listing_date` | `timestamptz` | Listing date of a derivative product or an instrument YYYYMMDD |
| 50 | `coupon_rate` | `double precision` | Rate of return of a bond. Coupon Rate = Annual Interest Payments / Par Value |
| 51 | `yield` | `double precision` | Yield to maturity based on Reference Price |
| 52 | `symbol_admin_status_code` | `integer` | Codes to identify administrative status of a symbol due to breaching exchange regulation about public disclosure, fair trade and so on NRM: Normal WID: Warning (Information Disclosure) WFR: Warning (Financial Report) … `[truncated in source]` |
| 53 | `symbol_trading_method_status_code` | `integer` | Codes to identify trading method type of a specific symbol NRM: Normal SNE: Special Trading for Non-Execution SLS: Special Trading after Long Suspension NWN: New Listing with Normal Price Limit NWE: New Listing with … `[truncated in source]` |
| 54 | `symbol_trading_sanction_status_code` | `integer` | Codes to classify status of trading sanction such as halt (or suspension), trading forbidden for some reasons NRM: Normal DTL: Delisted for Transfer List SUS: Suspension TFR: Trading Forbidden for Restricted |
| 55 | `board_id_original` | `integer` | Board ID before grouping |
| 56 | `sector_type_code` | `integer` | Market segment code to classify instruments by such as credit, trading volume, market capitalization and so on Codes P: Premier S: Standard A: Alternative |
| 57 | `redumption_date` | `timestamptz` | Redumption date YYYYMMDD |
| 58 | `buy_foreign_value` | `double precision` | Foreign buy value (Trading Result of Foreign Investors) |
| 59 | `sell_foreign_value` | `double precision` | Foreign sell value (Trading Result of Foreign Investors) |
| 60 | `foreigner_buy_possible_quantity` | `bigint` | Total Room — tổng room nước ngoài (Foreigner Order Limit; UAT: Foreign Room) |
| 61 | `symbol_name` | `text` | Symbol name (Security Definition) |
| 62 | `created_date` | `timestamptz` | Record creation time |

### 4.2 Security Definition (client model)

- **Mô tả:** Static symbol data for the day: price limits, reference price, status, open interest.
- **Nguồn raw:** Security Definition, Security Information Notification, Open Interest.

#### `security_definition_v3`
- **Mục đích:** Static symbol data for the day: price limits, reference price, status, open interest
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- Same structure: security_definition_snapshot_v3.
- **Số cột:** 19

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 2 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 3 | `board_id` | `integer` | Board ID (G1 round lot, G4 odd lot, G3 post close, G7 buy-in, T1-T6 negotiated) |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `isin` | `text` | ISIN code |
| 6 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 7 | `product_grp_id` | `integer` | Indicates Product Group ID which is defined in the trading system. Product Group is a group of Products that share the trading schedule. STO : Stock Market Product Group BDO : Bond Market Product Group RPO : Repo Market … `[truncated in source]` |
| 8 | `security_group_id` | `integer` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 9 | `basic_price` | `double precision` | Reference price |
| 10 | `ceiling_price` | `double precision` | Ceiling price |
| 11 | `floor_price` | `double precision` | Floor price |
| 12 | `open_interest_quantity` | `bigint` | Open interest quantity (Open Interest) |
| 13 | `security_status` | `integer` | Halt status (halt or not halt) |
| 14 | `symbol_admin_status_code` | `integer` | Codes to identify administrative status of a symbol due to breaching exchange regulation about public disclosure, fair trade and so on NRM: Normal WID: Warning (Information Disclosure) WFR: Warning (Financial Report) … `[truncated in source]` |
| 15 | `symbol_trading_method_status_code` | `integer` | Codes to identify trading method type of a specific symbol NRM: Normal SNE: Special Trading for Non-Execution SLS: Special Trading after Long Suspension NWN: New Listing with Normal Price Limit NWE: New Listing with … `[truncated in source]` |
| 16 | `symbol_trading_sanction_status_code` | `integer` | Codes to classify status of trading sanction such as halt (or suspension), trading forbidden for some reasons NRM: Normal DTL: Delisted for Transfer List SUS: Suspension TFR: Trading Forbidden for Restricted |
| 17 | `final_trade_date` | `timestamptz` | Last trading date YYYYMMDD |
| 18 | `listing_date` | `timestamptz` | Listing date of a derivative product or an instrument YYYYMMDD |
| 19 | `sector_type_code` | `varchar` | Market segment code (P: Premier, S: Standard, A: Alternative) — bổ sung từ UAT; khớp cột cùng tên ở các bảng raw. |

### 4.3 Quote (Top Price)

- **Mô tả:** Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message.
- **Nguồn raw:** Price.

#### `krx_mdds_v2_top_prices`
- **Mục đích:** Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- **Số cột:** 12

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 6 | `bid` | `jsonb` | Bid levels, price and quantity (MDEntryType = 0) |
| 7 | `offer` | `jsonb` | Ask levels, price and quantity (MDEntryType = 1) |
| 8 | `total_offer_qtty` | `double precision` | Total remaining ask quantity |
| 9 | `total_bid_qtty` | `double precision` | Total remaining bid quantity |
| 10 | `board_id_original` | `integer` | Board ID before grouping |
| 11 | `symbol_type` | `text` | Symbol type |
| 12 | `created_date` | `timestamptz` | Record creation time |

#### `krx_mdds_v3_top_prices`
- **Mục đích:** Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 11

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `id` | `bigint` | Record identifier |
| 2 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 3 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 4 | `isin` | `text` | ISIN code |
| 5 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 6 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 7 | `bid` | `jsonb` | Bid levels, price and quantity (MDEntryType = 0) |
| 8 | `offer` | `jsonb` | Ask levels, price and quantity (MDEntryType = 1) |
| 9 | `total_offer_qtty` | `double precision` | Total remaining ask quantity |
| 10 | `total_bid_qtty` | `double precision` | Total remaining bid quantity |
| 11 | `created_date` | `timestamptz` | Record creation time |

#### `krx_mdds_v3_top_price_snapshots`
- **Mục đích:** Best bid and ask levels and total remaining quantities; maps 1:1 to the Price message. Latest record per key
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 10

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 6 | `bid` | `jsonb` | Bid levels, price and quantity (MDEntryType = 0) |
| 7 | `offer` | `jsonb` | Ask levels, price and quantity (MDEntryType = 1) |
| 8 | `total_offer_qtty` | `double precision` | Total remaining ask quantity |
| 9 | `total_bid_qtty` | `double precision` | Total remaining bid quantity |
| 10 | `created_date` | `timestamptz` | Record creation time |

### 4.4 Trade (Tick)

- **Mô tả:** Matched trades with cumulative volume and value, for screens needing the latest match quickly.
- **Nguồn raw:** Price.

#### `krx_mdds_v2_ticks`
- **Mục đích:** Matched trades with cumulative volume and value, for screens needing the latest match quickly
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- Same structure: krx_mdds_v2_ticks_snapshots.
- **Số cột:** 13

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `match_price` | `double precision` | Matched price (MDEntryType = 2) |
| 6 | `match_qtty` | `double precision` | Matched quantity (MDEntryType = 2) |
| 7 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 8 | `board_id_original` | `integer` | Board ID before grouping |
| 9 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 10 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 11 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 12 | `side` | `integer` | Aggressor side: buy if match price ≥ latest best ask, sell if match price ≤ latest best bid, otherwise unknown |
| 13 | `created_date` | `timestamptz` | Record creation time |

#### `krx_mdds_v3_ticks`
- **Mục đích:** Matched trades with cumulative volume and value, for screens needing the latest match quickly
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 14

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `match_price` | `double precision` | Matched price (MDEntryType = 2) |
| 6 | `match_qtty` | `double precision` | Matched quantity (MDEntryType = 2) |
| 7 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 8 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 9 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 10 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 11 | `highest_price` | `double precision` | Highest matched price of the day |
| 12 | `lowest_price` | `double precision` | Lowest matched price of the day |
| 13 | `open_price` | `double precision` | Opening price |
| 14 | `created_date` | `timestamptz` | Record creation time |

### 4.5 Trade Extra

- **Mô tả:** Trades with aggressor side and average price, for the matched order history screen.
- **Nguồn raw:** Price, plus system calculation.

#### `krx_mdds_v3_ticks_extra`
- **Mục đích:** Trades with aggressor side and average price, for the matched order history screen
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 17

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `id` | `bigint` | Record identifier |
| 2 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 3 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 4 | `isin` | `text` | ISIN code |
| 5 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 6 | `match_price` | `double precision` | Matched price (MDEntryType = 2) |
| 7 | `match_qtty` | `double precision` | Matched quantity (MDEntryType = 2) |
| 8 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 9 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 10 | `side` | `integer` | Aggressor side: buy if match price ≥ latest best ask, sell if match price ≤ latest best bid, otherwise unknown |
| 11 | `avg_price` | `double precision` | Average price, derived: GrossTradeAmt / TotalVolumeTraded (derivatives also divide by the contract multiplier) |
| 12 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 13 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 14 | `highest_price` | `double precision` | Highest matched price of the day |
| 15 | `lowest_price` | `double precision` | Lowest matched price of the day |
| 16 | `open_price` | `double precision` | Opening price |
| 17 | `created_date` | `timestamptz` | Record creation time |

#### `krx_mdds_v3_ticks_extra_snapshots`
- **Mục đích:** Trades with aggressor side and average price, for the matched order history screen. Latest record per key
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 16

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `match_price` | `double precision` | Matched price (MDEntryType = 2) |
| 6 | `match_qtty` | `double precision` | Matched quantity (MDEntryType = 2) |
| 7 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 8 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 9 | `side` | `integer` | Aggressor side: buy if match price ≥ latest best ask, sell if match price ≤ latest best bid, otherwise unknown |
| 10 | `avg_price` | `double precision` | Average price, derived: GrossTradeAmt / TotalVolumeTraded (derivatives also divide by the contract multiplier) |
| 11 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 12 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 13 | `highest_price` | `double precision` | Highest matched price of the day |
| 14 | `lowest_price` | `double precision` | Lowest matched price of the day |
| 15 | `open_price` | `double precision` | Opening price |
| 16 | `created_date` | `timestamptz` | Record creation time |

### 4.6 Expected Price

- **Mô tả:** Expected price and volume during ATO and ATC, and the closing price.
- **Nguồn raw:** Deem Trade Price, Symbol Closing Information.

#### `expected_price_v3`
- **Mục đích:** Expected price and volume during ATO and ATC, and the closing price
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 10

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `id` | `bigint` | Record identifier |
| 2 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 3 | `board_id` | `integer` | Board ID (G1 round lot, G4 odd lot, G3 post close, G7 buy-in, T1-T6 negotiated) |
| 4 | `isin` | `text` | ISIN code |
| 5 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 6 | `close_price` | `double precision` | Closing price (Symbol Closing Information) |
| 7 | `expected_trade_price` | `double precision` | Expected matched price in call auctions (Deem Trade Price) |
| 8 | `expected_trade_quantity` | `bigint` | Expected matched quantity in call auctions (Deem Trade Price) |
| 9 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 10 | `created_date` | `timestamptz` | Record creation time |

#### `expected_price_v3_snapshots`
- **Mục đích:** Expected price and volume during ATO and ATC, and the closing price. Latest record per key
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 9

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Board ID (G1 round lot, G4 odd lot, G3 post close, G7 buy-in, T1-T6 negotiated) |
| 3 | `isin` | `text` | ISIN code |
| 4 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 5 | `close_price` | `double precision` | Closing price (Symbol Closing Information) |
| 6 | `expected_trade_price` | `double precision` | Expected matched price in call auctions (Deem Trade Price) |
| 7 | `expected_trade_quantity` | `bigint` | Expected matched quantity in call auctions (Deem Trade Price) |
| 8 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 9 | `created_date` | `timestamptz` | Record creation time |

### 4.7 OHLC

- **Mô tả:** Candle data for charts by interval, for stocks, derivatives and indices.
- **Nguồn raw:** Aggregated from Price (ticks).

#### `krx_mdds_v2_stock_ohlc`
- **Mục đích:** Candle data for charts by interval, for stocks symbols
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- Same structure: krx_mdds_v2_derivative_stock_ohlc, krx_mdds_v2_index_ohlc, krx_mdds_v2_ohlc_snapshot.
- **Số cột:** 10

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `time` | `timestamptz` | Candle time |
| 2 | `timestamp` | `bigint` | Candle timestamp |
| 3 | `open` | `double precision` | Opening price of the interval |
| 4 | `high` | `double precision` | Highest price of the interval |
| 5 | `low` | `double precision` | Lowest price of the interval |
| 6 | `close` | `double precision` | Closing price of the interval |
| 7 | `volume` | `bigint` | Traded volume of the interval |
| 8 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 9 | `resolution` | `text` | Candle interval (UAT thực tế: MIN1, MIN3, MIN5, MIN15, MIN30, HOUR1, DAY, WEEK; docx ghi 1m, 3m...) |
| 10 | `last_updated` | `bigint` | Last update time |

### 4.8 Market Index

- **Mô tả:** Index values, breadth and liquidity. index_name by market and code: STO_001 VNINDEX, STO_101 VN30, VNX_151 VNXALLSHARE, STX_002 HNX, STX_100 HNX30, UPX_301 UPCOM.
- **Nguồn raw:** Index.

#### `krx_mdds_v2_market_indices`
- **Mục đích:** Index values, breadth and liquidity
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- **Số cột:** 27

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 3 | `market_index_class` | `integer` | Market of the index (HoSE, HNX, composite, UPCoM) |
| 4 | `index_type_code` | `text` | Index code (UAT: 001 VNINDEX, 002 HNX, 100 HNX30, 101 VN30, 151 VNXALLSHARE, 301 UPCOM...; docx ghi nhầm "100 VN30") |
| 5 | `currency_code` | `text` | Currency (VND) |
| 6 | `transact_time` | `timestamptz` | Time of execution/order creation HHmmSSsss : Normal Case |
| 7 | `value_indexes` | `double precision` | Value of the index calculated |
| 8 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 9 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 10 | `contauct_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in continuous trading method |
| 11 | `contauct_acc_trd_val` | `double precision` | Accumulative trading value of boards in continuous trading method |
| 12 | `blk_trd_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in block trading method |
| 13 | `blk_trd_acc_trd_val` | `double precision` | Accumulative trading value of boards in block trading method |
| 14 | `fluctuation_upper_limit_issue_count` | `bigint` | Number of security of which price is upper limit |
| 15 | `fluctuation_up_issue_count` | `bigint` | Number of security of which price is increasing |
| 16 | `fluctuation_steadiness_issue_count` | `bigint` | Number of security of which price is not changed |
| 17 | `fluctuation_down_issue_count` | `bigint` | Number of security of which price is decreasing |
| 18 | `fluctuation_lower_limit_issue_count` | `bigint` | Number of security of which price is lower limit |
| 19 | `fluctuation_up_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is incresing or upper limit |
| 20 | `fluctuation_steadiness_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is not changed |
| 21 | `fluctuation_down_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is decresing or lower limit |
| 22 | `highest_value_indexes` | `double precision` | Highest index value |
| 23 | `lowest_value_indexes` | `double precision` | Lowest index value |
| 24 | `changed_value` | `double precision` | Index change |
| 25 | `changed_ratio` | `double precision` | Index change ratio |
| 26 | `prior_value_indexes` | `double precision` | Previous index value |
| 27 | `index_name` | `text` | Index name (VNINDEX, VN30, ...) |

#### `krx_mdds_v3_market_indices`
- **Mục đích:** Index values, breadth and liquidity
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 27

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 3 | `market_index_class` | `integer` | Market of the index (HoSE, HNX, composite, UPCoM) |
| 4 | `index_type_code` | `text` | Index code (UAT: 001 VNINDEX, 002 HNX, 100 HNX30, 101 VN30, 151 VNXALLSHARE, 301 UPCOM...; docx ghi nhầm "100 VN30") |
| 5 | `currency_code` | `text` | Currency (VND) |
| 6 | `transact_time` | `timestamptz` | Time of execution/order creation HHmmSSsss : Normal Case |
| 7 | `value_indexes` | `double precision` | Value of the index calculated |
| 8 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 9 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 10 | `contauct_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in continuous trading method |
| 11 | `contauct_acc_trd_val` | `double precision` | Accumulative trading value of boards in continuous trading method |
| 12 | `blk_trd_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in block trading method |
| 13 | `blk_trd_acc_trd_val` | `double precision` | Accumulative trading value of boards in block trading method |
| 14 | `fluctuation_upper_limit_issue_count` | `bigint` | Number of security of which price is upper limit |
| 15 | `fluctuation_up_issue_count` | `bigint` | Number of security of which price is increasing |
| 16 | `fluctuation_steadiness_issue_count` | `bigint` | Number of security of which price is not changed |
| 17 | `fluctuation_down_issue_count` | `bigint` | Number of security of which price is decreasing |
| 18 | `fluctuation_lower_limit_issue_count` | `bigint` | Number of security of which price is lower limit |
| 19 | `fluctuation_up_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is incresing or upper limit |
| 20 | `fluctuation_steadiness_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is not changed |
| 21 | `fluctuation_down_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is decresing or lower limit |
| 22 | `highest_value_indexes` | `double precision` | Highest index value |
| 23 | `lowest_value_indexes` | `double precision` | Lowest index value |
| 24 | `changed_value` | `double precision` | Index change |
| 25 | `changed_ratio` | `double precision` | Index change ratio |
| 26 | `prior_value_indexes` | `double precision` | Previous index value |
| 27 | `index_name` | `text` | Index name (VNINDEX, VN30, ...) |

#### `krx_mdds_v2_market_index_snapshots`
- **Mục đích:** Index values, breadth and liquidity. Latest record per key
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- **Số cột:** 27

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `index_name` | `text` | Index name (VNINDEX, VN30, ...) |
| 3 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 4 | `market_index_class` | `integer` | Market of the index (HoSE, HNX, composite, UPCoM) |
| 5 | `index_type_code` | `text` | Index code (UAT: 001 VNINDEX, 002 HNX, 100 HNX30, 101 VN30, 151 VNXALLSHARE, 301 UPCOM...; docx ghi nhầm "100 VN30") |
| 6 | `currency_code` | `text` | Currency (VND) |
| 7 | `transact_time` | `timestamptz` | Time of execution/order creation HHmmSSsss : Normal Case |
| 8 | `value_indexes` | `double precision` | Value of the index calculated |
| 9 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 10 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 11 | `contauct_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in continuous trading method |
| 12 | `contauct_acc_trd_val` | `double precision` | Accumulative trading value of boards in continuous trading method |
| 13 | `blk_trd_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in block trading method |
| 14 | `blk_trd_acc_trd_val` | `double precision` | Accumulative trading value of boards in block trading method |
| 15 | `fluctuation_upper_limit_issue_count` | `bigint` | Number of security of which price is upper limit |
| 16 | `fluctuation_up_issue_count` | `bigint` | Number of security of which price is increasing |
| 17 | `fluctuation_steadiness_issue_count` | `bigint` | Number of security of which price is not changed |
| 18 | `fluctuation_down_issue_count` | `bigint` | Number of security of which price is decreasing |
| 19 | `fluctuation_lower_limit_issue_count` | `bigint` | Number of security of which price is lower limit |
| 20 | `fluctuation_up_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is incresing or upper limit |
| 21 | `fluctuation_steadiness_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is not changed |
| 22 | `fluctuation_down_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is decresing or lower limit |
| 23 | `highest_value_indexes` | `double precision` | Highest index value |
| 24 | `lowest_value_indexes` | `double precision` | Lowest index value |
| 25 | `changed_value` | `double precision` | Index change |
| 26 | `changed_ratio` | `double precision` | Index change ratio |
| 27 | `prior_value_indexes` | `double precision` | Previous index value |

#### `krx_mdds_v3_market_index_snapshots`
- **Mục đích:** Index values, breadth and liquidity. Latest record per key
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 27

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `index_name` | `text` | Index name (VNINDEX, VN30, ...) |
| 3 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 4 | `market_index_class` | `integer` | Market of the index (HoSE, HNX, composite, UPCoM) |
| 5 | `index_type_code` | `text` | Index code (UAT: 001 VNINDEX, 002 HNX, 100 HNX30, 101 VN30, 151 VNXALLSHARE, 301 UPCOM...; docx ghi nhầm "100 VN30") |
| 6 | `currency_code` | `text` | Currency (VND) |
| 7 | `transact_time` | `timestamptz` | Time of execution/order creation HHmmSSsss : Normal Case |
| 8 | `value_indexes` | `double precision` | Value of the index calculated |
| 9 | `total_volume_traded` | `bigint` | Cumulative traded volume of the day |
| 10 | `gross_trade_amount` | `double precision` | Cumulative traded value of the day |
| 11 | `contauct_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in continuous trading method |
| 12 | `contauct_acc_trd_val` | `double precision` | Accumulative trading value of boards in continuous trading method |
| 13 | `blk_trd_acc_trd_vol` | `bigint` | Accumulative trading volume of boards in block trading method |
| 14 | `blk_trd_acc_trd_val` | `double precision` | Accumulative trading value of boards in block trading method |
| 15 | `fluctuation_upper_limit_issue_count` | `bigint` | Number of security of which price is upper limit |
| 16 | `fluctuation_up_issue_count` | `bigint` | Number of security of which price is increasing |
| 17 | `fluctuation_steadiness_issue_count` | `bigint` | Number of security of which price is not changed |
| 18 | `fluctuation_down_issue_count` | `bigint` | Number of security of which price is decreasing |
| 19 | `fluctuation_lower_limit_issue_count` | `bigint` | Number of security of which price is lower limit |
| 20 | `fluctuation_up_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is incresing or upper limit |
| 21 | `fluctuation_steadiness_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is not changed |
| 22 | `fluctuation_down_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is decresing or lower limit |
| 23 | `highest_value_indexes` | `double precision` | Highest index value |
| 24 | `lowest_value_indexes` | `double precision` | Lowest index value |
| 25 | `changed_value` | `double precision` | Index change |
| 26 | `changed_ratio` | `double precision` | Index change ratio |
| 27 | `prior_value_indexes` | `double precision` | Previous index value |

### 4.9 Board Event (Session)

- **Mô tả:** Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3).
- **Nguồn raw:** Security Status (messages without a symbol).

#### `krx_mdds_v2_board_events`
- **Mục đích:** Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3)
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- Same structure: krx_mdds_v2_board_event_snapshots.
- **Số cột:** 7

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `bigint` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `bigint` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `event_id` | `bigint` | Board event ID — enum INT BOARD_EVENT_ID_* (AA1=1...GT1=30); 3-char (AB1, AC2...) là mã nguồn Sở |
| 4 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 5 | `trading_session_id` | `bigint` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 6 | `tsc_prod_grp_id` | `bigint` | Trading schedule control product group (STO, BDO, STX, UPX, FIO, ...) |
| 7 | `original_board_id` | `bigint` | Board ID before grouping |

#### `krx_mdds_v3_board_events`
- **Mục đích:** Session and board events by market and product group; boards are grouped (e.g. G1 covers G1, G7, G3)
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- Same structure: krx_mdds_v3_board_event_snapshots.
- **Số cột:** 7

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `bigint` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `bigint` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `event_id` | `bigint` | Board event ID — enum INT BOARD_EVENT_ID_* (AA1=1...GT1=30); 3-char (AB1, AC2...) là mã nguồn Sở |
| 4 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 5 | `trading_session_id` | `bigint` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 6 | `tsc_prod_grp_id` | `bigint` | Trading schedule control product group (STO, BDO, STX, UPX, FIO, ...) |
| 7 | `original_board_id` | `bigint` | Board ID before grouping |

### 4.10 Symbol Board Event

- **Mô tả:** Session events per symbol.
- **Nguồn raw:** Security Status (messages that carry a symbol).

#### `krx_mdds_v2_symbol_board_events`
- **Mục đích:** Session events per symbol
- **Audience:** Client model: DNSE web, app, price board (V2)
- Used by: DNSE web, app, price board (V2).
- **Số cột:** 7

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `event_id` | `integer` | Board event ID — enum INT BOARD_EVENT_ID_* (AA1=1...GT1=30); 3-char (AB1, AC2...) là mã nguồn Sở |
| 4 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 5 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 6 | `tsc_prod_grp_id` | `integer` | Trading schedule control product group (STO, BDO, STX, UPX, FIO, ...) |
| 7 | `symbol` | `text` | Ticker symbol (TickerCode) |

#### `krx_mdds_v3_symbol_board_events`
- **Mục đích:** Session events per symbol
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 7

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 2 | `board_id` | `integer` | Grouped board: G1 = G1, G7, G3; G4 odd lot; T1 = T1, T2, T3; T4 = T4, T6 |
| 3 | `event_id` | `integer` | Board event ID — enum INT BOARD_EVENT_ID_* (AA1=1...GT1=30); 3-char (AB1, AC2...) là mã nguồn Sở |
| 4 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 5 | `trading_session_id` | `integer` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 6 | `tsc_prod_grp_id` | `integer` | Trading schedule control product group (STO, BDO, STX, UPX, FIO, ...) |
| 7 | `symbol` | `text` | Ticker symbol (TickerCode) |

### 4.11 Foreign Investor

- **Mô tả:** Foreign buying, selling and room per symbol.
- **Nguồn raw:** Trading Result of Foreign Investors, Foreigner Order Limit.

#### `krx_mdds_v3_trading_foreign_investors`
- **Mục đích:** Foreign buying, selling and room per symbol
- **Audience:** Client model: OpenAPI customers (V3)
- Used by: OpenAPI customers (V3).
- **Số cột:** 17

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Message time from the Exchange |
| 2 | `market_id` | `integer` | Market ID (STO, BDO, RPO, STX, BDX, DVX, UPX, HCX) |
| 3 | `board_id` | `integer` | Board ID (G1 round lot, G4 odd lot, G3 post close, G7 buy-in, T1-T6 negotiated) |
| 4 | `trading_session_id` | `text` | Trading session (10 ATO, 30 ATC, 40 continuous, 80 periodic, 90 halt, 99 closed) |
| 5 | `symbol` | `text` | Ticker symbol (TickerCode) |
| 6 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 7 | `foreign_investor_type_code` | `text` | Foreign investor type (00 domestic, 10 foreigner) |
| 8 | `sell_volume` | `bigint` | Trading volume in sell side |
| 9 | `sell_traded_amount` | `bigint` | Trading value in ask side |
| 10 | `buy_volume` | `bigint` | Trading volume in buy side |
| 11 | `buy_traded_amount` | `bigint` | Trading value in bid side |
| 12 | `total_sell_volume` | `bigint` | Total trading volume in sell side |
| 13 | `total_sell_traded_amount` | `bigint` | Total trading value in ask side |
| 14 | `total_buy_volume` | `bigint` | Total trading volume in buy side |
| 15 | `total_buy_traded_amount` | `bigint` | Total trading value in bid side |
| 16 | `foreigner_order_limit_quantity` | `bigint` | Current foreign room (Foreigner Order Limit) |
| 17 | `foreigner_buy_possible_quantity` | `bigint` | Total Room — tổng room nước ngoài (Foreigner Order Limit; UAT: Foreign Room) |

