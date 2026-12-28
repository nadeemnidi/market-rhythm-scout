/**
 * Historical replay for the live CONFIRMED-only strategy.
 * This does not call the legacy score engine. Every decision uses
 * evaluateConfirmed() over closed, as-of candles. Historical derivatives and
 * independent-venue evidence must be supplied by the caller; missing evidence
 * fails closed and is counted as UNCONFIRMED.
 */
import { candleCloseTime, feedHealth } from "@/lib/market/candles";
import type { OpenInterestPoint, PremiumIndex } from "@/lib/market/binance-futures";
import type { VenueId } from "@/lib/market/venues";
import { evaluateConfirmed, type DerivativesEvidence, type VenueEvidence } from "@/lib/strategy/confirm";
import type { Candle, EngineSettings, Timeframe } from "@/lib/types";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/types";

export type ConfirmedReplayDirection = "BOTH" | "LONG_ONLY" | "SHORT_ONLY";
export interface ConfirmedReplayConfig {
  symbol: string;
  startingEquity: number;
  riskPerTradePct: number;
  feePctPerSide: number;
  slippagePctPerSide: number;
  maxBarsInTrade: number;
  from?: number;
  to?: number;
  direction?: ConfirmedReplayDirection;
}
export interface HistoricalEvidence {
  derivatives: DerivativesEvidence | null;
  venues: VenueEvidence[] | null;
}
/** Return only evidence actually observable at this epoch-ms decision time. */
export type HistoricalEvidenceAt = (asOf: number) => HistoricalEvidence;

export interface HistoricalVenueSeries {
  venue: VenueId;
  instrument: string | null;
  candles: Candle[];
  error?: string | null;
}
export interface HistoricalFundingPayment {
  time: number;
  rate: number;
  markPrice: number;
}

export interface HistoricalEvidenceSeries {
  premium: PremiumIndex[];
  fundingEvents?: HistoricalFundingPayment[];
  openInterest: OpenInterestPoint[];
  venues: HistoricalVenueSeries[];
  premiumError?: string | null;
  openInterestError?: string | null;
}

/**
 * Build a point-in-time evidence selector from downloaded historical series.
 * Every returned item is filtered to timestamps at or before asOf; future
 * records are never visible to the replay evaluator.
 */
