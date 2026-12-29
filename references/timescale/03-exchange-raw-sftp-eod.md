# Exchange Raw — SFTP End-of-Day (10 file · 11 bảng)

> **Hub:** [timescale-schema.md](../timescale-schema.md) · **Modules:** [01-client-models-v2-v3.md](01-client-models-v2-v3.md) · [02-exchange-raw-mdds-fix.md](02-exchange-raw-mdds-fix.md)

Nguồn: `market_data_schema_raw_and_models_EN.docx` (mục 3 — *Exchange raw: SFTP files (specification v1.6)* và bảng `security_definition_internal` ở mục 2.1). File tải về sau giờ đóng cửa, cấu trúc bản ghi fixed-length. Mô tả `[truncated in source]` là phần bị cắt trong docx nguồn.

## Danh mục file SFTP → bảng
| Bảng | File | Mục đích |
| :--- | :--- | :--- |
| `change_of_contracts` | `TTSREP10009_XXXXX_YYYYMMDD.TXT` | Repo contract changes, used by securities firms to update contracts |
| `instrument_derivatives` | `TRDGES0II10_YYYYMMDD.TXT` | Full derivative instrument information for the next trading day |
| `instrument_sbrs` | `TRDGES0II20_YYYYMMDD.TXT` | Full stock, bond and repo information for the next trading day |
| `delisted_instruments` | `TRDGES0DII0_YYYYMMDD.TXT` | Delisted symbols, to be removed from the symbol list |
| `trading_schedules` | `TRDGES0BSC0_YYYYMMDD.TXT` | Session event schedule by board and product group |
| `holidays` | `TRDGES0HOL0_YYYYMMDD.TXT` | Non-trading days, used for the trading calendar |
| `market_making_contracts` | `TRDGES0MMC0_YYYYMMDD.TXT` | Market making contracts and their validity period |
| `etf_index_compositions` | `TRDGES0EIC0_YYYYMMDD.TXT` | Classification of ETF reference indices |
| `coupon_payment_dates` | `TRDGES0BCF0_YYYYMMDD.TXT` | Bond interest and principal payment schedule and amounts |
| `elw_underlying_assets` | `TRDGES0EUC0_YYYYMMDD.TXT` | Covered warrant underlying assets and weights |
| `security_definition_internal` | `TRDGES0II10_YYYYMMDD.TXT`, `TRDGES0II20_YYYYMMDD.TXT` | Build from SFTP files to sec-def message model to sync for DNSE internal service at the beginning of day. Security definitions for internal use (EOD data of symbols) |

## Định nghĩa chi tiết

### 3.1 `change_of_contracts`

- **File nguồn:** `TTSREP10009_XXXXX_YYYYMMDD.TXT`
- **Mục đích:** Repo contract changes, used by securities firms to update contracts
- **Mô tả docx:** Change of Contract (REPO), file TTSREP10009_XXXXX_YYYYMMDD.TXT.
- **Số cột:** 19

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 4 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `repo_base_symbol_code` | `text` | ISIN code of the repo collateral |
| 7 | `trade_number` | `bigint` | Trade number assigned by the matching engine |
| 8 | `first_trading_date` | `text` | First trading date YYYYMMDD |
| 9 | `second_trading_date` | `text` | Trading date of the second (repurchase) leg |
| 10 | `settlement_date` | `text` | Settlement date |
| 11 | `repo_real_period` | `bigint` | Actual repo period including holidays |
| 12 | `trade_price` | `double precision` | Matched price of the original contract |
| 13 | `trade_quantity` | `bigint` | Matched quantity of the original contract |
| 14 | `trade_value` | `double precision` | Trading value of the original contract |
| 15 | `repurchase_amount` | `double precision` | Repurchase amount of the second leg |
| 16 | `repo_contract_change_reason` | `text` | Reason for the repo contract change (1: unexpected holiday, 2: repo period change) |
| 17 | `member_number` | `text` | Member securities company number |
| 18 | `trader_id` | `text` | Trader representative ID |
| 19 | `order_id` | `text` | Order ID |

### 3.2 `instrument_derivatives`

