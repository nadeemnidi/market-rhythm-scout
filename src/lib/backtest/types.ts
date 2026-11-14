import type {
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  Candle,
  EngineSettings,
  Timeframe,
} from "@/lib/types";

export type BacktestDirectionFilter = "BOTH" | "LONG_ONLY" | "SHORT_ONLY";

export interface MonthlyPerformance {
  month: string; // "YYYY-MM"
  year: number;
  monthNumber: number; // 1-12
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  returnPct: number;
  profitFactor: number | null;
  grossProfit: number;
  grossLoss: number;
}

export interface CandleGap {
  from: number;
  to: number;
  missingCandles: number;
  durationMs: number;
}

export interface DateCoverage {
  requestedFrom: string;
  requestedTo: string;
  requestedStart: number | null;
  requestedEnd: number | null;
  actualStart: number | null;
  actualEnd: number | null;
  actualCandles: number;
  fetchedCandles: number;
  warmupCandles: number;
  effectiveTestedCandles: number;
  testedStart: number | null;
  testedEnd: number | null;
  expectedCandles: number;
  missingCandles: number;
  coveragePct: number;
  gaps: CandleGap[];
  hasGaps: boolean;
}

export type SkippedSignalReason = "SAME_DIRECTION_POSITION_OPEN" | "OPPOSITE_POSITION_OPEN";

export interface SkippedSignal {
  time: number;
  symbol: string;
  direction: "LONG" | "SHORT";
  score: number;
  reason: SkippedSignalReason;
  reasonDetail: string;
  activeTradeDirection: "LONG" | "SHORT";
  activeTradeEntryTime: number;
  activeTradeEntryPrice: number;
}

export interface SkippedSignalsSummary {
  total: number;
  longCount: number;
  shortCount: number;
  sameDirectionCount: number;
  oppositeDirectionCount: number;
  signals: SkippedSignal[];
}

export interface PartitionMetrics {
  barsCount: number;
  startTime: number | null;
  endTime: number | null;
  tradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  returnPct: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  averageR: number;
  expectancyR: number;
}

export type OutOfSampleVerdict =
  "RESILIENT" | "MODERATE_DEGRADATION" | "SEVERE_DEGRADATION" | "INSUFFICIENT_DATA";

export interface OutOfSampleResult {
  splitRatio: number; // 0.70
  splitTimestamp: number;
  inSample: PartitionMetrics;
  outOfSample: PartitionMetrics;
  profitFactorRatio: number | null;
  verdict: OutOfSampleVerdict;
  verdictDetail: string;
}

export type ReliabilityWarningSeverity = "error" | "warning" | "info";

export type ReliabilityWarningId =
  "INSUFFICIENT_TRADES" | "WEAK_PROFIT_FACTOR" | "POOR_OUT_OF_SAMPLE" | "INCOMPLETE_DATA" | "DEMO_DATA" | "HISTORY_CAP";

export interface ReliabilityWarning {
  id: ReliabilityWarningId;
  severity: ReliabilityWarningSeverity;
  title: string;
  message: string;
  metric?: string;
}

export interface BacktestRunResult extends BacktestResult {
  directionFilter: BacktestDirectionFilter;
  datasetFingerprint: string;
  candleCount: number;
  datasetStartTime: number | null;
  datasetEndTime: number | null;
  // V2 Analytics
  monthly: MonthlyPerformance[];
  dateCoverage: DateCoverage;
  skippedSignals: SkippedSignalsSummary;
  outOfSample: OutOfSampleResult;
  reliabilityWarnings: ReliabilityWarning[];
}

export interface RunBacktestInput {
  config: BacktestConfig;
  candles: Candle[];
  settings?: EngineSettings;
  isDemoData: boolean;
  directionFilter?: BacktestDirectionFilter;
}
