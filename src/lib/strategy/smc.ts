/**
 * Completed-candle structure detectors. Inputs MUST be closed candles only
 * (see closedOnly). Every detector uses candle closes for breaks — a wick
 * through a level is never treated as a break.
 */
import type { Candle, SwingPoint } from "@/lib/types";
import { findSwings } from "./structure";

export type Side = "bull" | "bear";

export interface Sweep {
  side: Side; // bull = swept a low then closed back above
  index: number;
  level: number;
  extreme: number;
}

/**
 * Liquidity sweep: candle trades beyond a prior confirmed swing (wick) but
 * CLOSES back inside. Swing must be confirmed (index + lookback < i).
 */
export function detectSweeps(candles: Candle[], swings: SwingPoint[], lookback = 3): Sweep[] {
  const out: Sweep[] = [];
  // Swings are returned chronologically. Advance two cursors instead of
  // allocating/filtering the entire swing list for every candle.
  const lows = swings.filter((s) => s.kind === "low");
  const highs = swings.filter((s) => s.kind === "high");
  let lowCursor = 0;
  let highCursor = 0;
  let lastLow: SwingPoint | undefined;
  let lastHigh: SwingPoint | undefined;

  for (let i = 1; i < candles.length; i++) {
    while (lowCursor < lows.length && lows[lowCursor]!.index + lookback < i) {
      lastLow = lows[lowCursor]!;
      lowCursor++;
    }
    while (highCursor < highs.length && highs[highCursor]!.index + lookback < i) {
      lastHigh = highs[highCursor]!;
      highCursor++;
    }
    const c = candles[i]!;
    if (lastLow && c.low < lastLow.price && c.close > lastLow.price)
      out.push({ side: "bull", index: i, level: lastLow.price, extreme: c.low });
    if (lastHigh && c.high > lastHigh.price && c.close < lastHigh.price)
      out.push({ side: "bear", index: i, level: lastHigh.price, extreme: c.high });
  }
  return out;
}

/** Displacement: body ≥ mult × ATR and body ≥ 60% of range. Returns side or null. */
export function displacementSide(c: Candle, atrValue: number | null, mult = 1.2): Side | null {
  if (atrValue === null || atrValue <= 0) return null;
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low;
  if (range <= 0 || body < mult * atrValue || body / range < 0.6) return null;
  return c.close > c.open ? "bull" : "bear";
}

export interface StructureBreak {
  kind: "BOS" | "CHoCH";
  side: Side;
  index: number;
  level: number;
  swingIndex: number;
}

/**
 * Close-based structure breaks. BOS = break in the direction of the prior
 * break; CHoCH = first break against it. Each swing can be broken once.
 */
export function detectStructureBreaks(candles: Candle[], swings: SwingPoint[], lookback = 3): StructureBreak[] {
  const out: StructureBreak[] = [];
  // Keep only the latest unbroken confirmed swing of each type on a stack.
  // This is equivalent to filtering + reversing the complete swing list on
  // every candle, but advances each swing only once.
  const highs: SwingPoint[] = [];
  const lows: SwingPoint[] = [];
  let swingCursor = 0;
  let lastSide: Side | null = null;

  for (let i = 1; i < candles.length; i++) {
    while (swingCursor < swings.length && swings[swingCursor]!.index + lookback < i) {
      const swing = swings[swingCursor]!;
      (swing.kind === "high" ? highs : lows).push(swing);
      swingCursor++;
    }
    const c = candles[i]!;
    const prev = candles[i - 1]!;
    const high = highs[highs.length - 1];
    const low = lows[lows.length - 1];
    let br: StructureBreak | null = null;
    if (high && c.close > high.price && prev.close <= high.price)
      br = { kind: lastSide === "bear" ? "CHoCH" : "BOS", side: "bull", index: i, level: high.price, swingIndex: high.index };
    else if (low && c.close < low.price && prev.close >= low.price)
      br = { kind: lastSide === "bull" ? "CHoCH" : "BOS", side: "bear", index: i, level: low.price, swingIndex: low.index };
    if (br) {
      (br.side === "bull" ? highs : lows).pop();
      lastSide = br.side;
      out.push(br);
    }
  }
  return out;
}

export interface Fvg {
  side: Side;
  /** Index of the middle (displacement) candle. */
  index: number;
  low: number;
  high: number;
}

