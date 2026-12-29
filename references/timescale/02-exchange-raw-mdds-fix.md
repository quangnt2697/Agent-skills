# Exchange Raw — MDDS FIX Realtime (30 MsgType · 33 bảng)

> **Hub:** [timescale-schema.md](../timescale-schema.md) · **Modules:** [01-client-models-v2-v3.md](01-client-models-v2-v3.md) · [03-exchange-raw-sftp-eod.md](03-exchange-raw-sftp-eod.md)

Nguồn: `market_data_schema_raw_and_models_EN.docx` (mục 2 — *Exchange raw: MDDS realtime (FIX)*; doc chỉnh sửa lần cuối 2026-12-25). Toàn bộ tên bảng/cột/kiểu giữ nguyên từ schema DB; mô tả `[truncated in source]` là phần tài liệu nguồn bị cắt ở ~217 ký tự (không tự bịa phần sau).

## Quy ước chung (raw FIX)
- `market_id`, `board_id`, `trading_session_id`, `security_status`, các cột `*_code` đều là **`text`** (mã Sở), khác với client model lưu **INT** (xem [01-client-models-v2-v3.md](01-client-models-v2-v3.md#enum-int-client-models)).
- `symbol` = mã định danh duy nhất (thường là **ISIN**); `ticker_code` = mã ngắn (HPG, VNM...). Client model ngược lại: `symbol` = ticker, `isin` = ISIN.
- `security_definitions` / `security_definition_snapshot` / `security_definition_internal` có cùng danh sách 48 cột. `security_definition_internal` được dựng từ SFTP EOD (xem module 03).
- Enum/mô tả đầy đủ hơn: một số ô mô tả trong docx bị cắt `…`; đối chiếu bảng enum nội bộ (xem hub mục *Schema Gotchas*).

## Chỉ mục MsgType → bảng
| MsgType | Nhóm bản tin | Bảng raw | Mục đích |
| :--- | :--- | :--- | :--- |
| `d` | Security Definition | `security_definitions`, `security_definition_snapshot` | Security definitions (names, price limits, maturity), used to build the symbol list and validate order prices; Latest security definition per symbol |
| `f` | Security Status | `security_statuses` | Symbol, board and session status (halt, open, close), showing whether trading is possible |
| `M7` | Security Information Notification | `security_information_notifications` | Changes to reference price, price limits and listed shares, used to update the price board |
| `M8` | Symbol Closing Information | `symbol_closing_informations` | Official closing price, used for end-of-day processing |
| `MD` | Volatility Interruption | `volatility_interruptions` | Volatility interruption (VI) start and end, used to alert paused symbols |
| `MH` | Market Maker Information | `market_maker_informations` | Market maker information per symbol |
| `MI` | Symbol Event | `symbol_events` | Symbol events over a period |
| `MJ` | Drv Product Event | `drv_product_events` | Derivative product events |
| `ML` | Index Constituents Information | `index_constituents_informations` | Index basket constituents, used for index display and analysis |
| `X` | Price | `prices` | Bid/Offer/Trade/Opening/High/Low Price (raw data of exchange) |
| `W` | Price Recovery (incl. Bond, Block Trade) | `price_recoveries` | Resent price state, used to recover after message loss |
| `M1` | Index | `indices` | Index values, breadth and liquidity |
| `M2` | Investor per Industry (incl. Bond, Derivatives) | `investor_per_industries` | Trading by investor type and industry, used for money flow analysis |
| `M3` | Investor per Symbol | `investor_per_symbols` | Trading by investor type and symbol, used for money flow analysis |
| `M4` | Top N Members per Symbol | `top_n_members_per_symbols` | Top buying and selling members per symbol |
| `MA` | Open Interest | `open_interests` | Derivative open interest and settlement price |
| `ME` | Deem Trade Price | `deem_trade_prices` | Expected matched price and quantity during call auctions |
| `MF` | Foreigner Order Limit | `foreigner_order_limits`, `foreigner_order_limit_snapshot` | Foreign ownership limit and remaining room; Latest foreign room |
| `MW` | Random End | `random_ends` | Random end of call auctions and tentative execution price |
| `MX` | Price Limit Expansion | `price_limit_expansions` | Price limit expansion notices |
| `MM` | ETF iNav | `et_fi_navs` | ETF indicative NAV (iNAV), compared with market price |
| `MN` | ETF iIndex | `et_fi_indices` | ETF reference index value |
| `MO` | ETF TrackingError | `etf_tracking_errors` | ETF tracking error |
| `MP` | Top N Symbols with Trading Quantity | `top_n_symbols_with_trading_quantities` | Symbol ranking by trading quantity |
| `MQ` | Top N Symbols with Current Price | `top_n_symbols_with_current_prices` | Symbol ranking by current price |
| `MR` | Top N Symbols with High Ratio of Price | `top_n_symbols_with_high_ratio_of_prices` | Symbols with the highest price change ratio |
| `MS` | Top N Symbols with Low Ratio of Price | `top_n_symbols_with_low_ratio_of_prices` | Symbols with the lowest price change ratio |
| `MT` | Trading Result of Foreign Investors | `trading_result_of_foreign_investors`, `trading_result_of_foreign_investor_snapshot` | Foreign investor buying and selling; Latest foreign investor trading result |
| `MU` | Disclosure | `disclosures` | Exchange disclosures shown to users |
| `MV` | Time Stamp (Polling) | `timestamps` | Polling time signal, used to check connectivity and latency |

## Định nghĩa chi tiết

### 2.1 Security Definition (MsgType d)

#### `security_definitions`
- **Mục đích:** Security definitions (names, price limits, maturity), used to build the symbol list and validate order prices
- **Nguồn:** MDDS FIX (realtime) — 48 cột
- **Mô tả docx:** Security definitions (names, price limits, maturity), used to build the symbol list and validate order prices.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `tot_num_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 5 | `security_exchange` | `text` | The unique ID assigned by Exchange HO: HoSE HX: HNX |
| 6 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 7 | `ticker_code` | `text` | Symbolic characters of an instrument. It might be used as ticker code (a.k.a. trading code, local code, stock code, bond code and so forth) |
| 8 | `symbol_short_code` | `text` | A short unique code for an instrument which is determined at exchange and used for more convenience than 12-digit instrument code (ISIN code). It may be used as a part of Repo instrument's ISIN code |
| 9 | `symbol_name` | `text` | Instrument name |
| 10 | `symbol_english_name` | `text` | Instrument English name |
| 11 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 12 | `product_grp_id` | `text` | Indicates Product Group ID which is defined in the trading system. Product Group is a group of Products that share the trading schedule. STO : Stock Market Product Group BDO : Bond Market Product Group RPO : Repo Market … `[truncated in source]` |
| 13 | `security_group_id` | `text` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 14 | `put_or_call` | `text` | Rights type code of derivatives P = Put C = Call |
| 15 | `exercise_style` | `text` | Rights exercise type code of a derivatives A: American-style E: European-style B: Bermuda-style Z: Etc. |
| 16 | `maturity_month_year` | `text` | Expiration or maturity month (YYYYMM) |
| 17 | `maturity_date` | `text` | Expiration or maturity date YYYYMMDD |
| 18 | `issuer_id` | `text` | Issuer's unique ID |
| 19 | `issue_date` | `text` | Issued date YYYYMMDD |
| 20 | `contract_multiplier` | `double precision` | Trading multiplier for calculating trading or settlement amount |
| 21 | `coupon_rate` | `double precision` | Rate of return of a bond. Coupon Rate = Annual Interest Payments / Par Value |
| 22 | `currency` | `text` | Currency code on ISO 4217 VND: Vietnamese Dong USD: US Dollar EUR: Euro |
| 23 | `listed_shares` | `bigint` | Number of listed stocks |
| 24 | `high_limit_price` | `double precision` | Available high limit price for the tradig day |
| 25 | `low_limit_price` | `double precision` | Available low limit price for the tradig day |
| 26 | `strike_price` | `double precision` | Exercise (strike) price of options or Subscription Warrant |
| 27 | `security_status` | `text` | Whether trading halt or not Y = Halt N = Not Halt |
| 28 | `contract_size` | `double precision` | Contract size is defined as Base unit quantity of trading objects(in case of Derivatives, underlying assets) per unit trade or contract. For example, one stock, ten US Doller of bond, one US Dollar of currency and ten … `[truncated in source]` |
| 29 | `settle_method` | `text` | The final settlement method C: Cash D: Physical Delivery A: Cash + Physical Delivery O: None |
| 30 | `yield` | `double precision` | Yield to maturity based on Reference Price |
| 31 | `reference_price` | `double precision` | Reference price of a given instrument. Price limit is determined based on this price. |
| 32 | `evaluation_price` | `double precision` | Valuation price for a 'Re-Valuation' instrument. For such instrument, price limit is set based on this price until the first execution. Once the first execution is occurred, price limit is set again base on the price of … `[truncated in source]` |
| 33 | `highest_order_price` | `double precision` | Upper price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 34 | `lowest_order_price` | `double precision` | Lower price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 35 | `prev_close_px` | `double precision` | Prev Close Price |
| 36 | `symbol_close_info_px_type` | `text` | Type of closing price 1: Actual Trade 2: Biased Quotation 3: No Trade 4: Biased Quotation of an Re-Valuation Instr. |
| 37 | `first_trading_date` | `text` | First trading date YYYYMMDD |
| 38 | `final_trade_date` | `text` | Last trading date YYYYMMDD |
| 39 | `final_settle_date` | `text` | Last settlement date YYYYMMDD |
| 40 | `listing_date` | `text` | Listing date of a derivative product or an instrument YYYYMMDD |
| 41 | `random_end_triggering_condition_code` | `text` | Conditions for triggering random-end at the end of every call auction session. In case of code '2' (Conditional Triggering) the actual triggering is conducted after checking if price conditions meet the 'Random End … `[truncated in source]` |
| 42 | `ex_class_type` | `text` | Corporate action type that may affect reference price. 00: N/A 01: Stock Dividend/Bonus (D/B) 02: Cash Dividend 04: Right Offering (RO) 03: Stock D/B + Cash D 05: RO + Stock D/B 06: RO + Cash D 07: RO + Stock D/B + Cash … `[truncated in source]` |
| 43 | `vwap` | `double precision` | Volume weighted average price |
| 44 | `symbol_admin_status_code` | `text` | Codes to identify administrative status of a symbol due to breaching exchange regulation about public disclosure, fair trade and so on NRM: Normal WID: Warning (Information Disclosure) WFR: Warning (Financial Report) … `[truncated in source]` |
| 45 | `symbol_trading_method_status_code` | `text` | Codes to identify trading method type of a specific symbol NRM: Normal SNE: Special Trading for Non-Execution SLS: Special Trading after Long Suspension NWN: New Listing with Normal Price Limit NWE: New Listing with … `[truncated in source]` |
| 46 | `symbol_trading_santion_status_code` | `text` | Codes to classify status of trading sanction such as halt (or suspension), trading forbidden for some reasons NRM: Normal DTL: Delisted for Transfer List SUS: Suspension TFR: Trading Forbidden for Restricted |
| 47 | `sector_type_code` | `text` | Market segment code to classify instruments by such as credit, trading volume, market capitalization and so on Codes P: Premier S: Standard A: Alternative |
| 48 | `redumption_date` | `text` | Redumption date YYYYMMDD |

#### `security_definition_snapshot`
- **Mục đích:** Latest security definition per symbol
- **Nguồn:** MDDS FIX (realtime) — 48 cột
- **Mô tả docx:** Latest security definition per symbol.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `varchar` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `varchar` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `tot_num_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 5 | `security_exchange` | `varchar` | The unique ID assigned by Exchange HO: HoSE HX: HNX |
| 6 | `symbol` | `varchar` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 7 | `ticker_code` | `varchar` | Symbolic characters of an instrument. It might be used as ticker code (a.k.a. trading code, local code, stock code, bond code and so forth) |
| 8 | `symbol_short_code` | `varchar` | A short unique code for an instrument which is determined at exchange and used for more convenience than 12-digit instrument code (ISIN code). It may be used as a part of Repo instrument's ISIN code |
| 9 | `symbol_name` | `varchar` | Instrument name |
| 10 | `symbol_english_name` | `varchar` | Instrument English name |
| 11 | `product_id` | `varchar` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 12 | `product_grp_id` | `varchar` | Indicates Product Group ID which is defined in the trading system. Product Group is a group of Products that share the trading schedule. STO : Stock Market Product Group BDO : Bond Market Product Group RPO : Repo Market … `[truncated in source]` |
| 13 | `security_group_id` | `varchar` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 14 | `put_or_call` | `varchar` | Rights type code of derivatives P = Put C = Call |
| 15 | `exercise_style` | `varchar` | Rights exercise type code of a derivatives A: American-style E: European-style B: Bermuda-style Z: Etc. |
| 16 | `maturity_month_year` | `varchar` | Expiration or maturity month (YYYYMM) |
| 17 | `maturity_date` | `varchar` | Expiration or maturity date YYYYMMDD |
| 18 | `issuer_id` | `varchar` | Issuer's unique ID |
| 19 | `issue_date` | `varchar` | Issued date YYYYMMDD |
| 20 | `contract_multiplier` | `double precision` | Trading multiplier for calculating trading or settlement amount |
| 21 | `coupon_rate` | `double precision` | Rate of return of a bond. Coupon Rate = Annual Interest Payments / Par Value |
| 22 | `currency` | `varchar` | Currency code on ISO 4217 VND: Vietnamese Dong USD: US Dollar EUR: Euro |
| 23 | `listed_shares` | `bigint` | Number of listed stocks |
| 24 | `high_limit_price` | `double precision` | Available high limit price for the tradig day |
| 25 | `low_limit_price` | `double precision` | Available low limit price for the tradig day |
| 26 | `strike_price` | `double precision` | Exercise (strike) price of options or Subscription Warrant |
| 27 | `security_status` | `varchar` | Whether trading halt or not Y = Halt N = Not Halt |
| 28 | `contract_size` | `double precision` | Contract size is defined as Base unit quantity of trading objects(in case of Derivatives, underlying assets) per unit trade or contract. For example, one stock, ten US Doller of bond, one US Dollar of currency and ten … `[truncated in source]` |
| 29 | `settle_method` | `varchar` | The final settlement method C: Cash D: Physical Delivery A: Cash + Physical Delivery O: None |
| 30 | `yield` | `double precision` | Yield to maturity based on Reference Price |
| 31 | `reference_price` | `double precision` | Reference price of a given instrument. Price limit is determined based on this price. |
| 32 | `evaluation_price` | `double precision` | Valuation price for a 'Re-Valuation' instrument. For such instrument, price limit is set based on this price until the first execution. Once the first execution is occurred, price limit is set again base on the price of … `[truncated in source]` |
| 33 | `highest_order_price` | `double precision` | Upper price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 34 | `lowest_order_price` | `double precision` | Lower price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 35 | `prev_close_px` | `double precision` | Prev Close Price |
| 36 | `symbol_close_info_px_type` | `varchar` | Type of closing price 1: Actual Trade 2: Biased Quotation 3: No Trade 4: Biased Quotation of an Re-Valuation Instr. |
| 37 | `first_trading_date` | `varchar` | First trading date YYYYMMDD |
| 38 | `final_trade_date` | `varchar` | Last trading date YYYYMMDD |
| 39 | `final_settle_date` | `varchar` | Last settlement date YYYYMMDD |
| 40 | `listing_date` | `varchar` | Listing date of a derivative product or an instrument YYYYMMDD |
| 41 | `random_end_triggering_condition_code` | `varchar` | Conditions for triggering random-end at the end of every call auction session. In case of code '2' (Conditional Triggering) the actual triggering is conducted after checking if price conditions meet the 'Random End … `[truncated in source]` |
| 42 | `ex_class_type` | `varchar` | Corporate action type that may affect reference price. 00: N/A 01: Stock Dividend/Bonus (D/B) 02: Cash Dividend 04: Right Offering (RO) 03: Stock D/B + Cash D 05: RO + Stock D/B 06: RO + Cash D 07: RO + Stock D/B + Cash … `[truncated in source]` |
| 43 | `vwap` | `double precision` | Volume weighted average price |
| 44 | `symbol_admin_status_code` | `varchar` | Codes to identify administrative status of a symbol due to breaching exchange regulation about public disclosure, fair trade and so on NRM: Normal WID: Warning (Information Disclosure) WFR: Warning (Financial Report) … `[truncated in source]` |
| 45 | `symbol_trading_method_status_code` | `varchar` | Codes to identify trading method type of a specific symbol NRM: Normal SNE: Special Trading for Non-Execution SLS: Special Trading after Long Suspension NWN: New Listing with Normal Price Limit NWE: New Listing with … `[truncated in source]` |
| 46 | `symbol_trading_santion_status_code` | `varchar` | Codes to classify status of trading sanction such as halt (or suspension), trading forbidden for some reasons NRM: Normal DTL: Delisted for Transfer List SUS: Suspension TFR: Trading Forbidden for Restricted |
| 47 | `sector_type_code` | `varchar` | Market segment code to classify instruments by such as credit, trading volume, market capitalization and so on Codes P: Premier S: Standard A: Alternative |
| 48 | `redumption_date` | `varchar` | Redumption date YYYYMMDD |

### 2.2 Security Status (MsgType f)

#### `security_statuses`
- **Mục đích:** Symbol, board and session status (halt, open, close), showing whether trading is possible
- **Nguồn:** MDDS FIX (realtime) — 10 cột
- **Mô tả docx:** Symbol, board and session status (halt, open, close), showing whether trading is possible.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `trading_schedule_control_product_group_id` | `text` | ID for identifying the set of the same TSC(Trading Schedule Control) target products. A logical unit controlled by the same schedule. IDs STO : HoSE Stock BDO : HoSE Bond RPO : HoSE Repo BDX : Government Bond FIO … `[truncated in source]` |
| 4 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 5 | `board_evt_id` | `text` | Indicates Board event ID which is defined in the trading system. Trading schedule is essentially a sequence (list) of Board events, and each event is identified by three-character code or ID. AA1: Opening CA Open AB1: … `[truncated in source]` |
| 6 | `sess_open_close_code` | `text` | Indicates whether a given Board or Session is started or ended. BS : Board Start BE : Board End SS : Session Start SE : Session End SH : Session Halt SR : Session Restart |
| 7 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 8 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 9 | `halt_reason_code` | `text` | Halt Reason Code Codes B10 The result of the inquiry disclosure for rumor and news B11 Unsubmission of annual/half-yearly/quarterly report B21 Capital is less than 10 billion VND B23 Auditor's Opinion is adverse … `[truncated in source]` |
| 10 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |

### 2.3 Security Information Notification (MsgType M7)

#### `security_information_notifications`
- **Mục đích:** Changes to reference price, price limits and listed shares, used to update the price board
- **Nguồn:** MDDS FIX (realtime) — 12 cột
- **Mô tả docx:** Changes to reference price, price limits and listed shares, used to update the price board.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `reference_price` | `double precision` | Reference price of a given instrument. Price limit is determined based on this price. |
| 6 | `high_limit_price` | `double precision` | Available high limit price for the tradig day |
| 7 | `low_limit_price` | `double precision` | Available low limit price for the tradig day |
| 8 | `evaluation_price` | `double precision` | Valuation price for a 'Re-Valuation' instrument. For such instrument, price limit is set based on this price until the first execution. Once the first execution is occurred, price limit is set again base on the price of … `[truncated in source]` |
| 9 | `highest_order_price` | `double precision` | Upper price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 10 | `lowest_order_price` | `double precision` | Lower price limit for a 'Re-Valuation' instrument during the opening call auction (or until the first execution). |
| 11 | `listed_shares` | `bigint` | Number of listed stocks |
| 12 | `ex_class_type` | `text` | Corporate action type that may affect reference price. 00: N/A 01: Stock Dividend/Bonus (D/B) 02: Cash Dividend 04: Right Offering (RO) 03: Stock D/B + Cash D 05: RO + Stock D/B 06: RO + Cash D 07: RO + Stock D/B + Cash … `[truncated in source]` |

### 2.4 Symbol Closing Information (MsgType M8)

#### `symbol_closing_informations`
- **Mục đích:** Official closing price, used for end-of-day processing
- **Nguồn:** MDDS FIX (realtime) — 7 cột
- **Mô tả docx:** Official closing price, used for end-of-day processing.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `symbol_close_info_px` | `double precision` | The last execution price of that day. If there is no execution it is replaced with the reference price, and if no reference price is given then it will be 0 (zero) |
| 6 | `symbol_close_info_yield` | `double precision` | Final yield of a bond calculated using the closing price of that day |
| 7 | `symbol_close_info_px_type` | `text` | Type of closing price 1: Actual Trade 2: Biased Quotation 3: No Trade 4: Biased Quotation of an Re-Valuation Instr. |

### 2.5 Volatility Interruption (MsgType MD)

#### `volatility_interruptions`
- **Mục đích:** Volatility interruption (VI) start and end, used to alert paused symbols
- **Nguồn:** MDDS FIX (realtime) — 11 cột
- **Mô tả docx:** Volatility interruption (VI) start and end, used to alert paused symbols.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `vi_type_code` | `text` | Indicates whether VI is activated or released. 1 = Activated 2 = Released |
| 6 | `vi_kind_code` | `text` | Indicates which kind of VI is activated or released. 1 = Static VI 2 = Dynamic VI 3 = Static VI + Dynamic VI |
| 7 | `static_vi_base_price` | `double precision` | Indicates static VI reference price. Price range for static VI is determined based on this price, and static VI is activated when an order is about to be executed outside the VI price range. |
| 8 | `dynamic_vi_base_price` | `double precision` | Indicates dynamic VI reference price. Price range for dynamic VI is determined based on this price, and dynamic VI is activated when an order is about to be executed outside the VI price range. |
| 9 | `vi_price` | `double precision` | VI Triggering Price |
| 10 | `static_vi_disparity_ratio` | `double precision` | Indicates static VI activation ratio expressed in percent. static VI price range is defined as range from static VI reference price plus/minus this ratio. For example, if static VI reference price is 1000 and this ratio … `[truncated in source]` |
| 11 | `dynamic_vi_disparity_ratio` | `double precision` | Indicates dynamic VI activation ratio expressed in percent. Dynamic VI price range is defined as range from Dynamic VI reference price plus/minus this ratio. For example, if Dynamic VI reference price is 1000 and this … `[truncated in source]` |

### 2.6 Market Maker Information (MsgType MH)

#### `market_maker_informations`
- **Mục đích:** Market maker information per symbol
- **Nguồn:** MDDS FIX (realtime) — 4 cột
- **Mô tả docx:** Market maker information per symbol.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `market_maker_contract_code` | `text` | Unit of agreement objects for market making 1) Stock/Bond Market: Instrument ISIN code 2) Derivatives Market: Product ID |
| 4 | `member_no` | `text` | ID to identify or distinguish market participants or members with 5-digit numeric characters |

