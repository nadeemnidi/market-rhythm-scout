# Market Rhythm Scout — read-only audit and staged upgrade plan

No source files were changed. This file is the only thing written.

## Checks run
| Command | Result |
|---|---|
| `oj typecheck -b --noEmit` | **FAIL (exit 1)**: `src/lib/backtest/analytics.ts(516,7)` `"HISTORY_CAP"` is not assignable to `ReliabilityWarningId`; `(517,7)` `"high"` is not assignable to `ReliabilityWarningSeverity` |
| `bunx vitest run` | PASS: 5 files, 73/73 tests |
| `bunx eslint src` | FAIL: 297 problems (291 errors, 6 warnings). All errors are Prettier formatting and can be fixed with `--fix`. The warnings are react-refresh notices in the shadcn UI files. No logic lint errors. |
| `bun run build` | PASS (exit 0). Vite does not typecheck, so the type error above does not block the build. |
| Live exchange calls / browser run | Not run in this audit. All runtime claims below come from reading the code. |

## Executive summary
The confirmed-only pipeline is sound in structure. It uses closed candles only, fails closed on stale or missing data, and requires derivatives data plus at least one other exchange before confirming. Alerts accept CONFIRMED signals only. The main weaknesses:
1. The R:R gate always passes.
2. "Closed candle" is decided by the browser's clock.
3. The mark/funding freshness check is weaker than it looks.
4. The backtest tests the old rule-score engine, not the confirmed strategy.
5. The type check is currently broken.

The scan covers the whole eligible universe over time, but one full cycle takes about 14 minutes, and that is only while a tab is open.

## Verified defects (prioritized)
1. **HIGH — The type check fails.** `analytics.ts:516-517`: the union types are missing `HISTORY_CAP` and `"high"`. Fix: add them to the types in `backtest/types.ts` (or map to an existing id/severity), then add a test.
2. **HIGH — The R:R gate always passes.** `confirm.ts:220-221`: `rr = settings.targetsR[1]` is a fixed config value, so `rr >= minRiskReward` is always true with defaults (2 ≥ 2). TPs are R-multiples from the entry and are never checked against opposing structure (nearest swing high/low or resistance). Fix: compute R:R from the TP2 distance to the nearest opposing liquidity, and fail when it falls below the minimum.
3. **HIGH — Closed-candle detection depends on the local clock.** `candles.ts:22-24` (`closedOnly`) and `feedHealth` use `Date.now()`. If the client clock runs ahead, the forming Binance or Bybit candle is treated as closed. OKX is safe because it uses the `confirm` flag (`venues.ts:61`). Fix: sync with Binance `/fapi/v1/time`, keep the offset, fail closed when skew exceeds ~2s, and always drop the last kline when its `closeTime ≥ serverNow`.
4. **MEDIUM — The mark/funding freshness check is weak.** `confirm.ts:243`: `premiumIndex.time` is the server's response time, so it is almost always "fresh". The check never looks at `nextFundingTime`, so a funding rate from before a settlement is not detected. Fix: also require `nextFundingTime > serverNow`, and label `lastFundingRate` as the current-period estimate.
5. **MEDIUM — Mark deviation is measured against an old price.** `confirm.ts:248`: deviation compares mark to `entry` = last 15m close, which can be up to ~15 min old plus scan latency. Fix: compare against the latest closed 5m close, and separately flag entry drift (current mark vs entry) so stale entries are blocked.
6. **MEDIUM — The OI check has guard and gap problems.** `confirm.ts:252-257`: there is no guard against `oi[0].openInterest === 0` (division by zero gives Infinity or NaN). There is no gap check on the 5m OI series. The 15-min max age is loose for 5m data. `oi_change ≥ 0` treats flat OI as participation. Fix: validate the series cadence, guard zero, and require a configurable minimum OI increase.
7. **MEDIUM — Stops fill at the stop price even through a gap.** `backtest/index.ts:171-181`: if a bar opens past the stop, the fill should be the open. Same-bar stop and target is resolved as stop first, which is conservative. Fix: `exit = dir===1 ? min(stop, c.open) : max(stop, c.open)` when the bar gaps.
8. **MEDIUM — The backtest does not test the confirmed strategy.** `backtest/index.ts:136-145` passes only the selected timeframe's context to the old `generateSignal`, so the higher-timeframe weights are missing. The confirmed SMC gate is never backtested. The UI must not imply otherwise. Fix: add a separate confirmed-strategy backtest using aligned multi-timeframe closed candles (derivatives and venue checks marked "not simulated").
9. **LOW — The scan cursor drifts when the list is re-ranked.** `confirmed-scan.ts:137,172-181`: the list is re-sorted by volume every 30 min, but the cursor index is kept, so a cycle can skip or repeat symbols. Fix: rotate over a sorted snapshot that is fixed per cycle, or track a "last scanned" time per symbol.
10. **LOW — Old results can still look current.** `confirmed-scan.ts:176-180`: earlier evaluations stay in `results` indefinitely. A CONFIRMED row can be up to one cycle (~14 min) old. Fix: expire or downgrade results older than one 15m bar in the UI.
11. **LOW — The scheduler can exceed its concurrency limit.** `scheduler.ts:74-86`: `release()` wakes a waiter that then increments `active`, and a new caller can slip in between. The budget wait also sleeps while holding a slot. Fix: hand the slot over directly.
12. **LOW — Any HTTP 400 marks a symbol invalid.** `binance-futures.ts:50`: the symbol stays excluded until the next universe refresh. Fix: check Binance error code `-1121` before marking invalid.