- **File nguồn:** `TRDGES0II10_YYYYMMDD.TXT`
- **Mục đích:** Full derivative instrument information for the next trading day
- **Mô tả docx:** Instrument [D], file TRDGES0II10_YYYYMMDD.TXT.
- **Số cột:** 48

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 7 | `security_exchange` | `text` | The unique ID assigned by Exchange HO: HoSE HX: HNX |
| 8 | `product_group_id` | `text` | Product group ID |
| 9 | `symbol_short_code` | `text` | A short unique code for an instrument which is determined at exchange and used for more convenience than 12-digit instrument code (ISIN code). It may be used as a part of Repo instrument's ISIN code |
| 10 | `security_group_id` | `text` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 11 | `trading_currency_id` | `text` | Trading currency ID |
| 12 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 13 | `ticker_code` | `text` | Symbolic characters of an instrument. It might be used as ticker code (a.k.a. trading code, local code, stock code, bond code and so forth) |
| 14 | `symbol_name` | `text` | Instrument name |
| 15 | `symbol_abbreviation` | `text` | Symbol abbreviated name |
| 16 | `symbol_english_name` | `text` | Instrument English name |
| 17 | `symbol_english_abbreviation` | `text` | Symbol abbreviated English name |
| 18 | `listing_date` | `text` | Listing date of a derivative product or an instrument YYYYMMDD |
| 19 | `trading_currency_iso_code` | `text` | Trading currency ISO code |
| 20 | `settlement_multiplier` | `double precision` | Settlement multiplier |
| 21 | `price_integer_subpart_valid_cipher` | `bigint` | Number of valid digits in the integer part of the price |
| 22 | `price_decimal_subpart_valid_cipher` | `bigint` | Number of valid digits in the decimal part of the price |
| 23 | `closing_price` | `double precision` | Closing price |
| 24 | `closing_price_type_code` | `text` | Closing price type |
| 25 | `first_trading_date` | `text` | First trading date YYYYMMDD |
| 26 | `reference_price` | `double precision` | Reference price of a given instrument. Price limit is determined based on this price. |
| 27 | `upper_limit_price` | `double precision` | Upper limit price |
| 28 | `lower_limit_price` | `double precision` | Lower limit price |
| 29 | `market_making_possible` | `boolean` | Whether market making is allowed (Y/N) |
| 30 | `halt` | `boolean` | Whether trading is halted (Y/N) |
| 31 | `liquidation_trading` | `boolean` | Whether in liquidation trading (Y/N) |
| 32 | `underlying_id` | `text` | Underlying asset ID |
| 33 | `expiration_month` | `text` | Expiration month |
| 34 | `last_trading_date` | `text` | Last trading date |
| 35 | `expiration_date` | `text` | Expiration date |
| 36 | `final_settlement_date` | `text` | Final settlement date |
| 37 | `last_settlement_method_code` | `text` | Final settlement method |
| 38 | `exercise_type_code` | `text` | Exercise type |
| 39 | `adjustment_type_code` | `text` | Adjustment type |
| 40 | `underlying_symbol_code` | `text` | Underlying symbol code |
| 41 | `remain_days` | `bigint` | Remaining days |
| 42 | `settlement_price` | `double precision` | Settlement price. It will be the reference price of tomorrow of a future instrument when it has any trade since its listing |
| 43 | `rights_type_code` | `text` | Rights type |
| 44 | `atm_type_code` | `text` | At-the-money classification |
| 45 | `exercise_price` | `double precision` | Exercise price |
| 46 | `spread_composition_code` | `text` | Spread composition code |
| 47 | `spread_composition_code_1` | `text` | First symbol of the spread |
| 48 | `spread_composition_code_2` | `text` | Second symbol of the spread |

### 3.3 `instrument_sbrs`