### 2.7 Symbol Event (MsgType MI)

#### `symbol_events`
- **Mục đích:** Symbol events over a period
- **Nguồn:** MDDS FIX (realtime) — 7 cột
- **Mô tả docx:** Symbol events over a period.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `event_kind_code` | `text` | Event code for such as trading halt, low liquidation and so forth. Code '91' (Trading Halt for Repo) is only used in Gateway Repo trading system, not the Terminal Repo trading system 01: Trading Halt 04: Liquidation … `[truncated in source]` |
| 5 | `event_occurrence_reason_code` | `text` | Reason for designating a specific event (trading halt, administrative instrument, etc.) to an instrument or a product |
| 6 | `event_start_date` | `text` | Starting date of an event |
| 7 | `event_end_date` | `text` | Ending date of an event |

### 2.8 Drv Product Event (MsgType MJ)

#### `drv_product_events`
- **Mục đích:** Derivative product events
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Derivative product events.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 3 | `event_kind_code` | `text` | Event code for such as trading halt, low liquidation and so forth. Code '91' (Trading Halt for Repo) is only used in Gateway Repo trading system, not the Terminal Repo trading system 01: Trading Halt 04: Liquidation … `[truncated in source]` |
| 4 | `event_occurrence_reason_code` | `text` | Reason for designating a specific event (trading halt, administrative instrument, etc.) to an instrument or a product |
| 5 | `event_start_date` | `text` | Starting date of an event |
| 6 | `event_end_date` | `text` | Ending date of an event |