function upperBoundBy<T>(items: T[], value: number, timestamp: (item: T) => number, inclusive: boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const time = timestamp(items[mid]!);
    if (inclusive ? time <= value : time < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Indexed point-in-time lookup. Inputs are normalized/sorted once by the
 * downloader. Binary search avoids filtering and sorting entire 30-day
 * evidence arrays for every 15m decision bar.
 */
export function createHistoricalEvidenceLookup(series: HistoricalEvidenceSeries): HistoricalEvidenceAt {
  return (asOf) => {
    const premiumIndex = upperBoundBy(series.premium, asOf, (point) => point.time, true) - 1;
    const premium = premiumIndex >= 0 ? series.premium[premiumIndex]! : null;

    const oiEnd = upperBoundBy(series.openInterest, asOf, (point) => point.time, true);
    const oiStart = Math.max(0, oiEnd - 13);
    const oiHist = series.openInterest.slice(oiStart, oiEnd);

    const venues: VenueEvidence[] = series.venues.map((venue) => {
      const end = upperBoundBy(venue.candles, asOf, (candle) => candleCloseTime(candle, "15m"), false);
      // Health checks only need the most recent 30 bars; retain 60 to leave
      // headroom for feed-gap checks without copying the full venue history.
      const closed = venue.candles.slice(Math.max(0, end - 60), end);
      return {
        venue: venue.venue,
        instrument: venue.instrument,
        candles: closed,
        health: feedHealth({ candles: closed, tf: "15m", now: asOf, minCandles: 30 }),
        error: venue.error ?? null,
      };
    });
    return {
      derivatives: {
        premium,
        premiumError: premium ? null : series.premiumError ?? "no historical premium/funding observation at or before decision time",
        oiHist: oiHist.length ? oiHist : null,
        oiError: oiHist.length ? null : series.openInterestError ?? "no historical open-interest observation at or before decision time",
      },
      venues,
    };
  };
}
export interface ConfirmedReplayTrade {
  direction: "LONG" | "SHORT";
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  stopLoss: number;
  takeProfit: number;
  quantity: number;
  pnl: number;
  fees: number;
  fundingPnl: number;
  reason: "stop" | "target" | "timeout";
  triggerCandleTime: number;
}
export interface ConfirmedReplayResult {
  config: ConfirmedReplayConfig;
  trades: ConfirmedReplayTrade[];
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netReturnPct: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  endingEquity: number;
  totalFundingPnl: number;
  barsEvaluated: number;
  confirmedCandidates: number;
  noTradeBars: number;
  unconfirmedBars: number;
  evidenceMissingBars: number;
  dataStart: number | null;
  dataEnd: number | null;
  limitations: string[];
}
const TFS: Timeframe[] = ["5m", "15m", "1h", "4h"];
const MINIMUMS: Record<Timeframe, number> = { "5m": 30, "15m": 60, "1h": 60, "4h": 60 };

function allowed(direction: "LONG" | "SHORT", filter: ConfirmedReplayDirection): boolean {
  return filter === "BOTH" || (filter === "LONG_ONLY" && direction === "LONG") ||
    (filter === "SHORT_ONLY" && direction === "SHORT");
}

/** Funding cashflows for settlements definitely inside the holding window.
 * The exit candle is excluded because OHLC replay cannot know whether the
 * position was still open at a funding timestamp inside that candle.
 */
export function calculateFundingCashflows(input: {
  direction: "LONG" | "SHORT";
  quantity: number;
  entryTime: number;
  exitCandleTime: number;
  fundingEvents: HistoricalFundingPayment[];
}): number {
  const side = input.direction === "LONG" ? -1 : 1;
  return input.fundingEvents.reduce((sum, event) => {
    if (
      event.time > input.entryTime &&
      event.time < input.exitCandleTime &&
      Number.isFinite(event.rate) &&
      Number.isFinite(event.markPrice) &&
      event.markPrice > 0
    ) {
      return sum + side * input.quantity * event.markPrice * event.rate;
    }
    return sum;
  }, 0);
}

/** Replays the live confirmation gate on each closed 15m candle. */
export function runConfirmedReplay(input: {
  config: ConfirmedReplayConfig;
  candles: Record<Timeframe, Candle[]>;
  evidenceAt: HistoricalEvidenceAt;
  fundingEvents?: HistoricalFundingPayment[];
  settings?: EngineSettings;
}): ConfirmedReplayResult {
  const { config, candles, evidenceAt, fundingEvents = [], settings = DEFAULT_ENGINE_SETTINGS } = input;
  const directionFilter = config.direction ?? "BOTH";
  const m15 = candles["15m"];
  const trades: ConfirmedReplayTrade[] = [];
  const limitations = [
    "Uses the live evaluateConfirmed() gate; it is not the legacy score-engine backtest.",
    "Historical funding, open-interest and independent-venue evidence must be supplied as-of each decision time.",
    "When historical evidence is missing, the gate fails closed; no current values are substituted.",
    "If stop and target are both touched in one candle, stop is assumed first (conservative ordering).",
    "Funding cashflows use Binance settlement markPrice and are included only for settlements strictly between entry and the exit candle; the exit candle is excluded because intrabar position state is unknowable.",
  ];
  let equity = config.startingEquity;
  let peak = equity;
  let maxDrawdownPct = 0;
  let barsEvaluated = 0;
  let confirmedCandidates = 0;
  let noTradeBars = 0;
  let unconfirmedBars = 0;
  let evidenceMissingBars = 0;
  let nextAvailableIndex = 0;

  // Advance candle cursors as decision time moves forward. The previous
  // implementation filtered every complete timeframe array on every 15m bar,
  // repeatedly allocating/copying the same historical prefixes.
  const closedCandles: Record<Timeframe, Candle[]> = {
    "5m": [], "15m": [], "1h": [], "4h": [],
  };
  const candleCursors: Record<Timeframe, number> = {
    "5m": 0, "15m": 0, "1h": 0, "4h": 0,
  };

  for (let i = 0; i < m15.length - 1; i++) {
    const decisionBar = m15[i]!;
    const asOf = candleCloseTime(decisionBar, "15m") + 1;
    if (config.from !== undefined && asOf < config.from) continue;
    if (config.to !== undefined && asOf > config.to) break;
    if (i < 59 || i < nextAvailableIndex) continue;

    const tfs = {} as Record<Timeframe, { candles: Candle[]; health: ReturnType<typeof feedHealth> }>;
    for (const tf of TFS) {
      const source = candles[tf];
      let cursor = candleCursors[tf];
      while (cursor < source.length && candleCloseTime(source[cursor]!, tf) < asOf) {
        closedCandles[tf].push(source[cursor]!);
        cursor++;
      }
      candleCursors[tf] = cursor;
      const closed = closedCandles[tf];
      tfs[tf] = {
        candles: closed,
        health: feedHealth({ candles: closed, tf, now: asOf, minCandles: MINIMUMS[tf] }),
      };
    }

    const evidence = evidenceAt(asOf);
    const evaluation = evaluateConfirmed({
      symbol: config.symbol, tfs, derivatives: evidence.derivatives,
      venues: evidence.venues, settings, now: asOf,
    });
    barsEvaluated++;
    if (evaluation.status === "UNCONFIRMED") {
      unconfirmedBars++;
      if (evaluation.checks.some((check) =>
        check.kind === "data" && !check.pass &&
        (check.group === "derivatives" || check.group === "venue")
      )) evidenceMissingBars++;
      continue;
    }
    if (evaluation.status !== "CONFIRMED" || !evaluation.direction || !evaluation.levels) {
      noTradeBars++;
      continue;
    }
    if (!allowed(evaluation.direction, directionFilter)) continue;
    confirmedCandidates++;

    // Entry is next 15m open, never the signal candle close.
    const next = m15[i + 1]!;
    const dir = evaluation.direction === "LONG" ? 1 : -1;
    const entry = next.open * (1 + dir * config.slippagePctPerSide / 100);
    const stop = evaluation.levels.stopLoss;
    const target = evaluation.levels.takeProfit2;
    const risk = Math.abs(entry - stop);
    if (!(risk > 0) || (dir === 1 ? stop >= entry || target <= entry : stop <= entry || target >= entry)) continue;

    const riskCash = equity * config.riskPerTradePct / 100;
    const quantity = riskCash / risk;
    let exit = entry;
    let exitIndex = -1;
    let reason: ConfirmedReplayTrade["reason"] = "timeout";
    const end = Math.min(m15.length - 1, i + config.maxBarsInTrade);
    for (let j = i + 1; j <= end; j++) {
      const c = m15[j]!;
      const stopHit = dir === 1 ? c.low <= stop : c.high >= stop;
      const targetHit = dir === 1 ? c.high >= target : c.low <= target;
      if (stopHit) { exit = stop; exitIndex = j; reason = "stop"; break; }
      if (targetHit) { exit = target; exitIndex = j; reason = "target"; break; }
    }
    if (exitIndex < 0) { exitIndex = end; exit = m15[end]!.close; }

    const slippedExit = exit * (1 - dir * config.slippagePctPerSide / 100);
    const gross = (slippedExit - entry) * dir * quantity;
    const fees = (entry + slippedExit) * quantity * config.feePctPerSide / 100;
    const fundingPnl = calculateFundingCashflows({
      direction: evaluation.direction, quantity, entryTime: next.time,
      exitCandleTime: m15[exitIndex]!.time, fundingEvents,
    });
    const pnl = gross - fees + fundingPnl;
    equity += pnl;
    trades.push({
      direction: evaluation.direction, entryTime: next.time, exitTime: m15[exitIndex]!.time,
      entry, exit: slippedExit, stopLoss: stop, takeProfit: target, quantity, pnl, fees, fundingPnl,
      reason, triggerCandleTime: evaluation.triggerCandleTime ?? asOf,
    });
    nextAvailableIndex = exitIndex + 1;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, (peak - equity) / peak * 100);
  }

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((sum, t) => sum + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
  return {
    config, trades, totalTrades: trades.length, wins: wins.length, losses: losses.length,
    winRatePct: trades.length ? wins.length / trades.length * 100 : 0,
    netReturnPct: config.startingEquity ? (equity - config.startingEquity) / config.startingEquity * 100 : 0,
    profitFactor: grossLoss ? grossProfit / grossLoss : grossProfit > 0 ? null : 0,
    maxDrawdownPct, endingEquity: equity,
    totalFundingPnl: trades.reduce((sum, trade) => sum + trade.fundingPnl, 0),
    barsEvaluated, confirmedCandidates,
    noTradeBars, unconfirmedBars, evidenceMissingBars,
    dataStart: m15[0]?.time ?? null, dataEnd: m15[m15.length - 1]?.time ?? null,
    limitations,
  };
}
