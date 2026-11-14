import type { BacktestTrade, Candle, Timeframe } from "@/lib/types";
import { TIMEFRAME_MINUTES } from "@/lib/types";
import type {
  CandleGap,
  DateCoverage,
  MonthlyPerformance,
  OutOfSampleResult,
  PartitionMetrics,
  ReliabilityWarning,
} from "./types";

export type * from "./types";

/**
 * 1. Monthly Performance
 * Calculates monthly breakdown of trades, win rate, net PnL, return % and profit factor.
 * Handles month boundaries in UTC, intermediate zero-trade months, and accounts for running equity.
 */
export function calculateMonthlyPerformance(
  trades: BacktestTrade[],
  initialEquity: number,
): MonthlyPerformance[] {
  if (trades.length === 0) return [];

  const groups = new Map<string, BacktestTrade[]>();

  for (const trade of trades) {
    const d = new Date(trade.exitTime);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const list = groups.get(key) ?? [];
    list.push(trade);
    groups.set(key, list);
  }

  const sortedRecordedKeys = Array.from(groups.keys()).sort();
  if (sortedRecordedKeys.length === 0) return [];

  const firstKey = sortedRecordedKeys[0]!;
  const lastKey = sortedRecordedKeys[sortedRecordedKeys.length - 1]!;

  const [startYearStr, startMonthStr] = firstKey.split("-");
  const [endYearStr, endMonthStr] = lastKey.split("-");
  const startYear = Number(startYearStr);
  const startMonth = Number(startMonthStr);
  const endYear = Number(endYearStr);
  const endMonth = Number(endMonthStr);

  // Generate contiguous sequence of months from first trade month to last trade month
  const allMonths: string[] = [];
  let y = startYear;
  let m = startMonth;
  while (y < endYear || (y === endYear && m <= endMonth)) {
    allMonths.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }

  const results: MonthlyPerformance[] = [];
  let currentEquity = initialEquity;

  for (const key of allMonths) {
    const monthTrades = groups.get(key) ?? [];
    const [yearStr, monthStr] = key.split("-");
    const year = Number(yearStr);
    const monthNumber = Number(monthStr);

    const wins = monthTrades.filter((t) => t.pnl > 0);
    const losses = monthTrades.filter((t) => t.pnl <= 0);
    const grossProfit = wins.reduce((sum, t) => sum + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
    const netPnl = monthTrades.reduce((sum, t) => sum + t.pnl, 0);

    const winRatePct = monthTrades.length === 0 ? 0 : (wins.length / monthTrades.length) * 100;

    const profitFactor =
      monthTrades.length === 0
        ? null
        : grossLoss === 0
          ? grossProfit > 0
            ? null
            : 0
          : grossProfit / grossLoss;

    const returnPct = currentEquity <= 0 ? 0 : (netPnl / currentEquity) * 100;

    currentEquity += netPnl;

    results.push({
      month: key,
      year,
      monthNumber,
      trades: monthTrades.length,
      wins: wins.length,
      losses: losses.length,
      winRatePct,
      netPnl,
      returnPct,
      profitFactor,
      grossProfit,
      grossLoss,
    });
  }

  return results;
}

/**
 * 2. Date Coverage
 * Compares requested candle range vs actual loaded range, detects missing candles and gaps,
 * and explicitly distinguishes total fetched candles from effective tested candles after warmup.
 */
export function calculateDateCoverage(
  candles: Candle[],
  timeframe: Timeframe,
  requestedFrom: string,
  requestedTo: string,
  warmupCount = 210,
): DateCoverage {
  const reqStart = Number.isNaN(Date.parse(requestedFrom)) ? null : Date.parse(requestedFrom);
  const reqEnd = Number.isNaN(Date.parse(requestedTo)) ? null : Date.parse(requestedTo);

  if (candles.length === 0) {
    return {
      requestedFrom,
      requestedTo,
      requestedStart: reqStart,
      requestedEnd: reqEnd,
      actualStart: null,
      actualEnd: null,
      actualCandles: 0,
      fetchedCandles: 0,
      warmupCandles: 0,
      effectiveTestedCandles: 0,
      testedStart: null,
      testedEnd: null,
      expectedCandles: 0,
      missingCandles: 0,
      coveragePct: 0,
      gaps: [],
      hasGaps: false,
    };
  }

  const actualStart = candles[0]!.time;
  const actualEnd = candles[candles.length - 1]!.time;
  const actualCandles = candles.length;
  const fetchedCandles = candles.length;
  const warmupCandles = Math.min(candles.length, warmupCount);
  const effectiveTestedCandles = Math.max(0, candles.length - warmupCandles);
  const testedStart = candles[warmupCandles]?.time ?? null;
  const testedEnd = candles[candles.length - 1]?.time ?? null;

  const intervalMinutes = TIMEFRAME_MINUTES[timeframe] ?? 15;
  const intervalMs = intervalMinutes * 60 * 1000;

  const gaps: CandleGap[] = [];
  let gapMissingCandles = 0;

  for (let i = 1; i < candles.length; i++) {
    const prevTime = candles[i - 1]!.time;
    const currTime = candles[i]!.time;
    const diff = currTime - prevTime;

    // A gap occurs when the difference exceeds 1.5 standard candle intervals
    if (diff > intervalMs * 1.5) {
      const missing = Math.max(1, Math.round(diff / intervalMs) - 1);
      gaps.push({
        from: prevTime,
        to: currTime,
        missingCandles: missing,
        durationMs: diff,
      });
      gapMissingCandles += missing;
    }
  }

  // Determine span: if requested range is wider than actual, account for it
  const effectiveStart = reqStart !== null ? Math.min(reqStart, actualStart) : actualStart;
  const effectiveEnd = reqEnd !== null ? Math.max(reqEnd, actualEnd) : actualEnd;

  let expectedCandles = actualCandles;
  if (effectiveEnd >= effectiveStart) {
    const spanIntervals = Math.floor((effectiveEnd - effectiveStart) / intervalMs) + 1;
    expectedCandles = Math.max(actualCandles, spanIntervals);
  }

  const missingCandles = Math.max(0, expectedCandles - actualCandles);
  const coveragePct =
    expectedCandles > 0 ? Math.min(100, Math.max(0, (actualCandles / expectedCandles) * 100)) : 100;

  return {
    requestedFrom,
    requestedTo,
    requestedStart: reqStart,
    requestedEnd: reqEnd,
    actualStart,
    actualEnd,
    actualCandles,
    fetchedCandles,
    warmupCandles,
    effectiveTestedCandles,
    testedStart,
    testedEnd,
    expectedCandles,
    missingCandles,
    coveragePct,
    gaps,
    hasGaps: gaps.length > 0,
  };
}

function calculatePartitionMetrics(
  partitionTrades: BacktestTrade[],
  barsCount: number,
  startTime: number | null,
  endTime: number | null,
  initialEquity: number,
): PartitionMetrics {
  const wins = partitionTrades.filter((t) => t.pnl > 0);
  const losses = partitionTrades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((sum, t) => sum + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
  const netPnl = partitionTrades.reduce((sum, t) => sum + t.pnl, 0);

  const winRatePct =
    partitionTrades.length === 0 ? 0 : (wins.length / partitionTrades.length) * 100;

  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? null : 0) : grossProfit / grossLoss;

  const returnPct = initialEquity <= 0 ? 0 : (netPnl / initialEquity) * 100;

  // Calculate maximum drawdown within this partition
  let equity = initialEquity;
  let peak = equity;
  let maxDrawdownPct = 0;
  for (const t of partitionTrades) {
    equity += t.pnl;
    peak = Math.max(peak, equity);
    if (peak > 0) {
      maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - equity) / peak) * 100);
    }
  }

  const avgR =
    partitionTrades.length === 0
      ? 0
      : partitionTrades.reduce((sum, t) => sum + t.rMultiple, 0) / partitionTrades.length;

  return {
    barsCount,
    startTime,
    endTime,
    tradesCount: partitionTrades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct,
    netPnl,
    returnPct,
    profitFactor,
    maxDrawdownPct,
    averageR: avgR,
    expectancyR: avgR,
  };
}