### 2.9 Index Constituents Information (MsgType ML)

#### `index_constituents_informations`
- **Mục đích:** Index basket constituents, used for index display and analysis
- **Nguồn:** MDDS FIX (realtime) — 10 cột
- **Mô tả docx:** Index basket constituents, used for index display and analysis.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `market_index_class` | `text` | Market code of an index 1: HoSE 2: HNX 3: Composite (HoSE + HNX) 4. UPX |
| 4 | `indexes_type_code` | `text` | Industry Index Code for example 001: Composite index 002: VNALLshare index 100: VN30 index The indices in Message M2 (Investor per Industry) must be 1. have a industry index classification code of 01(Composite Index) or … `[truncated in source]` |
| 5 | `currency` | `text` | Currency code on ISO 4217 VND: Vietnamese Dong USD: US Dollar EUR: Euro |
| 6 | `idx_name` | `text` | Index Name |
| 7 | `idx_english_name` | `text` | Index English Name |
| 8 | `total_msg_no` | `bigint` | 1. Disclosure : Total message number of messages for a discosure when the length of text is over the size 2. Index Constituents Information : Total number of contituents for an index |
| 9 | `current_msg_no` | `bigint` | 1. Disclosure : Current message number of messages for a disclosure when the length of text is over the size 2. Index Constituents Information : Current sequence number of contituents for an index |
| 10 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |

