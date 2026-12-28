# Experimental strategy: session-overlap range (research only)

## Status
Specification and validation gate only. This is **not** a confirmed transcription of the trader's complete method and must not produce live alerts or orders.

## Evidence available
The shared transcript is partial and machine-transcribed. It mentions CPI/NFP, a higher timeframe that may be H4 or H3, range behaviour, and a session-overlap period. The later action-item summary adds a claim about watching the next H4/H3 open, but that summary is an AI interpretation, not the original audio. Exact session timezone, range boundaries, entry trigger, stop, target, and invalidation are unknown.

## Safe implementation boundary
1. Keep this experiment isolated from `evaluateConfirmed()`, the live scanner, alerts, and existing backtests.
2. Do not infer entries from the incomplete transcript. The first implementation stage should only calculate and display candidate range context.
3. Build H3 candles by aggregating three consecutive UTC 1H candles. Reject incomplete groups; never use a forming H3 candle. H4 should use the exchange's closed 4H candles.
4. Treat session-overlap windows as configurable UTC intervals with explicit daylight-saving handling. Do not hard-code a local session time until the trader's intended market and timezone are verified.
5. Mark CPI/NFP event windows separately. Do not claim a news edge from the speaker's performance claims.

## Required data and replay rules
- Use historical closed Binance USD-M candles only; decisions are point-in-time and may not see future candles.
- Record data source, symbol, interval, requested range, candle count, gaps, and UTC coverage.
- Enter only after an explicit, separately approved trigger is specified. Fill at the next candle open, not the signal candle close.
- Model taker/maker fees, slippage, funding where available, and conservative stop-first ordering if stop and target occur in one candle.
- Report trades, win rate, net return, profit factor, expectancy, max drawdown, fees, funding, exposure, and missing-data coverage.
- Compare H3 vs H4 and LONG vs SHORT on the same symbols and dates. Include out-of-sample periods and avoid tuning on the final test segment.
- If required data is unavailable (including Binance HTTP 451/403), label the run BLOCKED/INCOMPLETE. Never substitute demo/current data or fabricate metrics.

## Acceptance criteria before live use
- Original full audio/transcript or independently verified exact rules.
- Unit tests for H3 aggregation, closed-candle filtering, session boundaries, DST, and no-lookahead behaviour.
- Successful real-data replay with documented coverage and costs.
- Positive out-of-sample expectancy and acceptable drawdown across more than one liquid contract; results must be reproducible.
- Explicit human review. Passing a backtest does not guarantee future performance.

## Current blocker
The hosted CI environment has previously returned HTTP 451 from Binance USD-M and HTTP 403 from Bybit. Until a network permitted to fetch the required historical Binance candles is available, performance testing cannot be honestly completed.
