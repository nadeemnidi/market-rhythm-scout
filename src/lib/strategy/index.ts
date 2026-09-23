/**
 * Rule-based signal engine.
 *
 * Everything here is deterministic arithmetic over candles. There is no model,
 * no prediction and no probability: the output `score` is a weighted count of
 * which rules passed, normalised to 0-100. It must never be presented as an
 * accuracy or win-probability figure.
 */
import { at, atr, computeSnapshot, ema, macd, rsi } from "@/lib/indicators";
import { analyzeStructure, supportResistance } from "./structure";
import type {
  Candle,
  DataSourceId,
  EngineSettings,
  RuleResult,
  Signal,
  SignalDirection,
  SignalLevels,
  Timeframe,
  TimeframeContext,
  TrendState,
} from "@/lib/types";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/types";

export { analyzeStructure, findSwings, supportResistance } from "./structure";

export type TimeframeContexts = Partial<Record<Timeframe, TimeframeContext>>;

/** Minimum candles needed before a timeframe is considered usable. */
export const MIN_CANDLES = 60;

function trendFrom(
  close: number,
  ema20: number | null,
  ema50: number | null,
  ema200: number | null,
): TrendState {
  if (ema20 === null || ema50 === null) return "neutral";
  const bull = ema20 > ema50 && close > ema20 && (ema200 === null || close > ema200);
  const bear = ema20 < ema50 && close < ema20 && (ema200 === null || close < ema200);
  if (bull) return "bullish";
  if (bear) return "bearish";
  return "neutral";
}

function momentumFrom(rsiValue: number | null, hist: number | null): TrendState {
  if (rsiValue === null || hist === null) return "neutral";
  if (rsiValue > 52 && hist > 0) return "bullish";
  if (rsiValue < 48 && hist < 0) return "bearish";
  return "neutral";
}

/** Breakout = close above the highest high of the prior `lookback` candles. */
function detectBreakout(candles: Candle[], lookback = 20): "breakout" | "breakdown" | "none" {
  const n = candles.length;
  if (n < lookback + 2) return "none";
  const last = candles[n - 1]!;
  const prior = candles.slice(n - 1 - lookback, n - 1);
  const hh = Math.max(...prior.map((c) => c.high));
  const ll = Math.min(...prior.map((c) => c.low));
  if (last.close > hh) return "breakout";
  if (last.close < ll) return "breakdown";
  return "none";
}

export function buildTimeframeContext(
  timeframe: Timeframe,
  candles: Candle[],
  settings: EngineSettings = DEFAULT_ENGINE_SETTINGS,
): TimeframeContext {
  const snapshot = computeSnapshot(candles);
  const structure = analyzeStructure(candles);
  const levels = supportResistance(candles, structure.swings);
  const warnings: string[] = [];

  if (candles.length < MIN_CANDLES) {
    warnings.push(`insufficient_candles_${timeframe}`);
  }
  if (snapshot.atrPct !== null && snapshot.atrPct < settings.minAtrPct) {
    warnings.push(`volatility_too_low_${timeframe}`);
  }
  if (snapshot.atrPct !== null && snapshot.atrPct > settings.maxAtrPct) {
    warnings.push(`volatility_too_high_${timeframe}`);
  }
  if (snapshot.atr14 === null || snapshot.ema50 === null) {
    warnings.push(`indicators_incomplete_${timeframe}`);
  }

  return {
    timeframe,
    candles,
    snapshot,
    trend: trendFrom(snapshot.close, snapshot.ema20, snapshot.ema50, snapshot.ema200),
    momentum: momentumFrom(snapshot.rsi14, snapshot.macdHistogram),
    structure,
    levels,
    breakout: detectBreakout(candles),
    volumeSpike:
      snapshot.volumeRatio !== null && snapshot.volumeRatio >= settings.volumeSpikeRatio,
    warnings,
  };
}

/** True when the fast MACD line crossed its signal line within the last 3 bars. */
export function macdCrossedUp(candles: Candle[], within = 3): boolean {
  const closes = candles.map((c) => c.close);
  const { histogram } = macd(closes);
  const n = histogram.length;
  for (let i = Math.max(1, n - within); i < n; i++) {
    const prev = at(histogram, i - 1);
    const cur = at(histogram, i);
    if (prev !== null && cur !== null && prev <= 0 && cur > 0) return true;
  }
  return false;
}

export function macdCrossedDown(candles: Candle[], within = 3): boolean {
  const closes = candles.map((c) => c.close);
  const { histogram } = macd(closes);
  const n = histogram.length;
  for (let i = Math.max(1, n - within); i < n; i++) {
    const prev = at(histogram, i - 1);
    const cur = at(histogram, i);
    if (prev !== null && cur !== null && prev >= 0 && cur < 0) return true;
  }
  return false;
}

interface TriggerResult {
  fired: boolean;
  detail: string;
}