### 2.10 Price (MsgType X)

#### `prices`
- **Mục đích:** Bid/Offer/Trade/Opening/High/Low Price (raw data of exchange)
- **Nguồn:** MDDS FIX (realtime) — 15 cột
- **Mô tả docx:** Matched and pending prices for price boards and charts.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `trade_date` | `text` | Indicates local date of trade refereneced in this message in YYYYMMDD format. YYYYMMDD |
| 7 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 8 | `total_volume_traded` | `bigint` | Total volume traded |
| 9 | `gross_trade_amt` | `double precision` | Gross amount traded |
| 10 | `sell_tot_order_qty` | `bigint` | Total quantity of remaining orders in ask side |
| 11 | `buy_tot_order_qty` | `bigint` | Total quantity of remaining orders in bid side |
| 12 | `sell_valid_order_cnt` | `bigint` | Valid count of orders in ask side |
| 13 | `buy_valid_order_cnt` | `bigint` | Valid count of orders in bid side |
| 14 | `md_entry` | `jsonb` | Market data entries of the NoMDEntries repeating group (JSON) |
| 15 | `created_date` | `timestamptz` | Record creation time (bổ sung từ UAT — không có trong docx nguồn). |

### 2.11 Price Recovery (incl. Bond, Block Trade) (MsgType W)

