/**
 * Backtest V2 analytics. Pure, read-only functions over V1 output and the same
 * candle array — they never change V1 trades, equity or metrics.
 */
import type { BacktestConfig, BacktestTrade, Candle, EngineSettings, Timeframe } from "@/lib/types";
import { timeframeMs } from "@/lib/market/candles";
import { BACKTEST_WARMUP, runBacktest, type BacktestDirectionFilter, type BacktestRunResult } from "./index";

/* ------------------------------------------------------------------ */
/* 1. Monthly performance                                              */
/* ------------------------------------------------------------------ */

export interface MonthlyRow {
  /** UTC month key, YYYY-MM. */
  month: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  /** PnL / equity at start of month; null when start equity is not positive. */
  returnPct: number | null;
  /** null = infinite (wins, no losses). 0 when no wins and no losses. */
  profitFactor: number | null;
  startEquity: number;
}

export function utcMonthKey(time: number): string | null {
  if (!Number.isFinite(time)) return null;
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function profitFactorOf(trades: BacktestTrade[]): number | null {
  const gp = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gl = Math.abs(trades.filter((t) => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0));
  return gl === 0 ? (gp > 0 ? null : 0) : gp / gl;
}

/** Groups trades by UTC exit month in chronological trade order. */
export function monthlyBreakdown(trades: BacktestTrade[], startingEquity: number): MonthlyRow[] {
  const ordered = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  const rows: MonthlyRow[] = [];
  const groups = new Map<string, BacktestTrade[]>();
  for (const t of ordered) {
    const key = utcMonthKey(t.exitTime);
    if (!key) continue; // invalid timestamp: excluded rather than guessed
    const g = groups.get(key);
    if (g) g.push(t);
    else groups.set(key, [t]);
  }
  let equity = startingEquity;
  for (const [month, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const wins = list.filter((t) => t.pnl > 0).length;
    const netPnl = list.reduce((s, t) => s + t.pnl, 0);
    rows.push({
      month,
      trades: list.length,
      wins,
      losses: list.length - wins,
      winRatePct: list.length === 0 ? 0 : (wins / list.length) * 100,
      netPnl,
      returnPct: equity > 0 ? (netPnl / equity) * 100 : null,
      profitFactor: profitFactorOf(list),
      startEquity: equity,
    });
    equity += netPnl;
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* 2. Coverage and data quality                                        */
/* ------------------------------------------------------------------ */

export interface CandleGap {
  /** Time of the last candle before the gap. */
  afterTime: number;
  /** Time of the first candle after the gap. */
  beforeTime: number;
  missingCandles: number;
}

export interface CoverageReport {
  timeframe: Timeframe;
  intervalMs: number;
  requestedFrom: number | null;
  requestedTo: number | null;
  downloadedStart: number | null;
  downloadedEnd: number | null;
  downloadedCount: number;
  testedStart: number | null;
  testedEnd: number | null;
  testedCount: number;
  /** Candles a complete feed would have in the requested range, if calculable. */
  expectedCandles: number | null;
  /** Downloaded candles inside the requested range. */
  actualInRange: number;
  /** testedCount / expectedCandles × 100, if calculable. */
  coveragePct: number | null;
  missingStartMs: number;
  missingEndMs: number;
  gaps: CandleGap[];
  totalMissingInGaps: number;
  fetchLimit: number;
  rawFetchedCount: number;
  historyCapped: boolean;
}

function parseDate(v: string): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** Mirrors V1's tested-bar rule: index ≥ warmup, before the last bar, inside From/To. */
export function testedIndexes(candles: Candle[], from: number | null, to: number | null): number[] {
  const out: number[] = [];
  for (let i = BACKTEST_WARMUP; i < candles.length - 1; i++) {
    const t = candles[i]!.time;
    if (from !== null && t < from) continue;
    if (to !== null && t > to) break;
    out.push(i);
  }
  return out;
}

export function findGaps(candles: Candle[], intervalMs: number): CandleGap[] {
  const gaps: CandleGap[] = [];
  for (let i = 1; i < candles.length; i++) {
    const a = candles[i - 1]!.time;
    const b = candles[i]!.time;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const diff = b - a;
    if (diff > intervalMs) {
      gaps.push({ afterTime: a, beforeTime: b, missingCandles: Math.round(diff / intervalMs) - 1 });
    }
  }
  return gaps;
}

export function analyzeCoverage(opts: {
  candles: Candle[];
  timeframe: Timeframe;
  from: string;
  to: string;
  fetchLimit: number;
  rawFetchedCount: number;
}): CoverageReport {
  const { candles, timeframe, fetchLimit, rawFetchedCount } = opts;
  const intervalMs = timeframeMs(timeframe);
  const from = parseDate(opts.from);
  const to = parseDate(opts.to);
  const first = candles[0]?.time ?? null;
  const last = candles[candles.length - 1]?.time ?? null;
  const tested = testedIndexes(candles, from, to);

  const expected =
    from !== null && to !== null && to >= from ? Math.floor((to - from) / intervalMs) + 1 : null;
  const actualInRange = candles.filter(
    (c) => (from === null || c.time >= from) && (to === null || c.time <= to),
  ).length;
  const testedStart = tested.length ? candles[tested[0]!]!.time : null;
  const testedEnd = tested.length ? candles[tested[tested.length - 1]!]!.time : null;

  const gaps = findGaps(candles, intervalMs);
  const missingStartMs = from !== null ? Math.max(0, (testedStart ?? to ?? from) - from) : 0;
  const missingEndMs =
    to !== null ? Math.max(0, to - (testedEnd ?? from ?? to)) : 0;
  const historyCapped =
    rawFetchedCount >= fetchLimit && (from === null || first === null || first > from);

  return {
    timeframe,
    intervalMs,
    requestedFrom: from,
    requestedTo: to,
    downloadedStart: first,
    downloadedEnd: last,
    downloadedCount: candles.length,
    testedStart,
    testedEnd,
    testedCount: tested.length,
    expectedCandles: expected,
    actualInRange,
    coveragePct: expected && expected > 0 ? Math.min(100, (tested.length / expected) * 100) : null,
    missingStartMs: missingStartMs > intervalMs ? missingStartMs : 0,
    missingEndMs: missingEndMs > intervalMs ? missingEndMs : 0,
    gaps,
    totalMissingInGaps: gaps.reduce((s, g) => s + g.missingCandles, 0),
    fetchLimit,
    rawFetchedCount,
    historyCapped,
  };
}

/* ------------------------------------------------------------------ */
/* 4. Chronological out-of-sample split                                */
/* ------------------------------------------------------------------ */

export interface OosSegment {
  start: number | null;
  end: number | null;
  bars: number;
  result: BacktestRunResult;
}

export interface OosSplit {
  trainingSharePct: number;
  cutoffTime: number | null;
  training: OosSegment;
  test: OosSegment;
}

/**
 * Training runs on candles strictly before the cutoff (no future candles).
 * Test runs from the cutoff; earlier candles serve only as indicator warmup,
 * because V1 skips any bar before `config.from`.
 * Returns null when there are too few tested bars to split.
 */
export function runOutOfSample(opts: {
  config: BacktestConfig;
  candles: Candle[];
  settings: EngineSettings;
  isDemoData: boolean;
  directionFilter: BacktestDirectionFilter;
  trainingSharePct?: number;
}): OosSplit | null {
  const share = Math.min(90, Math.max(10, opts.trainingSharePct ?? 70));
  const { config, candles } = opts;
  const tested = testedIndexes(candles, parseDate(config.from), parseDate(config.to));
  if (tested.length < 4) return null;
  const k = Math.floor(tested.length * (share / 100));
  if (k < 1 || k >= tested.length) return null;
  const cutIdx = tested[k]!;
  const cutoffTime = candles[cutIdx]!.time;

  const trainCandles = candles.slice(0, cutIdx);
  const training = runBacktest({
    config,
    candles: trainCandles,
    settings: opts.settings,
    isDemoData: opts.isDemoData,
    directionFilter: opts.directionFilter,
  });
  const test = runBacktest({
    config: { ...config, from: new Date(cutoffTime).toISOString() },
    candles,
    settings: opts.settings,
    isDemoData: opts.isDemoData,
    directionFilter: opts.directionFilter,
  });

  return {
    trainingSharePct: share,
    cutoffTime,
    training: {
      start: candles[tested[0]!]!.time,
      end: candles[tested[k - 1]!]!.time,
      bars: training.barsTested,
      result: training,
    },
    test: {
      start: cutoffTime,
      end: candles[tested[tested.length - 1]!]!.time,
      bars: test.barsTested,
      result: test,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 5. Reliability warnings                                             */
/* ------------------------------------------------------------------ */

export type ReliabilityCode =
  | "VERY_LOW_SAMPLE"
  | "LOW_SAMPLE"
  | "LOSING_PF"
  | "WEAK_PF"
  | "INFINITE_PF_SMALL_SAMPLE"
  | "OOS_DEGRADATION"
  | "OOS_TOO_FEW_TEST_TRADES"
  | "LOW_COVERAGE"
  | "CANDLE_GAPS"
  | "DEMO_DATA"
  | "HISTORY_CAP";

export interface ReliabilityWarning {
  code: ReliabilityCode;
  severity: "high" | "medium";
  message: string;
}

export function reliabilityWarnings(opts: {
  result: Pick<BacktestRunResult, "totalTrades" | "profitFactor" | "isDemoData">;
  coverage?: CoverageReport | null;
  oos?: OosSplit | null;
}): ReliabilityWarning[] {
  const { result, coverage, oos } = opts;
  const w: ReliabilityWarning[] = [];
  const n = result.totalTrades;
  const pf = result.profitFactor;

  if (n < 10)
    w.push({ code: "VERY_LOW_SAMPLE", severity: "high", message: `Only ${n} trades — far too few to judge this rule set. Widen the date range or use a lower timeframe.` });
  else if (n < 30)
    w.push({ code: "LOW_SAMPLE", severity: "medium", message: `${n} trades is below 30 — results can swing a lot from a few trades.` });

  if (n > 0 && pf === null && n < 30)
    w.push({ code: "INFINITE_PF_SMALL_SAMPLE", severity: "high", message: "Profit factor is ∞ because there were no losing trades in a small sample. This is not evidence of an edge." });
  else if (n > 0 && pf !== null && pf < 1)
    w.push({ code: "LOSING_PF", severity: "high", message: `Profit factor ${pf.toFixed(2)} is below 1.0 — losses exceeded gains after fees and slippage.` });
  else if (n > 0 && pf !== null && pf < 1.2)
    w.push({ code: "WEAK_PF", severity: "medium", message: `Profit factor ${pf.toFixed(2)} is below 1.2 — a thin margin that small cost changes can erase.` });

  if (oos) {
    const tr = oos.training.result;
    const te = oos.test.result;
    if (te.totalTrades < 10)
      w.push({ code: "OOS_TOO_FEW_TEST_TRADES", severity: "medium", message: `The unseen test period has only ${te.totalTrades} trades, so the out-of-sample check is weak.` });
    const trPf = tr.profitFactor ?? Infinity;
    const tePf = te.profitFactor ?? Infinity;
    if (
      tr.totalTrades > 0 &&
      te.totalTrades > 0 &&
      ((tr.netReturnPct > 0 && te.netReturnPct < 0) || (Number.isFinite(trPf) && tePf < trPf * 0.5))
    )
      w.push({ code: "OOS_DEGRADATION", severity: "high", message: "Results got much worse on the unseen test period than in training — a sign the rules may not hold up." });
  }

  if (coverage) {
    if (coverage.coveragePct !== null && coverage.coveragePct < 90)
      w.push({ code: "LOW_COVERAGE", severity: "high", message: `Only ${coverage.coveragePct.toFixed(1)}% of the requested range was actually tested.` });
    if (coverage.gaps.length > 0)
      w.push({ code: "CANDLE_GAPS", severity: "medium", message: `${coverage.gaps.length} gap(s) in the candle data (${coverage.totalMissingInGaps} candles missing).` });
    if (coverage.historyCapped)
      w.push({ code: "HISTORY_CAP", severity: "high", message: `The download hit the ${coverage.fetchLimit}-candle limit, so older history in your range was not loaded or tested.` });
  }

  if (result.isDemoData)
    w.push({ code: "DEMO_DATA", severity: "high", message: "These results use synthetic DEMO candles, not real market history." });

  return w;
}
