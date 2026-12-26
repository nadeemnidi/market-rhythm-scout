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

## Current data and alert behavior

- Binance USD-M `exchangeInfo` supplies the dynamic TRADING USDT PERPETUAL universe. The browser scans it in bounded rotating batches, not all symbols simultaneously.
- Indicators, structure checks, signals, and backtests exclude the currently forming candle. Missing or stale required data fails closed.
- The current Backtest page uses the legacy single-timeframe score engine. It is **not** a historical replay of the CONFIRMED-only sweep/displacement/BOS/retest scanner or its multi-timeframe, derivatives, and cross-venue gates; its performance must not be attributed to the live confirmed scanner.
- OKX USDT swaps and Bybit USDT linear perpetuals are independent confirmation adapters. Adapter availability or fixture tests alone do not prove a successful live cross-check.
- Browser market alerts require an explicit `CONFIRMED` status, LONG/SHORT direction, completed trigger-candle timestamp, and break level. Permission-test notifications are not market alerts.
- The Scanner and optional external Monitor pages need an active supported browser context for notifications. Closing the browser is not a reliable alert path.
- CoinGlass, Coinalyze, TradingView, Bookmap, TradingLite, and Telegram remain unconnected/disabled as shown in Settings.

## 24/7 scanning status and prerequisites

**A server-side scheduled scanner is not implemented or connected.** The TanStack server entry handles requests, but this project has no connected database, cron scheduler, durable signal-event store, or always-on worker. The `/monitor` page only displays self-reported `/health` and `/signals` responses from an optional external URL; no worker is bundled.

Before claiming 24/7 monitoring, connect either a supported persistent backend with scheduled jobs and durable storage, or provision an external always-on VPS/container runtime. Then implement:

1. A scheduled job that discovers the Binance universe, scans with bounded concurrency and request-weight budgets, and uses the same `closedOnly()` and `evaluateConfirmed()` gates as the browser.
2. A durable `signal_events` store with a unique key on symbol, direction, timeframe, trigger-candle time, and break level. Insert only CONFIRMED events and suppress duplicates at the database boundary.
3. A health store containing last scheduled run, last successful run, last market timestamp, per-venue freshness/errors, and scheduler lag. The UI must mark old health data STALE rather than treating a reachable endpoint as healthy.
4. Read-only health/signal endpoints and UI polling. Public exchange endpoints need no API credentials. Any future private provider credentials must be server-side secrets, never browser environment variables.
5. End-to-end tests on the deployed scheduler, restart recovery, duplicate delivery, stale/missing venue data, and browser permission behavior before enabling production claims.

No paid resource, exchange credential, deployment, or publish step is required for the current browser-based scanner.