#### `price_recoveries`
- **Mục đích:** Resent price state, used to recover after message loss
- **Nguồn:** MDDS FIX (realtime) — 20 cột
- **Mô tả docx:** Resent price state, used to recover after message loss.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `open_price` | `double precision` | The first price during that day |
| 7 | `trade_session_high_price` | `double precision` | Highest price during that day |
| 8 | `trade_session_low_price` | `double precision` | Lowest price during that day |
| 9 | `symbol_close_info_price` | `double precision` | The last execution price of that day. If there is no execution it is replaced with the reference price, and if no reference price is given then it will be 0 (zero) |
| 10 | `open_price_yield` | `double precision` | Yield rate for opening price |
| 11 | `trade_session_high_price_yield` | `double precision` | Yield rate for high price |
| 12 | `trade_session_low_price_yield` | `double precision` | Yield rate for low price |
| 13 | `close_price_yield` | `double precision` | Final yield of a bond calculated using the closing price of that day |
| 14 | `total_volume_traded` | `bigint` | Total volume traded |
| 15 | `gross_trade_amt` | `double precision` | Gross amount traded |
| 16 | `sell_tot_order_qty` | `bigint` | Total quantity of remaining orders in ask side |
| 17 | `buy_tot_order_qty` | `bigint` | Total quantity of remaining orders in bid side |
| 18 | `sell_valid_order_cnt` | `bigint` | Valid count of orders in ask side |
| 19 | `buy_valid_order_cnt` | `bigint` | Valid count of orders in bid side |
| 20 | `md_entry` | `jsonb` | Market data entries of the NoMDEntries repeating group (JSON) |

### 2.12 Index (MsgType M1)

