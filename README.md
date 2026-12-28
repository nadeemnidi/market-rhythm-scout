# Market Rhythm Scout

A TanStack Start + React + TypeScript crypto market dashboard. Exchange access is public and read-only; the app does not place orders.

## Run and verify

```sh
bun install
bun run dev
bun run typecheck
bun run test
bun run build
```

- Run a real-data, read-only 3-day replay smoke check for BTCUSDT, ETHUSDT, and SOLUSDT with `bun run smoke:confirmed`. GitHub Actions also runs this as a separate non-blocking job; it checks candle, funding, mark-price, OI, independent-venue coverage, and that the replay engine evaluates historical bars.

## Current data and alert behavior

- Binance USD-M `exchangeInfo` supplies the dynamic TRADING USDT PERPETUAL universe. The browser scans it in bounded rotating batches, not all symbols simultaneously.
- Indicators, structure checks, signals, and backtests exclude the currently forming candle. Missing or stale required data fails closed.
- The Backtest page now includes a separate CONFIRMED-only historical replay for the live multi-timeframe scanner (5m/15m/1h/4h candles, historical funding/OI, and independent OKX/Bybit 15m evidence). The legacy single-timeframe score-engine backtest remains available but is **not** equivalent to that scanner and its results must not be attributed to it.
- CONFIRMED replay PnL includes historical funding cashflows using Binance settlement mark prices. Funding events on the exit candle are excluded because OHLC replay cannot determine the exact intrabar exit time. Funding/OI and cross-venue history gaps remain UNCONFIRMED; public history is capped at 30 days.
- OKX USDT swaps and Bybit USDT linear perpetuals are independent confirmation adapters. Adapter availability or fixture tests alone do not prove a successful live cross-check.
- Browser market alerts require an explicit `CONFIRMED` status, LONG/SHORT direction, completed trigger-candle timestamp, and break level. Permission-test notifications are not market alerts.
- The Scanner and optional external Monitor pages need an active supported browser context for notifications. Closing the browser is not a reliable alert path.
- CoinGlass, Coinalyze, TradingView, Bookmap, TradingLite, and Telegram remain unconnected/disabled as shown in Settings.

## Scheduled cloud scanner (Modal)

A Modal worker implementation is included in `cloud/`, but it is **not active until you deploy it to your Modal workspace**. It reuses the existing TypeScript `scanSymbol()` and `evaluateConfirmed()` logic rather than maintaining a second copy of the strategy.

### Deploy

From the repository root, with the Modal CLI authenticated:

```sh
python -m modal deploy cloud/modal_worker.py
```

The app runs one scheduled batch every minute, scanning 40 symbols in a rotating, quote-volume-ranked Binance USDT perpetual universe. With roughly 520 listed contracts, one full rotation takes about 13 minutes. It fetches 5m/15m/1h/4h closed candles, and only requests OI and independent venue evidence for candidates that pass the initial strategy gates. Binance, OKX and Bybit access is public and read-only; no exchange API key is needed.

Modal stores the scan cursor, recent confirmed signal cards (up to 200), and health state in a named Modal Dict. The deployed `monitor_api` exposes both `/health` and `/signals` on the same URL. Copy that endpoint's base URL from the Modal deploy output into **Settings → Monitor URL** in the dashboard. The Monitor page polls the endpoints every 15 seconds.

### Important limits

- Deployment is a separate action; adding these files to GitHub does not start a cloud worker. Do not report the scanner as live until Modal shows the scheduled app running and its `/health` endpoint reports fresh data.
- A 40-symbol batch per minute is a rotating scan, not a simultaneous scan of every coin. At the current approximate universe size, a symbol is revisited around every 13 minutes; this is not ideal for very fast scalping and must be evaluated before relying on alerts.
- The worker emits only explicit `CONFIRMED` LONG/SHORT results. Missing/stale Binance data, derivatives, or independent venue evidence fails closed. It does not place trades or guarantee profitable signals.
- Browser notifications still require the dashboard to be open and permission granted. Modal scanning itself continues independently of the browser.
- Modal Dict entries expire after seven days without access; the scheduled worker and monitor polling keep the state active. This is a lightweight signal cache, not a substitute for a long-term trading journal/database.
- No Telegram credentials are configured by this worker. It does not send Telegram messages.
- Modal usage is subject to the workspace's current compute credits and limits. No payment method is added by this code; check the Modal dashboard before deploying if free-credit usage is a hard constraint.