- **File nguồn:** `TRDGES0II20_YYYYMMDD.TXT`
- **Mục đích:** Full stock, bond and repo information for the next trading day
- **Mô tả docx:** Instrument [S/B/R], file TRDGES0II20_YYYYMMDD.TXT.
- **Số cột:** 82

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 7 | `security_exchange` | `text` | The unique ID assigned by Exchange HO: HoSE HX: HNX |
| 8 | `product_group_id` | `text` | Product group ID |
| 9 | `symbol_short_code` | `text` | A short unique code for an instrument which is determined at exchange and used for more convenience than 12-digit instrument code (ISIN code). It may be used as a part of Repo instrument's ISIN code |
| 10 | `security_group_id` | `text` | Security group ID (Stock, Investment Trust, Futures, Option, etc.) |
| 11 | `trading_currency_id` | `text` | Trading currency ID |
| 12 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 13 | `ticker_code` | `text` | Symbolic characters of an instrument. It might be used as ticker code (a.k.a. trading code, local code, stock code, bond code and so forth) |
| 14 | `symbol_name` | `text` | Instrument name |
| 15 | `symbol_abbreviation` | `text` | Symbol abbreviated name |
| 16 | `symbol_english_name` | `text` | Instrument English name |
| 17 | `symbol_english_abbreviation` | `text` | Symbol abbreviated English name |
| 18 | `listing_date` | `text` | Listing date of a derivative product or an instrument YYYYMMDD |
| 19 | `trading_currency_iso_code` | `text` | Trading currency ISO code |
| 20 | `price_integer_subpart_valid_cipher` | `bigint` | Number of valid digits in the integer part of the price |
| 21 | `price_decimal_subpart_valid_cipher` | `bigint` | Number of valid digits in the decimal part of the price |
| 22 | `closing_price` | `double precision` | Closing price |
| 23 | `closing_price_type_code` | `text` | Closing price type |
| 24 | `first_trading_date` | `text` | First trading date YYYYMMDD |
| 25 | `vwap` | `double precision` | Volume weighted average price |
| 26 | `reference_price` | `double precision` | Reference price of a given instrument. Price limit is determined based on this price. |
| 27 | `upper_limit_price` | `double precision` | Upper limit price |
| 28 | `lower_limit_price` | `double precision` | Lower limit price |
| 29 | `market_making_possible` | `boolean` | Whether market making is allowed (Y/N) |
| 30 | `halt` | `boolean` | Whether trading is halted (Y/N) |
| 31 | `liquidation_trading` | `boolean` | Whether in liquidation trading (Y/N) |
| 32 | `par_value` | `double precision` | Par value |
| 33 | `issued_date` | `text` | Issue date |
| 34 | `listed_shares` | `bigint` | Number of listed stocks |
| 35 | `delisted_date` | `text` | Delisting date |
| 36 | `stock_kind_code` | `text` | Stock kind |
| 37 | `price_change_type_code` | `text` | Price adjustment type |
| 38 | `off_type_code` | `text` | Ex-rights type |
| 39 | `target_stock_symbol_code` | `text` | Target stock of the convertible security |
| 40 | `valuation_price` | `double precision` | Valuation price |
| 41 | `lowest_order_price` | `double precision` | Lowest order price |
| 42 | `highest_order_price` | `double precision` | Highest order price |
| 43 | `redemption_date` | `text` | Redemption date |
| 44 | `bond_classification_code` | `text` | T-bills, T-Bonds, Note of the central bank, State mortgage bonds and so on. ## If CFI has a function to classify above, this item is needless |
| 45 | `issuer_id` | `text` | Issuer ID |
| 46 | `sector_type_code` | `text` | Market segment code to classify instruments by such as credit, trading volume, market capitalization and so on Codes P: Premier S: Standard A: Alternative |
| 47 | `closing_price_yield` | `double precision` | Yield at closing price |
| 48 | `coupon_rate` | `double precision` | Rate of return of a bond. Coupon Rate = Annual Interest Payments / Par Value |
| 49 | `coupon_payment_method_code` | `text` | Coupon payment method |
| 50 | `interest_payment_calculation_months` | `bigint` | Months used for interest calculation |
| 51 | `discount_rate_bond` | `boolean` | Whether it is a discount bond (Y/N) |
| 52 | `first_interest_payment_date` | `text` | First interest payment date |
| 53 | `interest_payment_type_code` | `text` | Interest pre-payment or post-payment type |
| 54 | `ex_interest_date` | `text` | Ex-interest date |
| 55 | `accrued_interest` | `double precision` | Accrued interest |
| 56 | `index_calculation_institution_code` | `text` | Index calculation institution |
| 57 | `index_market_classification_id` | `text` | Index market classification |
| 58 | `index_sequence` | `text` | Index sequence |
| 59 | `index_leverage_inverse_type_code` | `text` | Leverage or inverse index type |
| 60 | `last_settlement_method_code` | `text` | Final settlement method |
| 61 | `last_trading_date` | `text` | Last trading date |
| 62 | `rights_type_code` | `text` | Rights type |
| 63 | `exercise_price` | `double precision` | Exercise price |
| 64 | `issuing_market_participant_number` | `text` | Issuing market participant number |
| 65 | `elw_conversion_ratio` | `double precision` | Covered warrant conversion ratio |
| 66 | `elw_payment_agent_name` | `text` | Covered warrant payment agent |
| 67 | `elw_payment_date` | `text` | Covered warrant payment date |
| 68 | `subscription_rights_delisting_date` | `text` | Delisting date of subscription rights |
| 69 | `annual_base_days` | `bigint` | Day-count base per year |
| 70 | `repo_base_symbol_code` | `text` | ISIN code of the repo collateral |
| 71 | `repo_period` | `bigint` | Repo period |
| 72 | `repo_real_period` | `bigint` | Actual repo period including holidays |
| 73 | `repo_haircut_ratio` | `double precision` | Repo haircut ratio |
| 74 | `market_value_price` | `double precision` | Market value price |
| 75 | `settlement_date` | `text` | Settlement date |
| 76 | `foreign_buy_side_possible_quantity` | `bigint` | Quantity still available for foreign buying |
| 77 | `foreigner_holding_shares` | `bigint` | Shares held by foreign investors |
| 78 | `foreigner_order_limit_quantity` | `bigint` | Number of shares available for investors to buy at that time. It is well-known as “Current Room”. Current Room = Total Room – Foreigner Holding Shares |
| 79 | `symbol_administrative_status_code` | `text` | Administrative status of the symbol |
| 80 | `symbol_trading_method_status_code` | `text` | Codes to identify trading method type of a specific symbol NRM: Normal SNE: Special Trading for Non-Execution SLS: Special Trading after Long Suspension NWN: New Listing with Normal Price Limit NWE: New Listing with … `[truncated in source]` |
| 81 | `symbol_trading_sanction_status_code` | `text` | Trading sanction status of the symbol |
| 82 | `representative_symbol_code` | `text` | Representative symbol code (bổ sung từ UAT — không có trong docx nguồn). |

