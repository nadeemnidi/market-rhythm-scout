
/**
 * Simulated historical backtest.
 *
 * Results are calculations over historical candles, not live trading results.
 * The execution model and all existing trading calculations are preserved.
 */
import { buildTimeframeContext, generateSignal } from "@/lib/strategy";
import type {
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  Candle,
  EngineSettings,
  Timeframe,
} from "@/lib/types";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/types";

export const BACKTEST_WARMUP = 210;
export const MAX_BARS_IN_TRADE = 48;

export type BacktestDirectionFilter = "BOTH" | "LONG_ONLY" | "SHORT_ONLY";

export interface BacktestRunResult extends BacktestResult {
  directionFilter: BacktestDirectionFilter;
  datasetFingerprint: string;
  candleCount: number;
  datasetStartTime: number | null;
  datasetEndTime: number | null;
  /** V2 analytics only: present when `trackSkippedSignals` was enabled. */
  skippedSignals?: SkippedSignalSummary;
}

/** Why a valid signal could not open a trade. Analytics only. */
export type SkipReason = "position_open" | "position_exit_bar";

export interface SkippedSignalEvent {
  time: number;
  direction: "LONG" | "SHORT";
  score: number;
  reason: SkipReason;
  /** Entry time of the trade that was already open. */
  openTradeEntryTime: number;
}

export interface SkippedSignalSummary {
  LONG: number;
  SHORT: number;
  byReason: Record<SkipReason, number>;
  events: SkippedSignalEvent[];
}

export interface RunBacktestInput {
  config: BacktestConfig;
  candles: Candle[];
  settings?: EngineSettings;
  isDemoData: boolean;
  directionFilter?: BacktestDirectionFilter;
  /**
   * V2 analytics: also evaluate bars while a position is open and count
   * signals that could not be taken. Read-only — never changes the loop.
   */
  trackSkippedSignals?: boolean;
}

