/**
 * Simulated historical backtest.
 *
 * Results are calculations over historical candles, not live trading results.
 * The execution model and all existing trading calculations are preserved.
 */
import { buildTimeframeContext, generateSignal } from "@/lib/strategy";
import type { BacktestConfig, BacktestTrade, Candle, EngineSettings, Timeframe } from "@/lib/types";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/types";
import {
  calculateDateCoverage,
  calculateMonthlyPerformance,
  calculateOutOfSampleSplit,
  generateReliabilityWarnings,
} from "./analytics";
import type {
  BacktestDirectionFilter,
  BacktestRunResult,
  RunBacktestInput,
  SkippedSignal,
  SkippedSignalsSummary,
} from "./types";

export const BACKTEST_WARMUP = 210;
export const MAX_BARS_IN_TRADE = 48;

export * from "./types";
export * from "./analytics";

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
): direction is "LONG" | "SHORT" {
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

interface SimulatePeriodOptions {
  candles: Candle[];
  startBar: number;
  endBar: number;
  config: BacktestConfig;
  engine: EngineSettings;
  directionFilter: BacktestDirectionFilter;
  timeframe: Timeframe;
  isDemoData: boolean;
  from: number;
  to: number;
  initialEquity: number;
  maxExitBar?: number;
  maxEntryBar?: number;
  collectSkipped?: boolean;
}

function simulatePeriod({
  candles,
  startBar,
  endBar,
  config,
  engine,
  directionFilter,
  timeframe,
  isDemoData,
  from,
  to,
  initialEquity,
  maxExitBar,
  maxEntryBar,
  collectSkipped = false,
}: SimulatePeriodOptions) {
  const trades: BacktestTrade[] = [];
  const skippedList: SkippedSignal[] = [];
  const equityCurve: { time: number; equity: number }[] = [];
  let equity = initialEquity;
  let peak = equity;
  let maxDrawdownPct = 0;
  let barsTested = 0;
  let firstTestableIndex: number | null = null;
  let lastTestableIndex = startBar;

  let i = startBar;
  while (i < endBar && i < candles.length - 1) {
    const bar = candles[i]!;
    if (!Number.isNaN(from) && bar.time < from) {
      i++;
      continue;
    }
    if (!Number.isNaN(to) && bar.time > to) break;

    // Respect maxEntryBar: entry occurs on i+1, so skip if next bar would exceed limit
    if (maxEntryBar !== undefined && i + 1 > maxEntryBar) {
      i++;
      continue;
    }

    if (firstTestableIndex === null) {
      firstTestableIndex = i;
    }
    lastTestableIndex = i;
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
    const target = entry + dir * risk * engine.targetsR[1];

    let exitIndex = -1;
    let exitPrice = entry;
    let reason: BacktestTrade["reason"] = "timeout";

    const horizonLimit = Math.min(candles.length, i + 1 + MAX_BARS_IN_TRADE);
    const effectiveHorizon =
      maxExitBar !== undefined ? Math.min(horizonLimit, maxExitBar + 1) : horizonLimit;

    for (let j = i + 1; j < effectiveHorizon; j++) {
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
      exitIndex = Math.min(candles.length - 1, effectiveHorizon - 1);
      exitPrice = candles[exitIndex]!.close;
      reason = "timeout";
    }

    const tradeSide: "LONG" | "SHORT" = dir === 1 ? "LONG" : "SHORT";

    if (collectSkipped) {
      for (let k = i + 1; k < exitIndex && k < candles.length - 1; k++) {
        const kBar = candles[k]!;
        if (!Number.isNaN(to) && kBar.time > to) break;

        const kWindow = candles.slice(0, k + 1);
        const kCtx = buildTimeframeContext(timeframe, kWindow, engine);
        const kSig = generateSignal({
          symbol: config.symbol,
          contexts: { [timeframe]: kCtx },
          settings: engine,
          triggerTimeframe: timeframe,
          isDemoData,
          now: kBar.time,
        });

        if (matchesDirectionFilter(kSig.direction, directionFilter) && kSig.levels) {
          const isSame = kSig.direction === tradeSide;
          skippedList.push({
            time: kBar.time,
            symbol: config.symbol,
            direction: kSig.direction,
            score: kSig.score,
            reason: isSame ? "SAME_DIRECTION_POSITION_OPEN" : "OPPOSITE_POSITION_OPEN",
            reasonDetail: isSame
              ? `Position already open in same direction (${tradeSide}) entered at ${new Date(next.time).toLocaleTimeString()}`
              : `Opposite position open (${tradeSide}) entered at ${new Date(next.time).toLocaleTimeString()}`,
            activeTradeDirection: tradeSide,
            activeTradeEntryTime: next.time,
            activeTradeEntryPrice: entry,
          });
        }
      }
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
      direction: tradeSide,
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
    maxDrawdownPct = Math.max(maxDrawdownPct, peak === 0 ? 0 : ((peak - equity) / peak) * 100);

    i = exitIndex + 1;
  }

  return {
    trades,
    skippedList,
    equityCurve,
    equity,
    maxDrawdownPct,
    barsTested,
    firstTestableIndex,
    lastTestableIndex,
  };
}

export function runBacktest({
  config,
  candles,
  settings = DEFAULT_ENGINE_SETTINGS,
  isDemoData,
  directionFilter = "BOTH",
}: RunBacktestInput): BacktestRunResult {
  const engine: EngineSettings = { ...settings, minScore: config.minScore };
  const timeframe: Timeframe = config.timeframe;
  const from = Date.parse(config.from);
  const to = Date.parse(config.to);

  // 1. Full Backtest simulation (preserves V1 execution rules and output identically)
  const fullRun = simulatePeriod({
    candles,
    startBar: BACKTEST_WARMUP,
    endBar: candles.length - 1,
    config,
    engine,
    directionFilter,
    timeframe,
    isDemoData,
    from,
    to,
    initialEquity: config.startingEquity,
    collectSkipped: true,
  });

  const { trades, skippedList, equityCurve, equity, maxDrawdownPct, barsTested } = fullRun;

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const avgR =
    trades.length === 0 ? 0 : trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length;

  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? null : 0) : grossProfit / grossLoss;

  const skippedSummary: SkippedSignalsSummary = {
    total: skippedList.length,
    longCount: skippedList.filter((s) => s.direction === "LONG").length,
    shortCount: skippedList.filter((s) => s.direction === "SHORT").length,
    sameDirectionCount: skippedList.filter((s) => s.reason === "SAME_DIRECTION_POSITION_OPEN")
      .length,
    oppositeDirectionCount: skippedList.filter((s) => s.reason === "OPPOSITE_POSITION_OPEN").length,
    signals: skippedList,
  };

  const effectiveStartIndex = fullRun.firstTestableIndex ?? BACKTEST_WARMUP;
  const effectiveEndIndex = Math.max(effectiveStartIndex, fullRun.lastTestableIndex);
  const totalTestable = Math.max(0, effectiveEndIndex - effectiveStartIndex + 1);
  const splitOffset = Math.floor(totalTestable * 0.7);
  const splitBarIndex = Math.min(effectiveEndIndex, effectiveStartIndex + splitOffset);

  // 2. Independent In-Sample simulation: strictly bounded within [startBar, splitBarIndex]
  // IS signal generation up to splitBarIndex-1, entry up to splitBarIndex-1, exit up to splitBarIndex
  const isRun = simulatePeriod({
    candles,
    startBar: effectiveStartIndex,
    endBar: splitBarIndex,
    maxEntryBar: splitBarIndex - 1,
    maxExitBar: splitBarIndex,
    config,
    engine,
    directionFilter,
    timeframe,
    isDemoData,
    from,
    to,
    initialEquity: config.startingEquity,
  });

  // 3. Independent Out-of-Sample simulation: starts clean at splitBarIndex with 0 open positions and startingEquity
  const oosRun = simulatePeriod({
    candles,
    startBar: splitBarIndex,
    endBar: effectiveEndIndex,
    config,
    engine,
    directionFilter,
    timeframe,
    isDemoData,
    from,
    to,
    initialEquity: config.startingEquity,
  });

  const monthly = calculateMonthlyPerformance(trades, config.startingEquity);
  const dateCoverage = calculateDateCoverage(candles, timeframe, config.from, config.to);
  const outOfSample = calculateOutOfSampleSplit(
    candles,
    trades,
    effectiveStartIndex,
    effectiveEndIndex,
    config.startingEquity,
    0.7,
    isRun.trades,
    oosRun.trades,
  );
  const reliabilityWarnings = generateReliabilityWarnings({
    totalTrades: trades.length,
    profitFactor,
    outOfSample,
    dateCoverage,
    isDemoData,
    fetchLimit: 1000,
    rawFetchedCount: candles.length,
  });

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
    profitFactor,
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
    // V2 Analytics
    monthly,
    dateCoverage,
    skippedSignals: skippedSummary,
    outOfSample,
    reliabilityWarnings,
  };
}