function evaluateTrigger(ctx: TimeframeContext, side: "LONG" | "SHORT"): TriggerResult {
  const reclaimed =
    ctx.snapshot.ema20 !== null &&
    (side === "LONG"
      ? ctx.snapshot.close > ctx.snapshot.ema20
      : ctx.snapshot.close < ctx.snapshot.ema20);
  const breakout = side === "LONG" ? ctx.breakout === "breakout" : ctx.breakout === "breakdown";
  const cross =
    side === "LONG" ? macdCrossedUp(ctx.candles) : macdCrossedDown(ctx.candles);

  if (breakout && reclaimed) {
    return {
      fired: true,
      detail: side === "LONG" ? "20-bar breakout above range high" : "20-bar breakdown below range low",
    };
  }
  if (cross && reclaimed) {
    return { fired: true, detail: "MACD cross with price on the correct side of EMA20" };
  }
  if (reclaimed) {
    return { fired: false, detail: "Price aligned with EMA20 but no breakout / MACD cross yet" };
  }
  return { fired: false, detail: "No entry trigger on the trigger timeframe" };
}

function agreementScore(state: TrendState, side: "LONG" | "SHORT"): number {
  const wanted = side === "LONG" ? "bullish" : "bearish";
  if (state === wanted) return 1;
  if (state === "neutral") return 0.5;
  return 0;
}

export interface ScoreBreakdown {
  score: number;
  rules: RuleResult[];
  triggerFired: boolean;
}

/**
 * Score one direction. Weights of timeframes that are absent (for example a
 * single-timeframe backtest) are excluded and the remainder is renormalised,
 * so the score is always on a 0-100 scale.
 */
export function scoreDirection(
  contexts: TimeframeContexts,
  side: "LONG" | "SHORT",
  settings: EngineSettings = DEFAULT_ENGINE_SETTINGS,
  triggerTimeframe: Timeframe = "5m",
): ScoreBreakdown {
  const w = settings.weights;
  const rules: RuleResult[] = [];
  const h4 = contexts["4h"];
  const h1 = contexts["1h"];
  const m15 = contexts["15m"];
  const trigger = contexts[triggerTimeframe] ?? h1 ?? m15;

  if (h4) {
    rules.push({
      id: "htf_trend",
      label: "Higher-timeframe trend (4H)",
      weight: w.htfTrend,
      score: agreementScore(h4.trend, side),
      detail: `4H EMA structure is ${h4.trend}`,
    });
  }
  if (h1) {
    rules.push({
      id: "h1_trend",
      label: "1H trend",
      weight: w.h1Trend,
      score: agreementScore(h1.trend, side),
      detail: `1H EMA structure is ${h1.trend}`,
    });
  }
  if (m15) {
    const combined = (agreementScore(m15.trend, side) + agreementScore(m15.momentum, side)) / 2;
    rules.push({
      id: "m15_confirmation",
      label: "15M confirmation",
      weight: w.m15Confirmation,
      score: combined,
      detail: `15M trend ${m15.trend}, momentum ${m15.momentum}`,
    });
  }

  let triggerFired = false;
  if (trigger) {
    const t = evaluateTrigger(trigger, side);
    triggerFired = t.fired;
    rules.push({
      id: "trigger",
      label: `${trigger.timeframe.toUpperCase()} entry trigger`,
      weight: w.m5Trigger,
      score: t.fired ? 1 : 0,
      detail: t.detail,
    });
    rules.push({
      id: "volume",
      label: "Volume expansion",
      weight: w.volume,
      score: trigger.volumeSpike ? 1 : trigger.snapshot.volumeRatio !== null && trigger.snapshot.volumeRatio >= 1 ? 0.5 : 0,
      detail:
        trigger.snapshot.volumeRatio !== null
          ? `Volume is ${trigger.snapshot.volumeRatio.toFixed(2)}x its 20-bar average`
          : "Volume average unavailable",
    });
  }

  const momentumCtx = h1 ?? trigger;
  if (momentumCtx) {
    rules.push({
      id: "momentum",
      label: "Momentum (RSI14 + MACD)",
      weight: w.momentum,
      score: agreementScore(momentumCtx.momentum, side),
      detail: `RSI ${momentumCtx.snapshot.rsi14?.toFixed(1) ?? "n/a"}, MACD histogram ${
        momentumCtx.snapshot.macdHistogram?.toFixed(4) ?? "n/a"
      }`,
    });
  }

  const structureCtx = h1 ?? m15 ?? trigger;
  if (structureCtx) {
    rules.push({
      id: "structure",
      label: "Market structure",
      weight: w.structure,
      score: agreementScore(structureCtx.structure.bias, side),
      detail: `Last swing label ${structureCtx.structure.lastLabel}, bias ${structureCtx.structure.bias}`,
    });
  }

  const totalWeight = rules.reduce((s, r) => s + r.weight, 0);
  const earned = rules.reduce((s, r) => s + r.weight * r.score, 0);
  const score = totalWeight === 0 ? 0 : (earned / totalWeight) * 100;

  return { score: Math.round(score * 10) / 10, rules, triggerFired };
}

