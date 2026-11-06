<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture rules
- Signals, indicators and backtests consume `closedOnly()` candles only — forming candles repaint.
- Confirmed signals go through `src/lib/strategy/confirm.ts`; missing/stale data fails closed (UNCONFIRMED/NO_TRADE), never imputed.
- All exchange REST calls go through per-venue `RequestScheduler` (weight budget + 429/418 pause) to avoid bans.
- Third-party providers (CoinGlass, Coinalyze, TradingView, Bookmap, TradingLite, Telegram) stay disabled in `src/lib/providers` until server-side credentials and verified endpoints exist.