/** Stable fingerprint of every candle and all available market-data fields. */
export function createCandleDatasetFingerprint(candles: Candle[]): string {
  const serialized = JSON.stringify(
    candles.map((c) => [
      c.time,
      c.open,
      c.high,
      c.low,
      c.close,
      c.volume,
      c.closeTime ?? null,
      c.quoteVolume ?? null,
      c.takerBuyVolume ?? null,
    ]),
  );

  let hash = 2166136261;
  for (let i = 0; i < serialized.length; i++) {
    hash ^= serialized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** Checks whether a generated signal is allowed by the selected direction. */
export function matchesDirectionFilter(
  direction: "LONG" | "SHORT" | "WAIT",
  filter: BacktestDirectionFilter,
): boolean {
  if (direction === "WAIT") return false;
  if (filter === "LONG_ONLY") return direction === "LONG";
  if (filter === "SHORT_ONLY") return direction === "SHORT";
  return true;
}

export function haveConsistentDatasets(results: BacktestRunResult[]): boolean {
  if (results.length <= 1) return true;
  const fingerprint = results[0]!.datasetFingerprint;
  return results.every((result) => result.datasetFingerprint === fingerprint);
}

export function runBacktest({
  config,
  candles,
  settings = DEFAULT_ENGINE_SETTINGS,
  isDemoData,
  directionFilter = "BOTH",
  trackSkippedSignals = false,
}: RunBacktestInput): BacktestRunResult {
  const engine: EngineSettings = { ...settings, minScore: config.minScore };
  const timeframe: Timeframe = config.timeframe;
  const from = Date.parse(config.from);
  const to = Date.parse(config.to);

  const trades: BacktestTrade[] = [];
  const equityCurve: { time: number; equity: number }[] = [];
  let equity = config.startingEquity;
  let peak = equity;
  let maxDrawdownPct = 0;
  let barsTested = 0;
  const skipped: SkippedSignalSummary | undefined = trackSkippedSignals
    ? { LONG: 0, SHORT: 0, byReason: { position_open: 0, position_exit_bar: 0 }, events: [] }
    : undefined;

  let i = BACKTEST_WARMUP;
  while (i < candles.length - 1) {
    const bar = candles[i]!;
    if (!Number.isNaN(from) && bar.time < from) {
      i++;
      continue;
    }
    if (!Number.isNaN(to) && bar.time > to) break;
    barsTested++;

    const window = candles.slice(0, i + 1);
    const ctx = buildTimeframeContext(timeframe, window, engine);
    const signal = generateSignal({
      symbol: config.symbol,
      contexts: { [timeframe]: ctx },
      settings: engine,
      triggerTimeframe: timeframe,
      isDemoData,
      now: bar.time,
    });

    if (!matchesDirectionFilter(signal.direction, directionFilter) || !signal.levels) {
      i++;
      continue;
    }

    const dir = signal.direction === "LONG" ? 1 : -1;
    const next = candles[i + 1]!;
    const slip = next.open * (config.slippagePct / 100);
    const entry = next.open + dir * slip;
    const risk = Math.abs(signal.levels.riskPerUnit);
    if (risk <= 0) {
      i++;
      continue;
    }
    const stop = entry - dir * risk;
    const target = entry + dir * risk * settings.targetsR[1];

    let exitIndex = -1;
    let exitPrice = entry;
    let reason: BacktestTrade["reason"] = "timeout";

    for (let j = i + 1; j < Math.min(candles.length, i + 1 + MAX_BARS_IN_TRADE); j++) {
      const c = candles[j]!;
      const stopHit = dir === 1 ? c.low <= stop : c.high >= stop;
      const targetHit = dir === 1 ? c.high >= target : c.low <= target;
      if (stopHit) {
        exitIndex = j;
        exitPrice = stop;
        reason = "stop";
        break;
      }
      if (targetHit) {
        exitIndex = j;
        exitPrice = target;
        reason = "target";
        break;
      }
    }
    if (exitIndex === -1) {
      exitIndex = Math.min(candles.length - 1, i + MAX_BARS_IN_TRADE);
      exitPrice = candles[exitIndex]!.close;
      reason = "timeout";
    }

    const exitWithSlip = exitPrice - dir * exitPrice * (config.slippagePct / 100);
    const riskCapital = equity * (config.riskPerTradePct / 100);
    const size = riskCapital / risk;
    const gross = (exitWithSlip - entry) * dir * size;
    const fees = (entry + exitWithSlip) * size * (config.feePct / 100);
    const pnl = gross - fees;
    equity += pnl;

    trades.push({
      entryTime: next.time,
      exitTime: candles[exitIndex]!.time,
      direction: signal.direction as "LONG" | "SHORT",
      entry,
      exit: exitWithSlip,
      stopLoss: stop,
      target,
      rMultiple: riskCapital === 0 ? 0 : pnl / riskCapital,
      pnl,
      reason,
      score: signal.score,
    });

    equityCurve.push({ time: candles[exitIndex]!.time, equity });
    peak = Math.max(peak, equity);
    maxDrawdownPct = Math.max(
      maxDrawdownPct,
      peak === 0 ? 0 : ((peak - equity) / peak) * 100,
    );

    if (skipped) {
      // Observe-only: bars i+1..exitIndex are skipped by V1 because a position is open.
      for (let k = i + 1; k <= exitIndex; k++) {
        const kb = candles[k]!;
        if (!Number.isNaN(to) && kb.time > to) break;
        const kSignal = generateSignal({
          symbol: config.symbol,
          contexts: { [timeframe]: buildTimeframeContext(timeframe, candles.slice(0, k + 1), engine) },
          settings: engine,
          triggerTimeframe: timeframe,
          isDemoData,
          now: kb.time,
        });
        if (
          kSignal.direction === "WAIT" ||
          !matchesDirectionFilter(kSignal.direction, directionFilter) ||
          !kSignal.levels
        )
          continue;
        const r: SkipReason = k === exitIndex ? "position_exit_bar" : "position_open";
        skipped[kSignal.direction]++;
        skipped.byReason[r]++;
        skipped.events.push({
          time: kb.time,
          direction: kSignal.direction,
          score: kSignal.score,
          reason: r,
          openTradeEntryTime: next.time,
        });
      }
    }

    i = exitIndex + 1;
  }

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const avgR =
    trades.length === 0 ? 0 : trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length;

  return {
    config,
    trades,
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length === 0 ? 0 : (wins.length / trades.length) * 100,
    netReturnPct:
      config.startingEquity === 0
        ? 0
        : ((equity - config.startingEquity) / config.startingEquity) * 100,
    profitFactor: grossLoss === 0 ? (grossProfit > 0 ? null : 0) : grossProfit / grossLoss,
    maxDrawdownPct,
    averageR: avgR,
    expectancyR: avgR,
    equityCurve: [
      {
        time: candles[BACKTEST_WARMUP]?.time ?? Date.now(),
        equity: config.startingEquity,
      },
      ...equityCurve,
    ],
    barsTested,
    isDemoData,
    directionFilter,
    datasetFingerprint: createCandleDatasetFingerprint(candles),
    candleCount: candles.length,
    datasetStartTime: candles[0]?.time ?? null,
    datasetEndTime: candles[candles.length - 1]?.time ?? null,
    ...(skipped ? { skippedSignals: skipped } : {}),
  };
}
