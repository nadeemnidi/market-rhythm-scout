# Market Rhythm Scout — Audit and Confirmed-Signal Plan

## 1. Current architecture (from the code)
- Browser-only app: TanStack Start + React pages (Dashboard, Scanner, Signal Detail, Backtest, History, Settings, Monitor). No server functions, no database, no Cloud, no `/worker` folder, no test files.
- Settings and signal history live in browser storage only.

| Feature | Status |
|---|---|
| Binance USD-M klines `fapi/v1/klines` (REST, polled every 60s) | Real, public |
| Binance spot klines | Real, public (selectable) |
| Seeded DEMO candles | Synthetic, labelled DEMO |
| Symbol list | Fixed 12-coin list (`DEMO_SYMBOLS`), not exchangeInfo — all-perpetuals universe NOT built |
| Indicators (EMA20/50/200, RSI14, MACD, BB, ATR14, volume SMA/spike) | Real calculations |
| Swing HH/HL/LH/LL, S/R, breakout/breakdown, weighted 0-100 score, ATR SL + TP1-3 | Real calculations |
| Backtest | Real simulation on fetched candles |
| aggTrade order-flow tracker, dedupe/cooldown, reconnect backoff, Telegram text formatter | Code helpers only — not connected to any running feed |
| Monitor page | Stub: reads `/health` and `/signals` from a user-entered worker URL that does not exist |

## 2. Data freshness and reliability
- Only Binance klines are connected. Polled from the browser; scanner fetches 4 timeframes × symbols sequentially.
- Latest kline is the still-forming candle and is fed into indicators — no completed-candle filter exists. Signals can therefore repaint.
- No timestamp/freshness check, no STALE state, no rate-limit (429/418) handling; region blocks (451/403) surface as errors.
- Bybit, OKX, Coinbase, CoinGlass, Coinalyze, TradingView: not connected.

## 3. Signal logic coverage
| Item | Present? |
|---|---|
| EMA20/50, RSI, MACD, volume spike | Yes |
| Swing structure HH/HL/LH/LL, breakout | Yes (simple) |
| BOS / CHoCH, liquidity sweep, displacement, FVG, retest | No |
| Open interest, funding, liquidations | No |
| Taker buy/sell | Only unconnected aggTrade helper; kline taker-buy fields ignored |
| Order-book depth | No |
| Cross-exchange confirmation | No |
| Completed-candle + freshness gating | No |

## 4. Alerts
- Browser: permission flow works; notifications only fire for signals from the (nonexistent) worker, so effectively none fire today.
- Telegram: UI flag and formatter only; no sender, no token anywhere. Not live.

## 5. Security and failure modes
- No secrets or env references in code (good). No auth — fine while there is no private data.
- Monitor URL is user-entered and fetched from the browser (no validation).
- Missing: rate-limit budget, backoff on REST, stale-data detection, fail-closed behaviour, partial-candle exclusion, handling of delisted symbols.

## 6. Phased plan
Phase 1 — Data foundation (no credentials)
- Universe from Binance `exchangeInfo` (TRADING, USDT, PERPETUAL), cached.
- Candle model gains close time, `isClosed`, base/quote volume, taker-buy volume; drop forming candle from signal inputs.
- Freshness rules per source; statuses LIVE / DEMO / STALE / UNAVAILABLE; missing data = NO TRADE.
- Bounded request scheduler with weight budget and 429 backoff.

Phase 2 — Structure engine
- Completed-candle BOS/CHoCH, liquidity sweep, displacement (ATR-relative body), FVG, retest-of-level rule.
- Add Binance OI history, funding, kline taker buy/sell as filters.

Phase 3 — Cross-exchange confirmation (public, no keys)
- Bybit linear and OKX SWAP candles/OI/funding with instrument mapping; require agreement from at least one independent venue with fresh closed candles.

Phase 4 — Always-on backend (Lovable Cloud)
- Scheduled server job (cron route) evaluating closed candles per timeframe, storing confirmed signals in the database; browser reads them. Persistent WebSockets/order-book depth need an external VPS worker — documented, not faked.

Phase 5 — Third-party inputs (need credentials)
- CoinGlass + Coinalyze cross-check of OI/funding/liquidations.
- TradingView webhook route under `/api/public/` with shared-secret verification.
- Bookmap/TradingLite: excluded unless supported API access is confirmed (no public API assumed).

Phase 6 — Alerts
- Browser notifications for confirmed signals from the stored feed; Telegram sender on the server.

Confirmed signal = closed-candle structure + retest + all required sources fresh and agreeing; otherwise UNCONFIRMED / NO TRADE. No order execution anywhere.

## 7. Credentials needed
| Item | Needed for |
|---|---|
| CoinGlass API key (paid plan) | Phase 5 cross-check |
| Coinalyze API key (free) | Phase 5 cross-check |
| TradingView paid plan with webhooks + shared secret | Webhook ingestion |
| Telegram bot token + chat ID | Telegram alerts |
| Bookmap/TradingLite vendor API access | Only if verified |
| Optional VPS | True 24/7 WebSockets/depth |

Buildable now without credentials: Phases 1-4, browser alerts, tests.

## 8. Testing plan
- Unit: structure detectors on fixed candle fixtures; forming candle never used; stale/missing source → NO TRADE; venue mismatch → UNCONFIRMED.
- False breakouts: sweep-and-reverse fixtures must not confirm without retest.
- Backtest on closed historical candles with fees and slippage, reporting no-trade counts; labelled simulated.
- Paper trading: log confirmed signals and track outcomes forward, no execution.
- Latency: record source timestamp vs evaluation time; alert if over threshold.
- Rate limits: simulated 429 → backoff, no signals from incomplete scans.

## Technical notes
- Today's Monitor page and Telegram toggle should be relabelled "not connected" until Phase 4/6 land.
- Cron and webhook routes must verify the caller inside the handler.