/**
 * 4. Out-of-Sample Testing
 * Strictly chronological 70/30 training/testing split with zero lookahead bias.
 * First 70% of testable bars constitute In-Sample (training); last 30% constitute Out-of-Sample (testing).
 * Handles trades crossing the split boundary, prevents warmup leakage, and initializes equity cleanly.
 */
export function calculateOutOfSampleSplit(
  candles: Candle[],
  trades: BacktestTrade[],
  startBarIndex: number,
  endBarIndex: number,
  initialEquity: number,
  splitRatio = 0.7,
  independentIsTrades?: BacktestTrade[],
  independentOosTrades?: BacktestTrade[],
): OutOfSampleResult {
  const totalTestableBars = Math.max(0, endBarIndex - startBarIndex + 1);

  if (totalTestableBars === 0 || candles.length === 0) {
    const emptyMetrics: PartitionMetrics = {
      barsCount: 0,
      startTime: null,
      endTime: null,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnl: 0,
      returnPct: 0,
      profitFactor: null,
      maxDrawdownPct: 0,
      averageR: 0,
      expectancyR: 0,
    };
    return {
      splitRatio,
      splitTimestamp: 0,
      inSample: emptyMetrics,
      outOfSample: emptyMetrics,
      profitFactorRatio: null,
      verdict: "INSUFFICIENT_DATA",
      verdictDetail: "No testable candle bars available for out-of-sample partitioning.",
    };
  }

  const splitOffset = Math.floor(totalTestableBars * splitRatio);
  const splitBarIndex = Math.min(endBarIndex, startBarIndex + splitOffset);
  const splitTimestamp = candles[splitBarIndex]!.time;

  const inSampleBars = splitOffset;
  const outOfSampleBars = totalTestableBars - splitOffset;

  const isStartTime = candles[startBarIndex]?.time ?? null;
  const isEndTime = splitTimestamp;
  const oosStartTime = splitTimestamp;
  const oosEndTime = candles[endBarIndex]?.time ?? null;

  // If independent partition simulations were provided, use them.
  // External callers must provide independent simulations to avoid lookahead bias
  // and ensure correct V1 execution (slippage, fees, equity progression).
  if (!independentIsTrades || !independentOosTrades) {
    throw new Error(
      "calculateOutOfSampleSplit requires independentIsTrades and independentOosTrades. " +
        "Run independent simulations for each partition using simulatePeriod() with appropriate boundaries. " +
        "The fallback clamping path was removed because it cannot correctly replicate V1 execution " +
        "(exit slippage, fees, equity progression) for boundary-crossing trades.",
    );
  }

  const inSampleTrades = independentIsTrades;
  const outOfSampleTrades = independentOosTrades;

  const inSample = calculatePartitionMetrics(
    inSampleTrades,
    inSampleBars,
    isStartTime,
    isEndTime,
    initialEquity,
  );

  // Out-of-Sample equity is cleanly initialized to initialEquity for independent test evaluation
  const outOfSample = calculatePartitionMetrics(
    outOfSampleTrades,
    outOfSampleBars,
    oosStartTime,
    oosEndTime,
    initialEquity,
  );

  let profitFactorRatio: number | null = null;
  if (
    inSample.profitFactor !== null &&
    inSample.profitFactor > 0 &&
    outOfSample.profitFactor !== null
  ) {
    profitFactorRatio = outOfSample.profitFactor / inSample.profitFactor;
  }

  // Determine verdict based on out-of-sample robustness
  let verdict: OutOfSampleResult["verdict"] = "RESILIENT";
  let verdictDetail = "Out-of-sample testing confirmed strategy robustness with no lookahead bias.";

  if (outOfSampleTrades.length === 0 || inSampleTrades.length === 0) {
    verdict = "INSUFFICIENT_DATA";
    verdictDetail = "Insufficient trades in partition to evaluate out-of-sample generalization.";
  } else if (
    outOfSample.netPnl < 0 ||
    (outOfSample.profitFactor !== null && outOfSample.profitFactor < 1.0)
  ) {
    verdict = "SEVERE_DEGRADATION";
    verdictDetail = `Out-of-sample period is unprofitable (PnL: ${outOfSample.netPnl.toFixed(2)}, PF: ${outOfSample.profitFactor?.toFixed(2) ?? "—"}), indicating significant overfitting to the training window.`;
  } else if (profitFactorRatio !== null && profitFactorRatio < 0.65) {
    verdict = "MODERATE_DEGRADATION";
    verdictDetail = `Out-of-sample profit factor degraded by ${((1 - profitFactorRatio) * 100).toFixed(0)}% compared to in-sample training window.`;
  } else {
    verdict = "RESILIENT";
    verdictDetail =
      "Performance remained positive and resilient across the 30% out-of-sample period.";
  }

  return {
    splitRatio,
    splitTimestamp,
    inSample,
    outOfSample,
    profitFactorRatio,
    verdict,
    verdictDetail,
  };
}

