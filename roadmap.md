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
- [ ] Supply point-in-time historical funding/OI/OKX/Bybit evidence and wire the replay engine into the Backtest UI
- [x] Validate current branch with typecheck, tests and production build (GitHub Actions passed; replay UI/data-provider integration remains pending)
- [ ] 24/7 scheduled scanner: blocked until a persistent backend, cron, and durable event store are connected