#### `indices`
- **Mục đích:** Index values, breadth and liquidity
- **Nguồn:** MDDS FIX (realtime) — 22 cột
- **Mô tả docx:** Index values, breadth and liquidity.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 4 | `market_index_class` | `text` | Market code of an index 1: HoSE 2: HNX 3: Composite (HoSE + HNX) 4. UPX |
| 5 | `indexes_type_code` | `text` | Industry Index Code for example 001: Composite index 002: VNALLshare index 100: VN30 index The indices in Message M2 (Investor per Industry) must be 1. have a industry index classification code of 01(Composite Index) or … `[truncated in source]` |
| 6 | `currency` | `text` | Currency code on ISO 4217 VND: Vietnamese Dong USD: US Dollar EUR: Euro |
| 7 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 8 | `value_indexes` | `double precision` | Value of the index calculated |
| 9 | `total_volume_traded` | `bigint` | Total volume traded |
| 10 | `gross_trade_amt` | `double precision` | Gross amount traded |
| 11 | `continuous_trading_accumulative_trading_volume` | `bigint` | Accumulative trading volume of boards in continuous trading method |
| 12 | `continuous_trading_accumulative_trading_value` | `double precision` | Accumulative trading value of boards in continuous trading method |
| 13 | `block_trading_accumulative_trading_volume` | `bigint` | Accumulative trading volume of boards in block trading method |
| 14 | `block_trading_accumulative_trading_value` | `double precision` | Accumulative trading value of boards in block trading method |
| 15 | `fluctuation_upper_limit_issue_count` | `bigint` | Number of security of which price is upper limit |
| 16 | `fluctuation_up_issue_count` | `bigint` | Number of security of which price is increasing |
| 17 | `fluctuation_steadiness_issue_count` | `bigint` | Number of security of which price is not changed |
| 18 | `fluctuation_down_issue_count` | `bigint` | Number of security of which price is decreasing |
| 19 | `fluctuation_lower_limit_issue_count` | `bigint` | Number of security of which price is lower limit |
| 20 | `fluctuation_down_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is decresing or lower limit |
| 21 | `fluctuation_steadiness_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is not changed |
| 22 | `fluctuation_up_issue_volume` | `bigint` | Sum of trading volumes of issues of which price is incresing or upper limit |

### 2.13 Investor per Industry (incl. Bond, Derivatives) (MsgType M2)

#### `investor_per_industries`
- **Mục đích:** Trading by investor type and industry, used for money flow analysis
- **Nguồn:** MDDS FIX (realtime) — 13 cột
- **Mô tả docx:** Trading by investor type and industry, used for money flow analysis.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 4 | `market_index_class` | `text` | Market code of an index 1: HoSE 2: HNX 3: Composite (HoSE + HNX) 4. UPX |
| 5 | `indexes_type_code` | `text` | Industry Index Code for example 001: Composite index 002: VNALLshare index 100: VN30 index The indices in Message M2 (Investor per Industry) must be 1. have a industry index classification code of 01(Composite Index) or … `[truncated in source]` |
| 6 | `currency` | `text` | Currency code on ISO 4217 VND: Vietnamese Dong USD: US Dollar EUR: Euro |
| 7 | `invest_code` | `text` | This field indicates which category the owner of a given order or quote belongs to. This field is validated against AccountType field as below: - If AccountType is Customer (1), any value is permitted for this field. - … `[truncated in source]` |
| 8 | `sell_volume` | `bigint` | Trading volume in sell side |
| 9 | `sell_traded_amount` | `double precision` | Trading value in ask side |
| 10 | `buy_volume` | `bigint` | Trading volume in buy side |
| 11 | `buy_traded_amount` | `double precision` | Trading value in bid side |
| 12 | `bond_classification_code` | `text` | T-bills, T-Bonds, Note of the central bank, State mortgage bonds and so on. ## If CFI has a function to classify above, this item is needless |
| 13 | `security_group_id` | `text` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |

### 2.14 Investor per Symbol (MsgType M3)

#### `investor_per_symbols`
- **Mục đích:** Trading by investor type and symbol, used for money flow analysis
- **Nguồn:** MDDS FIX (realtime) — 8 cột
- **Mô tả docx:** Trading by investor type and symbol, used for money flow analysis.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `invest_code` | `text` | This field indicates which category the owner of a given order or quote belongs to. This field is validated against AccountType field as below: - If AccountType is Customer (1), any value is permitted for this field. - … `[truncated in source]` |
| 5 | `sell_volume` | `bigint` | Trading volume in sell side |
| 6 | `sell_traded_amount` | `double precision` | Trading value in ask side |
| 7 | `buy_volume` | `bigint` | Trading volume in buy side |
| 8 | `buy_traded_amount` | `double precision` | Trading value in bid side |

### 2.15 Top N Members per Symbol (MsgType M4)