### 3.4 `delisted_instruments`

- **File nguồn:** `TRDGES0DII0_YYYYMMDD.TXT`
- **Mục đích:** Delisted symbols, to be removed from the symbol list
- **Mô tả docx:** Delisted Instrument, file TRDGES0DII0_YYYYMMDD.TXT.
- **Số cột:** 12

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `product_id` | `text` | Product is a layer or unit to define or manage rules of trading, clearing and settlement, instrument creating, calculating statistics, etc. Product ID is assigned to Product ID created by combination of exchange, … `[truncated in source]` |
| 7 | `symbol_short_code` | `text` | A short unique code for an instrument which is determined at exchange and used for more convenience than 12-digit instrument code (ISIN code). It may be used as a part of Repo instrument's ISIN code |
| 8 | `symbol_name` | `text` | Instrument name |
| 9 | `symbol_abbreviation` | `text` | Symbol abbreviated name |
| 10 | `symbol_english_name` | `text` | Instrument English name |
| 11 | `symbol_english_abbreviation` | `text` | Symbol abbreviated English name |
| 12 | `listing_date` | `text` | Listing date of a derivative product or an instrument YYYYMMDD |

### 3.5 `trading_schedules`

- **File nguồn:** `TRDGES0BSC0_YYYYMMDD.TXT`
- **Mục đích:** Session event schedule by board and product group
- **Mô tả docx:** Trading Schedule, file TRDGES0BSC0_YYYYMMDD.TXT.
- **Số cột:** 8

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `product_group_id` | `text` | Product group ID |
| 6 | `board_id` | `text` | Unique identifier to a Board where a given instrument is traded G1 : Main G2 : Pre open G3 : Post closing G4 : Odd lot G7 : Buy-in G8 : Sell-out T1 : Negotiation (regular) T4 : Negotiation (regular for Odd lot) T2 : … `[truncated in source]` |
| 7 | `board_event_id` | `text` | Board event ID |
| 8 | `board_event_start_time` | `text` | Board event start time |

### 3.6 `holidays`

- **File nguồn:** `TRDGES0HOL0_YYYYMMDD.TXT`
- **Mục đích:** Non-trading days, used for the trading calendar
- **Mô tả docx:** Holiday, file TRDGES0HOL0_YYYYMMDD.TXT.
- **Số cột:** 7

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `business_calendar_day_id` | `text` | Business calendar ID |
| 5 | `holiday_date` | `text` | Holiday date |
| 6 | `holiday_name` | `text` | Holiday name |
| 7 | `holiday_type_code` | `text` | Holiday type |

### 3.7 `market_making_contracts`