## Risks / unverified assumptions
- Browsers may not expose Binance's `X-MBX-USED-WEIGHT-1M` header because of CORS, which would leave only the local budget. Unverified.
- Rate limits apply per IP, so several tabs on one network share them. Each batch costs about 40 × 7 kline weight + 10 premium + OI ≈ 300/min, which is within 1200 (local) and 2400 (Binance).
- Throughput: 522 symbols / 40 per batch = 14 batches ≈ 14 min per cycle (minimum 30s interval → ~7 min). A valid setup lasts 2 × 15m bars (`smc.ts` `freshBars=2`), so each symbol is seen about twice per setup window. Detection can lag the candle close by up to 14 min.
- Bybit and OKX mapping by name ignores contract multipliers. The 1% price check is the only safety net.
- Live OKX/Bybit confirmation success is still not observed end to end.
- Derivatives data is genuinely required: missing data, stale data or a missing venue gives UNCONFIRMED (`finish`, `confirm.ts:281-297`). The quality of that evidence is the weak point (items 4–6).

## Areas checked and found OK
- The universe filter (TRADING / USDT / PERPETUAL) works.
- Freshness grace and gap detection work.
- Detectors confirm swings only with past bars and use close-based breaks; no look-ahead found.
- Wick-only breaks are rejected.
- The alert identity gate is shared and CONFIRMED-only, with 24h dedupe.
- The old scanner is separately labelled.
- Third-party providers are disabled.
- No secrets in the code; read-only public endpoints only.
- No order placement.

## Test coverage gaps
- R:R vs opposing structure.
- Clock skew and the forming candle.
- `nextFundingTime` expiry.
- OI with a zero first point or gaps.
- Mark vs 5m close.
- Bybit forming-candle handling.
- Gap-through-stop fills.
- Cursor stability when the universe is re-ranked.
- Scheduler concurrency under contention.
- 400 vs -1121.
- Expiry of old CONFIRMED results.
- A typecheck test in CI.

## Staged upgrade plan
1. **Stage 0 (safe, small):** fix the type error; run `eslint --fix` for formatting; add the missing tests.
2. **Stage 1 (signal correctness):** fix items 2–6. Each change gets a unit test that fails before the fix.
3. **Stage 2 (scanner robustness):** fix items 9–12. Show result age in the UI.
4. **Stage 3 (backtest honesty):** gap-aware stops; a separate confirmed-strategy backtest with clear "not simulated" labels. V1 numbers stay unchanged.
5. **Stage 4 (needs backend):** 24/7 scanning, Telegram, CoinGlass, Coinalyze and TradingView. These need Lovable Cloud or a VPS plus credentials. Unchanged from the roadmap.

Each stage: typecheck, the full test suite and the build. No publishing.