#### `top_n_members_per_symbols`
- **Mục đích:** Top buying and selling members per symbol
- **Nguồn:** MDDS FIX (realtime) — 12 cột
- **Mô tả docx:** Top buying and selling members per symbol.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `total_number_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 5 | `sell_rank_seq` | `bigint` | Sequence of rank in sell side |
| 6 | `sell_member_no` | `text` | Member ID in sell side |
| 7 | `sell_volume` | `bigint` | Trading volume in sell side |
| 8 | `sell_traded_amount` | `double precision` | Trading value in ask side |
| 9 | `buy_rank_seq` | `bigint` | Sequence of rank in buy side |
| 10 | `buy_member_no` | `text` | Member ID in buy side |
| 11 | `buy_volume` | `bigint` | Trading volume in buy side |
| 12 | `buy_traded_amount` | `double precision` | Trading value in bid side |

### 2.16 Open Interest (MsgType MA)

#### `open_interests`
- **Mục đích:** Derivative open interest and settlement price
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Derivative open interest and settlement price.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `trade_date` | `text` | Indicates local date of trade refereneced in this message in YYYYMMDD format. YYYYMMDD |
| 5 | `open_interest_qty` | `bigint` | Open interest quantity |
| 6 | `settlement_price` | `double precision` | Settlement price. It will be the reference price of tomorrow of a future instrument when it has any trade since its listing |

### 2.17 Deem Trade Price (MsgType ME)

#### `deem_trade_prices`
- **Mục đích:** Expected matched price and quantity during call auctions
- **Nguồn:** MDDS FIX (realtime) — 7 cột
- **Mô tả docx:** Expected matched price and quantity during call auctions.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `expected_trade_price` | `double precision` | Deemed trading price |
| 6 | `expected_trade_qty` | `bigint` | Expected matched quantity |
| 7 | `expected_trade_yield` | `double precision` | Yield of deemed trading price |

### 2.18 Foreigner Order Limit (MsgType MF)

#### `foreigner_order_limits`
- **Mục đích:** Foreign ownership limit and remaining room
- **Nguồn:** MDDS FIX (realtime) — 5 cột
- **Mô tả docx:** Foreign ownership limit and remaining room.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `foreigner_buy_possible_qty` | `bigint` | Maximum number of shares allocated for foreign investors to buy. It is well known as "Total Room" |
| 5 | `foreigner_order_limit_qty` | `bigint` | Number of shares available for investors to buy at that time. It is well-known as “Current Room”. Current Room = Total Room – Foreigner Holding Shares |

#### `foreigner_order_limit_snapshot`
- **Mục đích:** Latest foreign room
- **Nguồn:** MDDS FIX (realtime) — 5 cột
- **Mô tả docx:** Latest foreign room.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `foreigner_buy_possible_qty` | `bigint` | Maximum number of shares allocated for foreign investors to buy. It is well known as "Total Room" |
| 5 | `foreigner_order_limit_qty` | `bigint` | Number of shares available for investors to buy at that time. It is well-known as “Current Room”. Current Room = Total Room – Foreigner Holding Shares |

### 2.19 Random End (MsgType MW)

#### `random_ends`
- **Mục đích:** Random end of call auctions and tentative execution price
- **Nguồn:** MDDS FIX (realtime) — 14 cột
- **Mô tả docx:** Random end of call auctions and tentative execution price.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 6 | `random_end_apply_classification` | `text` | Value of type code for applying or releasing random end 1: Opening call auction session RE set 2: Opening call auction session RE release 3: Closing single price auction session RE set 4: Closing single price auction … `[truncated in source]` |
| 7 | `random_end_tentative_execution_price` | `double precision` | Tentative price of the execution in the call auction when the random end is applied |
| 8 | `random_end_estimated_highest_price` | `double precision` | Estimated highest price in the call auction when the random end is applied |
| 9 | `random_end_estimated_highest_price_disparate_ratio` | `double precision` | Disparate ration between estimated the highest price and tentative price in a call auction |
| 10 | `random_end_estimated_lowest_price` | `double precision` | Estimated lowest price in the call auction when the random end is applied |
| 11 | `random_end_estimated_lowest_price_disparate_ratio` | `double precision` | Disparate ration between estimated the lowest price and tentative price in a call auction |
| 12 | `latest_price` | `double precision` | Price of the latest execution before the call auction |
| 13 | `latest_price_disparate_ratio` | `double precision` | Disparate ration between the latest execution price and tentative price in a call auction |
| 14 | `random_end_release_time` | `text` | Time of releasing the random end HHmmSSsss |

### 2.20 Price Limit Expansion (MsgType MX)

#### `price_limit_expansions`
- **Mục đích:** Price limit expansion notices
- **Nguồn:** MDDS FIX (realtime) — 9 cột
- **Mô tả docx:** Price limit expansion notices.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 6 | `high_limit_price` | `double precision` | Available high limit price for the tradig day |
| 7 | `low_limit_price` | `double precision` | Available low limit price for the tradig day |
| 8 | `ple_upper_limit_step` | `bigint` | Final step number of PLE in the upper side actually triggered intraday |
| 9 | `ple_lower_limit_step` | `bigint` | Final step number of PLE in the lower side actually triggered intraday |

### 2.21 ETF iNav (MsgType MM)

#### `et_fi_navs`
- **Mục đích:** ETF indicative NAV (iNAV), compared with market price
- **Nguồn:** MDDS FIX (realtime) — 5 cột
- **Mô tả docx:** ETF indicative NAV (iNAV), compared with market price.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 5 | `i_nav_value` | `double precision` | Indicative Net Asset Value |

### 2.22 ETF iIndex (MsgType MN)

#### `et_fi_indices`
- **Mục đích:** ETF reference index value
- **Nguồn:** MDDS FIX (realtime) — 5 cột
- **Mô tả docx:** ETF reference index value.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 5 | `value_indexes` | `double precision` | Value of the index calculated |

### 2.23 ETF TrackingError (MsgType MO)

#### `etf_tracking_errors`
- **Mục đích:** ETF tracking error
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** ETF tracking error.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 4 | `trade_date` | `text` | Indicates local date of trade refereneced in this message in YYYYMMDD format. YYYYMMDD |
| 5 | `tracking_error` | `double precision` | Value of tracking error calculated |
| 6 | `disparate_ratio` | `double precision` | Value of disparate ratio for the tracking error which is calculated by closing price of the ETF - NAV |

### 2.24 Top N Symbols with Trading Quantity (MsgType MP)

#### `top_n_symbols_with_trading_quantities`
- **Mục đích:** Symbol ranking by trading quantity
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Symbol ranking by trading quantity.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `total_number_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 4 | `rank` | `bigint` | Sequential rank for 'Top N' statistics |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `md_entry_size` | `bigint` | Size (or quantity) for an entry of market data |

### 2.25 Top N Symbols with Current Price (MsgType MQ)