- **File nguồn:** `TRDGES0MMC0_YYYYMMDD.TXT`
- **Mục đích:** Market making contracts and their validity period
- **Mô tả docx:** Market Making Contract, file TRDGES0MMC0_YYYYMMDD.TXT.
- **Số cột:** 9

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `market_making_contract_code` | `text` | Market making contract code |
| 6 | `member_id` | `text` | Member ID |
| 7 | `market_making_starting_date` | `text` | Market making start date |
| 8 | `market_making_ending_date` | `text` | Market making end date |
| 9 | `market_making_permission_direction_code` | `text` | Permitted market making direction |

### 3.8 `etf_index_compositions`

- **File nguồn:** `TRDGES0EIC0_YYYYMMDD.TXT`
- **Mục đích:** Classification of ETF reference indices
- **Mô tả docx:** ETF Index Composition, file TRDGES0EIC0_YYYYMMDD.TXT.
- **Số cột:** 13

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `index_calculation_institution_code` | `text` | Index calculation institution |
| 5 | `index_market_classification_id` | `text` | Index market classification |
| 6 | `index_sequence` | `text` | Index sequence |
| 7 | `index_leverage_inverse_type_code` | `text` | Leverage or inverse index type |
| 8 | `index_name` | `text` | Index name |
| 9 | `index_english_name` | `text` | Index English name |
| 10 | `index_asset_classification_id_1` | `text` | Index asset classification, level 1 |
| 11 | `index_asset_classification_id_2` | `text` | Index asset classification, level 2 |
| 12 | `market_index_class` | `text` | Market code of an index 1: HoSE 2: HNX 3: Composite (HoSE + HNX) 4. UPX |
| 13 | `index_type_code` | `text` | Index type |

### 3.9 `coupon_payment_dates`

- **File nguồn:** `TRDGES0BCF0_YYYYMMDD.TXT`
- **Mục đích:** Bond interest and principal payment schedule and amounts
- **Mô tả docx:** Coupon Payment Date, file TRDGES0BCF0_YYYYMMDD.TXT.
- **Số cột:** 11

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `interest_payment_date` | `text` | Scheduled interest payment date |
| 7 | `real_interest_payment_date` | `text` | Actual interest payment date |
| 8 | `ex_interest_date` | `text` | Ex-interest date |
| 9 | `interest_payment_amount` | `double precision` | Interest payment amount |
| 10 | `principal_payment_amount` | `double precision` | Principal repayment amount |
| 11 | `coupon_rate` | `double precision` | Rate of return of a bond. Coupon Rate = Annual Interest Payments / Par Value |

### 3.10 `elw_underlying_assets`

- **File nguồn:** `TRDGES0EUC0_YYYYMMDD.TXT`
- **Mục đích:** Covered warrant underlying assets and weights
- **Mô tả docx:** ELW Underlying Assets, file TRDGES0EUC0_YYYYMMDD.TXT.
- **Số cột:** 10

| # | Column | Type | Description |
| ---: | :--- | :--- | :--- |
| 1 | `transaction_code` | `text` | Code identifying the data type of the file |
| 2 | `sequence_number` | `bigint` | Record sequence number, starting from 1 |
| 3 | `business_date` | `text` | Business date |
| 4 | `market_id` | `text` | ID for identifying the market <Hochiminh Exchange> - STO: HoSE Stock Market - BDO: HoSE Bond Market - RPO: HoSE Repo Market <Hanoi Exchange> - STX: HNX Listed Stock Market - BDX: HNX Government Bond Market - DVX: HNX … `[truncated in source]` |
| 5 | `symbol` | `text` | The unique code of an issue (a.k.a. instrument or symbol). Generally it is ISIN code but in case of Repo market it is defined as the exchange staffs want |
| 6 | `market_index_class` | `text` | Market code of an index 1: HoSE 2: HNX 3: Composite (HoSE + HNX) 4. UPX |
| 7 | `industry_index_code` | `text` | Industry index code |
| 8 | `composition_symbol_market_id` | `text` | Market ID of the underlying component |
| 9 | `composition_symbol_code` | `text` | Underlying component symbol |
| 10 | `underlying_asset_composition_ratio` | `double precision` | Weight of the underlying component |

### `security_definition_internal` (dựng từ SFTP — bảng nằm ở mục 2.1 docx)

- **File nguồn:** `TRDGES0II10_YYYYMMDD.TXT` (Instrument [D]) + `TRDGES0II20_YYYYMMDD.TXT` (Instrument [S/B/R])
- **Mục đích:** Build từ SFTP file sang sec-def message model để sync cho dịch vụ nội bộ DNSE đầu ngày (EOD data of symbols).
- **Mô tả docx:** Security definitions for internal use.
- **Số cột:** 48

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

