/**
 * Market structure: swing detection, HH/HL/LH/LL labelling and
 * support / resistance clustering derived from swing points.
 */
import type {
  Candle,
  MarketStructure,
  StructureLabel,
  SupportResistance,
  SwingPoint,
  TrendState,
} from "@/lib/types";

/** A pivot high/low confirmed by `lookback` candles on each side. */
export function findSwings(candles: Candle[], lookback = 3): SwingPoint[] {
  const swings: SwingPoint[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      const o = candles[j]!;
      if (o.high >= c.high) isHigh = false;
      if (o.low <= c.low) isLow = false;
    }
    if (isHigh) swings.push({ index: i, time: c.time, price: c.high, kind: "high" });
    else if (isLow) swings.push({ index: i, time: c.time, price: c.low, kind: "low" });
  }
  return swings;
}

export function analyzeStructure(candles: Candle[], lookback = 3): MarketStructure {
  const swings = findSwings(candles, lookback);
  const labels: StructureLabel[] = [];
  let lastHigh: number | null = null;
  let lastLow: number | null = null;

  for (const s of swings) {
    if (s.kind === "high") {
      if (lastHigh === null) labels.push("none");
      else labels.push(s.price > lastHigh ? "HH" : "LH");
      lastHigh = s.price;
    } else {
      if (lastLow === null) labels.push("none");
      else labels.push(s.price > lastLow ? "HL" : "LL");
      lastLow = s.price;
    }
  }

  const meaningful = labels.filter((l) => l !== "none");
  const recent = meaningful.slice(-4);
  const bullCount = recent.filter((l) => l === "HH" || l === "HL").length;
  const bearCount = recent.filter((l) => l === "LH" || l === "LL").length;
  let bias: TrendState = "neutral";
  if (bullCount >= 3) bias = "bullish";
  else if (bearCount >= 3) bias = "bearish";

  return {
    swings,
    labels,
    lastLabel: meaningful.length ? meaningful[meaningful.length - 1]! : "none",
    bias,
  };
}

/** Cluster swing prices into support (below price) / resistance (above price) levels. */
export function supportResistance(
  candles: Candle[],
  swings: SwingPoint[],
  tolerancePct = 0.4,
): SupportResistance {
  const price = candles[candles.length - 1]?.close ?? 0;
  const clusters: { price: number; count: number }[] = [];

  for (const s of swings) {
    const existing = clusters.find(
      (c) => (Math.abs(c.price - s.price) / s.price) * 100 <= tolerancePct,
    );
    if (existing) {
      existing.price = (existing.price * existing.count + s.price) / (existing.count + 1);
      existing.count += 1;
    } else {
      clusters.push({ price: s.price, count: 1 });
    }
  }

  const sorted = [...clusters].sort((a, b) => b.count - a.count);
  const supports = sorted
    .filter((c) => c.price < price)
    .map((c) => c.price)
    .sort((a, b) => b - a)
    .slice(0, 4);
  const resistances = sorted
    .filter((c) => c.price > price)
    .map((c) => c.price)
    .sort((a, b) => a - b)
    .slice(0, 4);

  return {
    supports,
    resistances,
    nearestSupport: supports[0] ?? null,
    nearestResistance: resistances[0] ?? null,
  };
}
