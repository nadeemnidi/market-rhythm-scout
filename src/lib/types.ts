/**
 * Shared domain types for CryptoBise AI.
 *
 * Vocabulary used across the app (kept deliberately precise):
 * - Candle          : raw OHLCV market data from a data source (DEMO or exchange).
 * - IndicatorSet    : values *calculated* from candles. Never fetched, never invented.
 * - RuleResult      : a single boolean signal condition with a weight.
 * - Signal          : the output of the rule engine (LONG / SHORT / WAIT) + levels.
 * - BacktestResult  : simulated historical calculation. Not a performance promise.
 */

export type Timeframe = "5m" | "15m" | "1h" | "4h";

export const TIMEFRAMES: Timeframe[] = ["5m", "15m", "1h", "4h"];

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  "5m": "5M",
  "15m": "15M",
  "1h": "1H",
  "4h": "4H",
};

export const TIMEFRAME_MINUTES: Record<Timeframe, number> = {
  "5m": 5,
  "15m": 15,
  "1h": 60,
  "4h": 240,
};

export interface Candle {
  /** Open time, epoch milliseconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Close time, epoch ms (exchange-reported when available). */
  closeTime?: number;
  /** Quote-asset (USDT) volume when the venue reports it. */
  quoteVolume?: number;
  /** Taker-buy base volume (Binance kline field 9). Undefined = not observed. */
  takerBuyVolume?: number;
}

export interface SymbolInfo {
  symbol: string;
  base: string;
  quote: string;
  name: string;
}

export interface CandleRequest {
  symbol: string;
  timeframe: Timeframe;
  limit: number;
}

export type DataSourceId = "demo" | "binance" | "binance-futures";

export interface MarketDataSource {
  id: DataSourceId;
  label: string;
  /** True when candles are synthetic and must be labelled DEMO in the UI. */
  isDemo: boolean;
  listSymbols(): Promise<SymbolInfo[]>;
  getCandles(req: CandleRequest): Promise<Candle[]>;
}

/** Series aligned index-by-index with the candle array; null = not enough data yet. */
export type Series = (number | null)[];

export interface MacdSeries {
  macd: Series;
  signal: Series;
  histogram: Series;
}

export interface BollingerSeries {
  upper: Series;
  middle: Series;
  lower: Series;
}

export type TrendState = "bullish" | "bearish" | "neutral";
export type StructureLabel = "HH" | "HL" | "LH" | "LL" | "none";

export interface SwingPoint {
  index: number;
  time: number;
  price: number;
  kind: "high" | "low";
}

export interface MarketStructure {
  swings: SwingPoint[];
  lastLabel: StructureLabel;
  labels: StructureLabel[];
  bias: TrendState;
}

export interface SupportResistance {
  supports: number[];
  resistances: number[];
  nearestSupport: number | null;
  nearestResistance: number | null;
}

export interface IndicatorSnapshot {
  close: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  bbWidthPct: number | null;
  atr14: number | null;
  atrPct: number | null;
  volume: number;
  volumeSma20: number | null;
  volumeRatio: number | null;
}

export interface TimeframeContext {
  timeframe: Timeframe;
  candles: Candle[];
  snapshot: IndicatorSnapshot;
  trend: TrendState;
  momentum: TrendState;
  structure: MarketStructure;
  levels: SupportResistance;
  breakout: "breakout" | "breakdown" | "none";
  volumeSpike: boolean;
  warnings: string[];
}

export type SignalDirection = "LONG" | "SHORT" | "WAIT";

export interface RuleResult {
  /** Machine-readable id, e.g. "htf_trend". */
  id: string;
  label: string;
  weight: number;
  /** 1 = fully met, 0.5 = partially met, 0 = not met. */
  score: number;
  detail: string;
}

export interface SignalLevels {
  entry: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskPerUnit: number;
  /** Reward:risk measured to TP2. */
  riskReward: number;
}

export interface Signal {
  id: string;
  symbol: string;
  createdAt: number;
  /** Timeframe the trigger was evaluated on. */
  triggerTimeframe: Timeframe;
  direction: SignalDirection;
  /** Rule-based score 0-100. NOT a probability and NOT an accuracy figure. */
  score: number;
  longScore: number;
  shortScore: number;
  levels: SignalLevels | null;
  rules: RuleResult[];
  reasons: string[];
  warnings: string[];
  isDemoData: boolean;
  dataSource: DataSourceId;
}

export interface EngineSettings {
  /** Minimum rule score (0-100) required to emit a directional signal. */
  minScore: number;
  /** Minimum reward:risk (to TP2) required to emit a directional signal. */
  minRiskReward: number;
  /** ATR multiple used for the protective stop. */
  atrStopMultiple: number;
  /** R multiples for TP1/TP2/TP3. */
  targetsR: [number, number, number];
  /** Volume ratio (volume / volume SMA20) considered a spike. */
  volumeSpikeRatio: number;
  /** Reject signals below this ATR% of price (dead market). */
  minAtrPct: number;
  /** Reject signals above this ATR% of price (erratic market). */
  maxAtrPct: number;
  weights: {
    htfTrend: number;
    h1Trend: number;
    m15Confirmation: number;
    m5Trigger: number;
    volume: number;
    momentum: number;
    structure: number;
  };
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  minScore: 60,
  minRiskReward: 2,
  atrStopMultiple: 1.5,
  targetsR: [1, 2, 3],
  volumeSpikeRatio: 1.5,
  minAtrPct: 0.15,
  maxAtrPct: 8,
  weights: {
    htfTrend: 25,
    h1Trend: 20,
    m15Confirmation: 15,
    m5Trigger: 15,
    volume: 10,
    momentum: 10,
    structure: 5,
  },
};

export interface AppSettings extends EngineSettings {
  dataSource: DataSourceId;
  /** Scan refresh interval in seconds. */
  scanIntervalSec: number;
  /** Symbols evaluated per confirmed-scanner batch (rotates through the universe). */
  scanBatchSize: number;
  /** Account risk per trade, percent. Used for position sizing maths only. */
  riskPerTradePct: number;
  accountSize: number;
  watchlist: string[];
  theme: "dark" | "light";
  /**
   * Telegram alerts are sent by the always-on monitor worker. The bot token and
   * chat id live ONLY in the worker's environment variables, never in the browser.
   */
  telegram: {
    enabled: boolean;
  };
  /** Base URL of the always-on monitor worker, e.g. https://monitor.example.com */
  monitorUrl: string;
  /** Show browser notifications for new monitor signals while a tab is open. */
  browserNotifications: boolean;
}

export type SignalOutcome = "open" | "tp1" | "tp2" | "tp3" | "stopped" | "cancelled";

export interface StoredSignal {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  direction: Exclude<SignalDirection, "WAIT">;
  score: number;
  levels: SignalLevels;
  createdAt: number;
  outcome: SignalOutcome;
  note?: string;
  isDemoData: boolean;
}

export interface BacktestConfig {
  symbol: string;
  timeframe: Timeframe;
  from: string;
  to: string;
  feePct: number;
  slippagePct: number;
  minScore: number;
  riskPerTradePct: number;
  startingEquity: number;
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  direction: "LONG" | "SHORT";
  entry: number;
  exit: number;
  stopLoss: number;
  target: number;
  rMultiple: number;
  pnl: number;
  reason: "target" | "stop" | "timeout";
  score: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  trades: BacktestTrade[];
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netReturnPct: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  averageR: number;
  expectancyR: number;
  equityCurve: { time: number; equity: number }[];
  barsTested: number;
  isDemoData: boolean;
}
