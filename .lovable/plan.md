# Backtest V2 Analytics

## Git branch: read this before approving

- Lovable writes only to the project's one **synced branch**. That is the repository's default branch (usually `main`) unless someone changed it in Project settings → Git → branch picker.
- I can't see the Git connection or which branch is selected, and I can't change the branch. So from here I can't confirm that edits will go to `feature/backtest-v2-analytics`.
- Lovable **can** target that branch, but only after you (or an editor) select `feature/backtest-v2-analytics` in Project settings → Git. The branch has to already exist in the repository.
- Do not approve this plan until the branch picker shows `feature/backtest-v2-analytics`. If it still shows `main`, implementing would write to main. In that case, reject the plan or tell me to stop, and I won't make any edits.

## What V1 does now (from the code)

- `runBacktest` loops over bars after a 210-bar warmup, inside the selected From/To dates.
- It fills entries at the next bar's open, with slippage. The stop is checked before the target in each bar. The target is `targetsR[1]`, and a trade times out after 48 bars.
- Fees are charged on both sides. Position size is based on the risk you set.
- When a trade opens, the loop jumps straight to `exitIndex + 1`. Bars while the trade is open are never checked for signals, so skipped signals are not counted anywhere today.
- The page loads candles once (`closedOnly`, limit 1000) and runs BOTH, LONG_ONLY and SHORT_ONLY on that same array, checked with a fingerprint.

## Rule for V2

V1 stays exactly as it is: the trades, equity, metrics, fingerprint and the three direction comparisons. All V2 analytics are pure functions that only read V1 output or the same candle array. A regression test runs V1 before and after the change and requires identical results.

## 1. Monthly performance table
- `monthlyBreakdown(trades, startingEquity)` groups trades by the UTC month of their **exit time**.
- For each month it shows trades, wins, win rate, net PnL, and return %. Return % is PnL divided by the equity at the start of that month, rebuilt from the order of trades.
- Profit factor uses the same formula as V1. With zero losses it shows ∞, or 0 if there were no wins either.
- The table appears for whichever direction is selected.

## 2. Date coverage and candle gaps
- `analyzeCoverage(candles, timeframe, from, to)` shows the requested range next to the range the loaded data actually covers.
- It also shows the tested range after the 210-bar warmup. Missing time at the start or end is flagged in plain words, for example "data starts 23 days after requested From".
- A gap is any step between candles larger than one timeframe interval. Each gap is listed with its start, end and number of missing candles.
- It shows expected vs actual candle counts, coverage %, and whether the 1000-candle limit cut off the requested range.

## 3. Skipped signals while a position is open
- New optional output from the engine: `skipped: { LONG, SHORT, events[] }`.
- While a trade is open, the engine checks the signal on bars from i+1 to exitIndex, using only candles up to each bar, as now. A signal that passes the direction filter is recorded as `reason: "position_open"`, along with the open trade's entry time.
- This is counted only. It never changes `i`, the trades or equity. The regression test enforces that.
- Each direction gets a count, and there is a list of reasons you can expand.

## 4. Out-of-sample split by time
- Setting: training share (default 70%). The tested bars are split by time at a cut-off.
- **Training** and **Unseen test** periods are each evaluated with a separate V1 run on `candles.slice(0, cut-off)`. The unseen test run uses all candles but starts its From date at the cut-off, so warmup comes only from earlier data.
- Trades from the training period that are still open past the cut-off are cut off by the slice, so no future data is used to close them. The unseen test run skips signals before the cut-off.
- Nothing is tuned on the training period. This is a stability check only, labeled "simulated, not a forecast". Each period shows the same metrics side by side for BOTH, LONG and SHORT.

## 5. Reliability warnings
- `reliabilityWarnings(result)` returns machine-readable codes with plain explanations:
  - fewer than 30 trades: warning; fewer than 10: strong warning
  - profit factor below 1.0 (losing) or below 1.2 (weak)
  - profit factor ∞ with few trades
  - the unseen test period much worse than training
  - coverage below 90%, gaps found, or DEMO data
- These appear as badges above the results and never hide the numbers.

## Not included
No live trading, no automatic orders, no changes to the strategy, publishing or deploying.

## Technical details
- New file `src/lib/backtest/analytics.ts` holds the monthly breakdown, coverage, reliability and split helpers. `index.ts` gets the optional skip counter, which is additive.
- New UI sections in `src/routes/backtest.tsx`: Coverage, Monthly, Skipped signals, Out-of-sample, Reliability, plus a training-share input.
- Tests in `src/lib/__tests__/backtest-analytics.test.ts`:
  - V1 output is identical with or without the analytics
  - monthly totals add up to the overall totals
  - gaps are found on a 1h fixture with a missing 3h stretch
  - skip counts on a fixture where a position is open
  - the split has no overlap and never reads candles past the cut-off
  - each warning threshold fires where it should
- Then run the typecheck, vitest and build.
