/**
 * Closed-candle filtering and feed freshness.
 *
 * Exchanges return the currently forming candle as the last kline. Its close is
 * just the latest trade and repaints, so every indicator, structure detector,
 * signal and backtest decision must use `closedOnly()` output only.
 */
import type { Candle, Timeframe } from "@/lib/types";
import { TIMEFRAME_MINUTES } from "@/lib/types";

export type FeedState = "LIVE" | "STALE" | "UNAVAILABLE" | "DEMO";

export function timeframeMs(tf: Timeframe): number {
  return TIMEFRAME_MINUTES[tf] * 60_000;
}

export function candleCloseTime(c: Candle, tf: Timeframe): number {
  return c.closeTime ?? c.time + timeframeMs(tf) - 1;
}

/** Drop any candle whose close time is not yet in the past. */
export function closedOnly(candles: Candle[], tf: Timeframe, now = Date.now()): Candle[] {
  return candles.filter((c) => candleCloseTime(c, tf) < now);
}

/** Grace after a candle's scheduled close before the feed counts as stale. */
export const FRESHNESS_GRACE_MS = 90_000;

export interface FeedHealth {
  state: FeedState;
  /** Close time of the newest closed candle (source timestamp). */
  lastClosedAt: number | null;
  ageMs: number | null;
  detail: string;
}

/**
 * LIVE only when the newest closed candle is the most recent one that could
 * have closed (within grace) and there are enough candles. Otherwise fail closed.
 */
export function feedHealth(opts: {
  candles: Candle[] | null;
  tf: Timeframe;
  now?: number;
  isDemo?: boolean;
  error?: string | null;
  minCandles?: number;
}): FeedHealth {
  const { tf, now = Date.now(), isDemo = false, error = null, minCandles = 60 } = opts;
  if (error) return { state: "UNAVAILABLE", lastClosedAt: null, ageMs: null, detail: error };
  const candles = opts.candles;
  if (!candles || candles.length === 0)
    return { state: "UNAVAILABLE", lastClosedAt: null, ageMs: null, detail: "no closed candles" };
  const last = candles[candles.length - 1]!;
  const lastClosedAt = candleCloseTime(last, tf);
  const ageMs = now - lastClosedAt;
  if (isDemo) return { state: "DEMO", lastClosedAt, ageMs, detail: "synthetic demo candles" };
  if (candles.length < minCandles)
    return { state: "UNAVAILABLE", lastClosedAt, ageMs, detail: `only ${candles.length} closed candles (<${minCandles})` };
  if (ageMs > timeframeMs(tf) + FRESHNESS_GRACE_MS)
    return { state: "STALE", lastClosedAt, ageMs, detail: `last closed ${tf} candle is ${Math.round(ageMs / 1000)}s old` };
  // Gaps inside the series are partial data.
  const step = timeframeMs(tf);
  for (let i = Math.max(1, candles.length - minCandles); i < candles.length; i++) {
    if (candles[i]!.time - candles[i - 1]!.time !== step)
      return { state: "UNAVAILABLE", lastClosedAt, ageMs, detail: "gap in candle series (partial data)" };
  }
  return { state: "LIVE", lastClosedAt, ageMs, detail: "fresh closed candles" };
}
