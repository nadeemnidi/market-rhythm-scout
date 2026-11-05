/**
 * Order-flow PROXY built from Binance USD-M `aggTrade` events.
 *
 * Honest limitations (also surfaced in the UI):
 * - Uses the taker side of aggregated trades only ("m" = buyer is maker → sell
 *   aggressor). It is NOT order-book depth, NOT a footprint chart and cannot
 *   see hidden/iceberg liquidity or cancelled orders.
 * - Only covers trades observed since the worker (re)connected; gaps during a
 *   reconnect are not back-filled.
 * - Delta is a description of recent aggressor imbalance, not a prediction.
 */

export interface AggTradeEvent {
  /** Trade time, epoch ms. */
  time: number;
  price: number;
  quantity: number;
  /** Binance field `m`: true when the buyer was the maker (i.e. a market SELL). */
  buyerIsMaker: boolean;
}

export interface OrderFlowSnapshot {
  windowMs: number;
  trades: number;
  buyVolume: number;
  sellVolume: number;
  /** buyVolume - sellVolume (base asset units). */
  delta: number;
  /** delta / total volume, -1..1. null if no volume. */
  deltaRatio: number | null;
  /** Quote-volume (USDT) traded in the window. */
  quoteVolume: number;
  /** "buy" / "sell" / "balanced" aggressor bias using `biasThreshold`. */
  bias: "buy" | "sell" | "balanced";
  coverageStartedAt: number | null;
}

export const ORDER_FLOW_LIMITATIONS =
  "Order-flow is a proxy from aggregated taker trades (aggTrade). It is not order-book depth or footprint data, misses hidden liquidity, and only covers trades seen since the monitor last connected.";

export class OrderFlowTracker {
  private trades: AggTradeEvent[] = [];
  private startedAt: number | null = null;

  constructor(
    readonly windowMs = 5 * 60_000,
    readonly biasThreshold = 0.1,
  ) {}

  add(t: AggTradeEvent): void {
    if (this.startedAt === null) this.startedAt = t.time;
    this.trades.push(t);
    this.prune(t.time);
  }

  /** Called on reconnect: coverage restarts so stale delta is not reported as continuous. */
  reset(): void {
    this.trades = [];
    this.startedAt = null;
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    let i = 0;
    while (i < this.trades.length) {
      const t = this.trades[i];
      if (!t || t.time >= cutoff) break;
      i++;
    }
    if (i > 0) this.trades.splice(0, i);
  }

  snapshot(now = Date.now()): OrderFlowSnapshot {
    this.prune(now);
    return summarizeTrades(this.trades, this.windowMs, this.biasThreshold, this.startedAt);
  }
}

export function summarizeTrades(
  trades: AggTradeEvent[],
  windowMs: number,
  biasThreshold = 0.1,
  coverageStartedAt: number | null = null,
): OrderFlowSnapshot {
  let buy = 0;
  let sell = 0;
  let quote = 0;
  for (const t of trades) {
    if (t.buyerIsMaker) sell += t.quantity;
    else buy += t.quantity;
    quote += t.quantity * t.price;
  }
  const total = buy + sell;
  const delta = buy - sell;
  const ratio = total > 0 ? delta / total : null;
  const bias =
    ratio === null ? "balanced" : ratio >= biasThreshold ? "buy" : ratio <= -biasThreshold ? "sell" : "balanced";
  return {
    windowMs,
    trades: trades.length,
    buyVolume: buy,
    sellVolume: sell,
    delta,
    deltaRatio: ratio,
    quoteVolume: quote,
    bias,
    coverageStartedAt,
  };
}

/** Parse a raw Binance aggTrade payload. Returns null for malformed input. */
export function parseAggTrade(raw: unknown): AggTradeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const price = Number(r["p"]);
  const qty = Number(r["q"]);
  const time = Number(r["T"]);
  if (!Number.isFinite(price) || !Number.isFinite(qty) || !Number.isFinite(time)) return null;
  return { time, price, quantity: qty, buyerIsMaker: r["m"] === true };
}
