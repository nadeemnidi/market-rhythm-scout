# Milestone 1 — confirmed-only scanner
- [x] A Binance exchangeInfo universe + weight-aware scheduler with 429/418 backoff
- [x] B Closed-candle filtering, freshness states, fail-closed
- [x] C Binance derivatives evidence (premiumIndex, OI, OI hist, taker-buy)
- [x] D Structure detectors (sweep, displacement, BOS/CHoCH, FVG, retest)
- [x] E OKX SWAP + Bybit linear adapters and cross-check
- [x] F Confirmed-signal output in scanner/detail
- [x] G Browser alerts only for new confirmed; Telegram NOT CONNECTED
- [x] H Disabled CoinGlass/Coinalyze adapters, source health labels
- [ ] I Tests + verify (CI added; execution still pending)
- [ ] Later: server sender for Telegram, CoinGlass/Coinalyze keys, TradingView webhook (needs Cloud + secret), 24/7 worker (VPS)

# Safety and live-validation pass
- [ ] Make legacy Monitor notifications CONFIRMED-only with delivery/dedupe regression tests
- [ ] Validate OKX and Bybit public BTC 15m adapters against the same closed candle
- [ ] Add Bybit parsing/mapping edge-case tests
- [ ] Verify typecheck, all tests, production build, and every notification call site
- [x] Fix cross-exchange gate: one healthy independent venue is sufficient; optional adapter failure no longer blocks a valid peer
- [x] Add regression coverage for one-venue success and zero-venue failure
- [ ] Build a multi-timeframe historical replay of the CONFIRMED-only strategy; legacy score-based backtest is explicitly labelled as non-equivalent
- [ ] 24/7 scheduled scanner: blocked until a persistent backend, cron, and durable event store are connected