#### `top_n_symbols_with_current_prices`
- **Mục đích:** Symbol ranking by current price
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Symbol ranking by current price.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `total_number_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 4 | `rank` | `bigint` | Sequential rank for 'Top N' statistics |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `md_entry_price` | `double precision` | Price for an entry of market data |

### 2.26 Top N Symbols with High Ratio of Price (MsgType MR)

#### `top_n_symbols_with_high_ratio_of_prices`
- **Mục đích:** Symbols with the highest price change ratio
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Symbols with the highest price change ratio.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `total_number_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 4 | `rank` | `bigint` | Sequential rank for 'Top N' statistics |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `price_fluctuation_ratio` | `double precision` | Fluctuation ratio of the current price compared to the price of the previous day for a symbol |

### 2.27 Top N Symbols with Low Ratio of Price (MsgType MS)

#### `top_n_symbols_with_low_ratio_of_prices`
- **Mục đích:** Symbols with the lowest price change ratio
- **Nguồn:** MDDS FIX (realtime) — 6 cột
- **Mô tả docx:** Symbols with the lowest price change ratio.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `total_number_reports` | `bigint` | Entire number of messages for issue information transmission or for a set of statistics results |
| 4 | `rank` | `bigint` | Sequential rank for 'Top N' statistics |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `price_fluctuation_ratio` | `double precision` | Fluctuation ratio of the current price compared to the price of the previous day for a symbol |

### 2.28 Trading Result of Foreign Investors (MsgType MT)

#### `trading_result_of_foreign_investors`
- **Mục đích:** Foreign investor buying and selling
- **Nguồn:** MDDS FIX (realtime) — 15 cột
- **Mô tả docx:** Foreign investor buying and selling.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 7 | `foreign_investor_type_code` | `text` | Indicates whether a given order or quote is owned by foreigner. 00 Domestic(default) 10 Foreginer |
| 8 | `sell_volume` | `bigint` | Trading volume in sell side |
| 9 | `sell_traded_amount` | `double precision` | Trading value in ask side |
| 10 | `buy_volume` | `bigint` | Trading volume in buy side |
| 11 | `buy_traded_amount` | `double precision` | Trading value in bid side |
| 12 | `total_sell_volume` | `bigint` | Total trading volume in sell side |
| 13 | `total_sell_traded_amount` | `double precision` | Total trading value in ask side |
| 14 | `total_buy_volume` | `bigint` | Total trading volume in buy side |
| 15 | `total_buy_traded_amount` | `double precision` | Total trading value in bid side |

#### `trading_result_of_foreign_investor_snapshot`
- **Mục đích:** Latest foreign investor trading result
- **Nguồn:** MDDS FIX (realtime) — 15 cột
- **Mô tả docx:** Latest foreign investor trading result.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 4 | `trading_session_id` | `text` | Trading Session 01 = GT Order Load 10 = Opening Call Auction 11 = Opening Call Auction Extension 20 = Call Auction after Halt 21 = Call Auction after Halt Extension 30 = Closing Call Auction 40 = Continuous Auction 50 = … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |
| 7 | `foreign_investor_type_code` | `text` | Indicates whether a given order or quote is owned by foreigner. 00 Domestic(default) 10 Foreginer |
| 8 | `sell_volume` | `bigint` | Trading volume in sell side |
| 9 | `sell_traded_amount` | `double precision` | Trading value in ask side |
| 10 | `buy_volume` | `bigint` | Trading volume in buy side |
| 11 | `buy_traded_amount` | `double precision` | Trading value in bid side |
| 12 | `total_sell_volume` | `bigint` | Total trading volume in sell side |
| 13 | `total_sell_traded_amount` | `double precision` | Total trading value in ask side |
| 14 | `total_buy_volume` | `bigint` | Total trading volume in buy side |
| 15 | `total_buy_traded_amount` | `double precision` | Total trading value in bid side |

### 2.29 Disclosure (MsgType MU)

#### `disclosures`
- **Mục đích:** Exchange disclosures shown to users
- **Nguồn:** MDDS FIX (realtime) — 15 cột
- **Mô tả docx:** Exchange disclosures shown to users.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 3 | `security_exchange` | `text` | The unique ID assigned by Exchange HO: HoSE HX: HNX |
| 4 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 5 | `symbol_name` | `text` | Instrument name |
| 6 | `disclosure_id` | `text` | Unique ID of a disclosure |
| 7 | `total_msg_no` | `bigint` | 1. Disclosure : Total message number of messages for a discosure when the length of text is over the size 2. Index Constituents Information : Total number of contituents for an index |
| 8 | `current_msg_no` | `bigint` | 1. Disclosure : Current message number of messages for a disclosure when the length of text is over the size 2. Index Constituents Information : Current sequence number of contituents for an index |
| 9 | `language_category` | `text` | Value of type code for the language of the body text 1: Vietnamese 2: English |
| 10 | `data_category` | `text` | Whether the distributed data is on batch or in realtime 1: Batch 2: Realtime |
| 11 | `public_information_date` | `text` | Date of the publication occured YYYYMMDD |
| 12 | `transmission_date` | `text` | Date of the transmission occured YYYYMMDD |
| 13 | `process_type` | `text` | Whether the distributed data is in normal or the revision version or to be deleted 1: Normal 2: Revision 3: Deleted |
| 14 | `headline` | `text` | TEXT Format |
| 15 | `body` | `text` | Disclosure body text (bổ sung từ UAT — không có trong docx nguồn). |

### 2.30 Time Stamp (Polling) (MsgType MV)

#### `timestamps`
- **Mục đích:** Polling time signal, used to check connectivity and latency
- **Nguồn:** MDDS FIX (realtime) — 2 cột
- **Mô tả docx:** Polling time signal, used to check connectivity and latency.

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `sending_time` | `timestamptz` | Time the message was sent by the Exchange |
| 2 | `transact_time` | `text` | Time of execution/order creation HHmmSSsss : Normal Case |