/** Three-candle fair value gap. */
export function detectFvgs(candles: Candle[]): Fvg[] {
  const out: Fvg[] = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2]!;
    const c = candles[i]!;
    if (a.high < c.low) out.push({ side: "bull", index: i - 1, low: a.high, high: c.low });
    if (a.low > c.high) out.push({ side: "bear", index: i - 1, low: c.high, high: a.low });
  }
  return out;
}

export interface Retest {
  index: number;
  touched: number;
  zone: [number, number];
}

/**
 * Retest & hold after a break at `breakIndex`: a later closed candle trades
 * back into the zone (level ± tol, extended by an FVG if given) and CLOSES on
 * the break side; no close back through the level in between.
 */
export function detectRetest(
  candles: Candle[],
  side: Side,
  level: number,
  breakIndex: number,
  tol: number,
  fvg?: Fvg | null,
): Retest | null {
  const zoneLo = Math.min(level - tol, fvg ? fvg.low : Infinity);
  const zoneHi = Math.max(level + tol, fvg ? fvg.high : -Infinity);
  for (let i = breakIndex + 1; i < candles.length; i++) {
    const c = candles[i]!;
    if (side === "bull") {
      if (c.close < level - tol) return null; // failed / false breakout
      if (c.low <= zoneHi && c.close > level) return { index: i, touched: c.low, zone: [zoneLo, zoneHi] };
    } else {
      if (c.close > level + tol) return null;
      if (c.high >= zoneLo && c.close < level) return { index: i, touched: c.high, zone: [zoneLo, zoneHi] };
    }
  }
  return null;
}

export interface SetupResult {
  side: Side;
  sweep: Sweep;
  displacementIndex: number;
  brk: StructureBreak;
  fvg: Fvg | null;
  retest: Retest;
  /** Trigger candle = retest/hold candle. */
  triggerIndex: number;
}

export interface SetupDiagnostics {
  sweep: Sweep | null;
  displacementIndex: number | null;
  brk: StructureBreak | null;
  fvg: Fvg | null;
  retest: Retest | null;
  setup: SetupResult | null;
  stage: "none" | "sweep" | "displacement" | "break" | "retest" | "complete";
}

/**
 * Sequence on closed candles: sweep -> displacement that produces a BOS/CHoCH
 * -> retest & hold. The trigger candle must be one of the last `freshBars`
 * closed candles and the latest close must still hold beyond the level.
 */
export function findSetup(
  candles: Candle[],
  side: Side,
  atrAt: (i: number) => number | null,
  opts: { window?: number; freshBars?: number; lookback?: number } = {},
): SetupDiagnostics {
  const { window = 40, freshBars = 2, lookback = 3 } = opts;
  const n = candles.length;
  const diag: SetupDiagnostics = { sweep: null, displacementIndex: null, brk: null, fvg: null, retest: null, setup: null, stage: "none" };
  if (n < 30) return diag;
  const swings = findSwings(candles, lookback);
  const from = n - window;
  const sweeps = detectSweeps(candles, swings, lookback).filter((s) => s.side === side && s.index >= from);
  const breaks = detectStructureBreaks(candles, swings, lookback).filter((b) => b.side === side && b.index >= from);
  const fvgs = detectFvgs(candles).filter((f) => f.side === side);
  const last = candles[n - 1]!;

  for (let si = sweeps.length - 1; si >= 0; si--) {
    const sw = sweeps[si]!;
    if (!diag.sweep) { diag.sweep = sw; diag.stage = "sweep"; }
    for (const b of breaks) {
      if (b.index <= sw.index) continue;
      // displacement candle between sweep and break (inclusive of break)
      let d: number | null = null;
      for (let k = sw.index + 1; k <= b.index; k++) {
        if (displacementSide(candles[k]!, atrAt(k)) === side) { d = k; break; }
      }
      if (d === null) continue;
      if (diag.stage === "sweep") { diag.displacementIndex = d; diag.brk = b; diag.stage = "break"; }
      const fvg = fvgs.find((f) => f.index >= sw.index && f.index <= b.index) ?? null;
      const tol = (atrAt(b.index) ?? 0) * 0.25;
      const rt = detectRetest(candles, side, b.level, b.index, tol, fvg);
      if (!rt) continue;
      diag.displacementIndex = d; diag.brk = b; diag.fvg = fvg; diag.retest = rt; diag.stage = "retest";
      const holds = side === "bull" ? last.close > b.level : last.close < b.level;
      if (rt.index >= n - freshBars && holds) {
        diag.setup = { side, sweep: sw, displacementIndex: d, brk: b, fvg, retest: rt, triggerIndex: rt.index };
        diag.stage = "complete";
        return diag;
      }
    }
  }
  return diag;
}