export function computeLevels(
  entry: number,
  atrValue: number,
  side: "LONG" | "SHORT",
  settings: EngineSettings = DEFAULT_ENGINE_SETTINGS,
): SignalLevels {
  const risk = atrValue * settings.atrStopMultiple;
  const dir = side === "LONG" ? 1 : -1;
  const [r1, r2, r3] = settings.targetsR;
  return {
    entry,
    stopLoss: entry - dir * risk,
    takeProfit1: entry + dir * risk * r1,
    takeProfit2: entry + dir * risk * r2,
    takeProfit3: entry + dir * risk * r3,
    riskPerUnit: risk,
    riskReward: r2,
  };
}

export interface GenerateSignalInput {
  symbol: string;
  contexts: TimeframeContexts;
  settings?: EngineSettings;
  triggerTimeframe?: Timeframe;
  dataSource?: DataSourceId;
  isDemoData?: boolean;
  now?: number;
}

export function generateSignal({
  symbol,
  contexts,
  settings = DEFAULT_ENGINE_SETTINGS,
  triggerTimeframe = "5m",
  dataSource = "demo",
  isDemoData = true,
  now = Date.now(),
}: GenerateSignalInput): Signal {
  const long = scoreDirection(contexts, "LONG", settings, triggerTimeframe);
  const short = scoreDirection(contexts, "SHORT", settings, triggerTimeframe);
  const trigger = contexts[triggerTimeframe] ?? contexts["1h"] ?? contexts["15m"];
  const warnings = Array.from(
    new Set(Object.values(contexts).flatMap((c) => (c ? c.warnings : []))),
  );

  const best = long.score >= short.score ? long : short;
  const side: "LONG" | "SHORT" = long.score >= short.score ? "LONG" : "SHORT";
  const reasons: string[] = [];

  let direction: SignalDirection = "WAIT";
  let levels: SignalLevels | null = null;

  const atrValue = trigger?.snapshot.atr14 ?? null;
  const entry = trigger?.snapshot.close ?? null;
  const blockingWarning = warnings.find(
    (w) =>
      w.startsWith("volatility_too_low") ||
      w.startsWith("volatility_too_high") ||
      w.startsWith("insufficient_candles") ||
      w.startsWith("indicators_incomplete"),
  );

  if (!trigger || atrValue === null || entry === null) {
    reasons.push("data_unavailable");
  } else if (blockingWarning) {
    reasons.push(`blocked_by_data_quality:${blockingWarning}`);
  } else if (!best.triggerFired) {
    reasons.push("no_entry_trigger");
  } else if (best.score < settings.minScore) {
    reasons.push(`score_below_minimum:${best.score}<${settings.minScore}`);
  } else {
    const candidate = computeLevels(entry, atrValue, side, settings);
    if (candidate.riskReward < settings.minRiskReward) {
      reasons.push(`risk_reward_below_minimum:${candidate.riskReward}<${settings.minRiskReward}`);
    } else {
      direction = side;
      levels = candidate;
      reasons.push(`aligned_${side.toLowerCase()}_setup`);
      for (const r of best.rules) {
        if (r.score === 1) reasons.push(`rule_passed:${r.id}`);
        else if (r.score === 0) reasons.push(`rule_failed:${r.id}`);
        else reasons.push(`rule_partial:${r.id}`);
      }
    }
  }

  if (direction === "WAIT" && !reasons.includes("data_unavailable")) {
    for (const r of best.rules) {
      if (r.score === 0) reasons.push(`rule_failed:${r.id}`);
    }
  }

  return {
    id: `${symbol}-${triggerTimeframe}-${now}`,
    symbol,
    createdAt: now,
    triggerTimeframe,
    direction,
    score: best.score,
    longScore: long.score,
    shortScore: short.score,
    levels,
    rules: best.rules,
    reasons,
    warnings,
    isDemoData,
    dataSource,
  };
}

/** Aggregate 4H/1H bias into a simple market-regime label for the dashboard. */
export function marketRegime(contexts: TimeframeContexts[]): {
  label: "Risk-on uptrend" | "Risk-off downtrend" | "Mixed / ranging";
  bullish: number;
  bearish: number;
  neutral: number;
} {
  let bullish = 0;
  let bearish = 0;
  let neutral = 0;
  for (const c of contexts) {
    const t = c["4h"]?.trend ?? c["1h"]?.trend ?? "neutral";
    if (t === "bullish") bullish++;
    else if (t === "bearish") bearish++;
    else neutral++;
  }
  const total = Math.max(1, bullish + bearish + neutral);
  const label =
    bullish / total >= 0.5
      ? "Risk-on uptrend"
      : bearish / total >= 0.5
        ? "Risk-off downtrend"
        : "Mixed / ranging";
  return { label, bullish, bearish, neutral };
}

/** Convenience helpers re-exported for charts / detail views. */
export const seriesHelpers = { ema, rsi, macd, atr };
