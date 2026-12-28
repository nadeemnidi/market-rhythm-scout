import type { Candle } from "@/lib/types";

const HOUR_MS = 60 * 60 * 1_000;
const THREE_HOURS_MS = 3 * HOUR_MS;

/**
 * Aggregate UTC-aligned 1h candles into complete 3h candles.
 * Incomplete groups, duplicate hours, and gaps are discarded to avoid
 * manufacturing H3 bars from partial history.
 */
export function aggregateUtcH3(hourly: Candle[]): Candle[] {
  const sorted = [...hourly].sort((a, b) => a.time - b.time);
  const groups = new Map<number, Candle[]>();

  for (const candle of sorted) {
    if (!Number.isFinite(candle.time) || candle.time % HOUR_MS !== 0) continue;
    const bucket = Math.floor(candle.time / THREE_HOURS_MS) * THREE_HOURS_MS;
    const group = groups.get(bucket) ?? [];
    group.push(candle);
    groups.set(bucket, group);
  }

  const result: Candle[] = [];
  for (const [bucket, group] of groups) {
    if (group.length !== 3) continue;
    const [first, second, third] = group;
    if (
      first.time !== bucket ||
      second.time !== bucket + HOUR_MS ||
      third.time !== bucket + 2 * HOUR_MS
    ) continue;

    result.push({
      time: bucket,
      open: first.open,
      high: Math.max(first.high, second.high, third.high),
      low: Math.min(first.low, second.low, third.low),
      close: third.close,
      volume: first.volume + second.volume + third.volume,
      ...(first.quoteVolume !== undefined &&
      second.quoteVolume !== undefined &&
      third.quoteVolume !== undefined
        ? { quoteVolume: first.quoteVolume + second.quoteVolume + third.quoteVolume }
        : {}),
      ...(first.takerBuyVolume !== undefined &&
      second.takerBuyVolume !== undefined &&
      third.takerBuyVolume !== undefined
        ? { takerBuyVolume: first.takerBuyVolume + second.takerBuyVolume + third.takerBuyVolume }
        : {}),
      ...(third.closeTime !== undefined ? { closeTime: third.closeTime } : {}),
    });
  }

  return result.sort((a, b) => a.time - b.time);
}
