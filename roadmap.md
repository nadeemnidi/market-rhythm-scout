# Milestone 1 — confirmed-only scanner
- [x] A Binance exchangeInfo universe + weight-aware scheduler with 429/418 backoff
- [x] B Closed-candle filtering, freshness states, fail-closed
- [x] C Binance derivatives evidence (premiumIndex, OI, OI hist, taker-buy)
- [x] D Structure detectors (sweep, displacement, BOS/CHoCH, FVG, retest)
- [x] E OKX SWAP + Bybit linear adapters and cross-check
- [x] F Confirmed-signal output in scanner/detail
- [x] G Browser alerts only for new confirmed; Telegram NOT CONNECTED
- [x] H Disabled CoinGlass/Coinalyze adapters, source health labels
- [x] I Tests + verify (latest GitHub Actions run passed typecheck, tests and production build)
- [ ] Later: server sender for Telegram, CoinGlass/Coinalyze keys, TradingView webhook (needs Cloud + secret), 24/7 worker (VPS)

# Safety and live-validation pass
- [ ] Make legacy Monitor notifications CONFIRMED-only with delivery/dedupe regression tests
- [ ] Validate OKX and Bybit public BTC 15m adapters against the same closed candle
- [ ] Add Bybit parsing/mapping edge-case tests
- [ ] Verify typecheck, all tests, production build, and every notification call site
- [x] Fix cross-exchange gate: one healthy independent venue is sufficient; optional adapter failure no longer blocks a valid peer
- [x] Add regression coverage for one-venue success and zero-venue failure
- [x] Add a CONFIRMED-only replay engine that calls the same evaluateConfirmed() gate on closed 5m/15m/1h/4h candles; missing historical evidence fails closed
- [x] Add public historical downloader for Binance 5m/15m/1h/4h candles, mark-price/funding, OI, and OKX/Bybit 15m history; enforce point-in-time filtering
- [x] Wire CONFIRMED replay into Backtest UI with BOTH/LONG/SHORT comparison and missing-evidence warnings
- [x] Validate downloader + UI branch with GitHub Actions: typecheck, tests, production build all passed
- [ ] Smoke-test public exchange endpoints in a connected browser session and verify real-data coverage for multiple symbols (browser extension was unavailable during this pass)
- [x] Include historical funding cashflows in replay PnL using Binance settlement markPrice; exclude exit-candle settlements where intrabar position state is ambiguous
- [ ] 24/7 scheduled scanner: blocked until a persistent backend, cron, and durable event store are connected

- [x] Add an automated 3-symbol live-data replay smoke script and a separate non-blocking CI job. Hosted-runner test: OKX history responds (287 15m candles per 3-day window), but Binance's primary USD-M host returns HTTP 451 and alternate hosts return HTTP 202 with JSON null; Bybit returns HTTP 403. The downloader rejects null payloads, reports host failures, and keeps missing inputs fail-closed.
- [ ] Complete a real Binance-backed replay from a browser/network permitted to access Binance USD-M API. Hosted CI cannot supply Binance candles/funding/mark/OI, so no performance result is claimed.