/**
 * 5. Reliability Warnings
 * Flags insufficient trades, weak profit factor, poor out-of-sample performance, and incomplete data.
 */
export function generateReliabilityWarnings(input: {
  totalTrades: number;
  profitFactor: number | null;
  outOfSample: OutOfSampleResult;
  dateCoverage: DateCoverage;
  isDemoData?: boolean;
  fetchLimit?: number;
  rawFetchedCount?: number;
}): ReliabilityWarning[] {
  const { totalTrades, profitFactor, outOfSample, dateCoverage, isDemoData, fetchLimit, rawFetchedCount } = input;
  const warnings: ReliabilityWarning[] = [];

  // 1. Sample Size Check
  if (totalTrades < 10) {
    warnings.push({
      id: "INSUFFICIENT_TRADES",
      severity: "error",
      title: "Insufficient Sample Size (<10 Trades)",
      message: `Only ${totalTrades} trade(s) completed. Statistical conclusions, win rates, and expectancy cannot be relied upon with fewer than 10 trades.`,
      metric: `${totalTrades} trades`,
    });
  } else if (totalTrades < 30) {
    warnings.push({
      id: "INSUFFICIENT_TRADES",
      severity: "warning",
      title: "Small Sample Size (<30 Trades)",
      message: `${totalTrades} trades completed. Small sample sizes are prone to variance and luck; aim for at least 30+ trades across diverse market regimes.`,
      metric: `${totalTrades} trades`,
    });
  }

  // 2. Profit Factor Check
  if (profitFactor !== null && profitFactor < 1.0) {
    warnings.push({
      id: "WEAK_PROFIT_FACTOR",
      severity: "error",
      title: "Unprofitable Edge (Profit Factor < 1.00)",
      message: `Profit factor is ${profitFactor.toFixed(2)}. Gross losses exceed gross profits across the tested range.`,
      metric: `PF ${profitFactor.toFixed(2)}`,
    });
  } else if (profitFactor !== null && profitFactor >= 1.0 && profitFactor < 1.25) {
    warnings.push({
      id: "WEAK_PROFIT_FACTOR",
      severity: "warning",
      title: "Marginal Edge (Profit Factor < 1.25)",
      message: `Profit factor is ${profitFactor.toFixed(2)}. Thin edge that may not withstand increased market friction, wider spreads, or slippage.`,
      metric: `PF ${profitFactor.toFixed(2)}`,
    });
  }

  // 3. Out-of-Sample Performance Check
  if (outOfSample.verdict === "SEVERE_DEGRADATION") {
    warnings.push({
      id: "POOR_OUT_OF_SAMPLE",
      severity: "error",
      title: "Poor Out-of-Sample Generalization",
      message: outOfSample.verdictDetail,
      metric: `OOS PnL: ${outOfSample.outOfSample.netPnl.toFixed(2)}`,
    });
  } else if (outOfSample.verdict === "MODERATE_DEGRADATION") {
    warnings.push({
      id: "POOR_OUT_OF_SAMPLE",
      severity: "warning",
      title: "Out-of-Sample Performance Degradation",
      message: outOfSample.verdictDetail,
      metric: `OOS PF: ${outOfSample.outOfSample.profitFactor?.toFixed(2) ?? "—"}`,
    });
  } else if (outOfSample.verdict === "INSUFFICIENT_DATA") {
    warnings.push({
      id: "POOR_OUT_OF_SAMPLE",
      severity: "info",
      title: "No Out-of-Sample Trades",
      message: outOfSample.verdictDetail,
      metric: "0 OOS trades",
    });
  }

  // 4. Data Quality / Coverage Check
  if (dateCoverage.coveragePct < 90) {
    warnings.push({
      id: "INCOMPLETE_DATA",
      severity: "error",
      title: "Severe Candle Data Loss (<90% Coverage)",
      message: `Historical data coverage is only ${dateCoverage.coveragePct.toFixed(1)}% with ${dateCoverage.missingCandles} missing candles. Missing price action may distort backtest reliability.`,
      metric: `${dateCoverage.coveragePct.toFixed(1)}% coverage`,
    });
  } else if (dateCoverage.hasGaps || dateCoverage.coveragePct < 98) {
    warnings.push({
      id: "INCOMPLETE_DATA",
      severity: "warning",
      title: "Historical Candle Gaps Detected",
      message: `Detected ${dateCoverage.gaps.length} gap(s) (${dateCoverage.missingCandles} missing candles, ${dateCoverage.coveragePct.toFixed(1)}% coverage). Check venue history integrity.`,
      metric: `${dateCoverage.gaps.length} gap(s)`,
    });
  }

  // 5. DEMO data warning
  if (isDemoData) {
    warnings.push({
      id: "DEMO_DATA",
      severity: "error",
      title: "Synthetic Demo Data",
      message: "These results use synthetic DEMO candles, not real market history.",
      metric: "DEMO data",
    });
  }

  // 6. History cap warning
  if (fetchLimit !== undefined && rawFetchedCount !== undefined && rawFetchedCount >= fetchLimit) {
    warnings.push({
      id: "HISTORY_CAP",
      severity: "error",
      title: "History Download Capped",
      message: `The download hit the ${fetchLimit}-candle limit, so older history in your range was not loaded or tested.`,
      metric: `${fetchLimit} candle limit`,
    });
  }

  return warnings;
}