/**
 * Confirmed-only signal gate. Pure: all data is passed in, nothing is fetched.
 *
 * Status precedence (fail closed):
 *  1. Any primary Binance timeframe not LIVE        -> UNCONFIRMED
 *  2. No complete 15m sweep→displacement→BOS→retest -> NO_TRADE
 *  3. Any market condition fails                    -> NO_TRADE
 *  4. Any required evidence missing/stale/mismatch  -> UNCONFIRMED
 *  5. Otherwise                                     -> CONFIRMED (LONG/SHORT)
 * Missing values are never imputed.
 */
import { atr } from "@/lib/indicators";
import type { FeedHealth } from "@/lib/market/candles";
import type { OpenInterestPoint, PremiumIndex } from "@/lib/market/binance-futures";
import type { VenueId } from "@/lib/market/venues";
import type { Candle, EngineSettings, Timeframe } from "@/lib/types";
import { DEFAULT_ENGINE_SETTINGS } from "@/lib/types";
import { findSetup, type SetupDiagnostics, type Side } from "./smc";
import { buildTimeframeContext } from "./index";

export type ConfirmedStatus = "CONFIRMED" | "NO_TRADE" | "UNCONFIRMED";

export interface Check {
  id: string;
  group: "data" | "structure" | "context" | "derivatives" | "venue" | "risk";
  /** data = availability/freshness (fails -> UNCONFIRMED); condition fails -> NO_TRADE. */
  kind: "data" | "condition";
  label: string;
  pass: boolean;
  detail: string;
  observedAt?: number | null;
}

export interface TfInput {
  candles: Candle[];
  health: FeedHealth;
}

export interface DerivativesEvidence {
  premium: PremiumIndex | null;
  premiumError?: string | null;
  oiHist: OpenInterestPoint[] | null;
  oiError?: string | null;
}

export interface VenueEvidence {
  venue: VenueId;
  instrument: string | null;
  candles: Candle[] | null;
  health: FeedHealth | null;
  error?: string | null;
}

export interface ConfirmedLevels {
  entry: number;
  entryZone: [number, number];
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskPerUnit: number;
  riskReward: number;
}

export interface ConfirmedEvaluation {
  symbol: string;
  status: ConfirmedStatus;
  direction: "LONG" | "SHORT" | null;
  side: Side | null;
  stage: SetupDiagnostics["stage"];
  checks: Check[];
  levels: ConfirmedLevels | null;
  triggerCandleTime: number | null;
  breakLevel: number | null;
  lastClose: number | null;
  evaluatedAt: number;
  /** True when the setup + market conditions passed and external evidence is worth fetching. */
  needsEvidence: boolean;
}

export const CONFIRM_THRESHOLDS = {
  premiumMaxAgeMs: 2 * 60_000,
  oiMaxAgeMs: 15 * 60_000,
  /** |funding| above this against the trade direction blocks the signal. */
  maxAdverseFunding: 0.0005,
  markMaxDeviation: 0.005,
  minTakerShare: 0.52,
  venueMaxPriceDeviation: 0.01,
  maxRiskAtr: 3,
} as const;

const PRIMARY_TFS: Timeframe[] = ["5m", "15m", "1h", "4h"];

export function takerBuyShare(candles: Candle[]): number | null {
  let tb = 0;
  let v = 0;
  for (const c of candles) {
    if (c.takerBuyVolume === undefined) return null;
    tb += c.takerBuyVolume;
    v += c.volume;
  }
  return v > 0 ? tb / v : null;
}

/** Independent venue confirms when it has the same closed 15m candle and also holds beyond the level. */
export function venueConfirms(
  ev: VenueEvidence,
  side: Side,
  level: number,
  binanceLast: Candle,
): { pass: boolean; kind: "data" | "condition"; detail: string } {
  if (!ev.instrument) return { pass: false, kind: "data", detail: "no matching instrument (unmapped)" };
  if (ev.error) return { pass: false, kind: "data", detail: ev.error };
  if (!ev.candles || !ev.health || ev.health.state !== "LIVE")
    return { pass: false, kind: "data", detail: `feed ${ev.health?.state ?? "UNAVAILABLE"}: ${ev.health?.detail ?? "no data"}` };
  const last = ev.candles[ev.candles.length - 1]!;
  if (last.time !== binanceLast.time) return { pass: false, kind: "data", detail: "latest closed candle time differs from Binance (mismatch)" };
  const dev = Math.abs(last.close - binanceLast.close) / binanceLast.close;
  if (dev > CONFIRM_THRESHOLDS.venueMaxPriceDeviation)
    return { pass: false, kind: "data", detail: `price deviates ${(dev * 100).toFixed(2)}% from Binance (instrument mismatch?)` };
  const tol = level * 0.001;
  const holds = side === "bull" ? last.close > level - tol : last.close < level + tol;
  if (!holds) return { pass: false, kind: "data", detail: `close ${last.close} does not hold beyond ${level.toPrecision(6)} (structure mismatch)` };
  return { pass: true, kind: "condition", detail: `${ev.instrument} closed ${last.close} beyond level, same candle time` };
}

export function evaluateConfirmed(input: {
  symbol: string;
  tfs: Partial<Record<Timeframe, TfInput>>;
  derivatives: DerivativesEvidence | null;
  venues: VenueEvidence[] | null;
  settings?: EngineSettings;
  now?: number;
}): ConfirmedEvaluation {
  const { symbol, tfs, derivatives, venues, settings = DEFAULT_ENGINE_SETTINGS, now = Date.now() } = input;
  const checks: Check[] = [];
  const base: ConfirmedEvaluation = {
    symbol, status: "UNCONFIRMED", direction: null, side: null, stage: "none", checks, levels: null,
    triggerCandleTime: null, breakLevel: null, lastClose: null, evaluatedAt: now, needsEvidence: false,
  };

  // 1. Primary data freshness
  let dataOk = true;
  for (const tf of PRIMARY_TFS) {
    const t = tfs[tf];
    const ok = t?.health.state === "LIVE";
    if (!ok) dataOk = false;
    checks.push({
      id: `data_${tf}`, group: "data", kind: "data", label: `Binance ${tf} closed candles`, pass: ok,
      detail: t ? `${t.health.state}: ${t.health.detail}` : "UNAVAILABLE: not fetched", observedAt: t?.health.lastClosedAt ?? null,
    });
  }
  const m15 = tfs["15m"];
  if (!dataOk || !m15) return finish(base, checks);
  const c15 = m15.candles;
  base.lastClose = c15[c15.length - 1]!.close;

  // 2. Structure setup on completed 15m candles
  const atrSeries = atr(c15, 14);
  const atrAt = (i: number) => atrSeries[i] ?? null;
  const bull = findSetup(c15, "bull", atrAt);
  const bear = findSetup(c15, "bear", atrAt);
  if (bull.setup && bear.setup) {
    checks.push({ id: "setup", group: "structure", kind: "condition", label: "15m setup", pass: false, detail: "conflicting bull and bear setups" });
    base.stage = "complete";
    return finish(base, checks);
  }
  const diag = bull.setup ? bull : bear.setup ? bear : rank(bull) >= rank(bear) ? bull : bear;
  const side: Side = diag === bull ? "bull" : "bear";
  base.stage = diag.stage;
  checks.push(
    { id: "sweep", group: "structure", kind: "condition", label: "Liquidity sweep (wick beyond swing, close back inside)", pass: !!diag.sweep, detail: diag.sweep ? `swept ${diag.sweep.level.toPrecision(6)} at bar ${diag.sweep.index}` : "none in window" },
    { id: "displacement", group: "structure", kind: "condition", label: "Displacement candle (body ≥ 1.2×ATR)", pass: diag.displacementIndex !== null, detail: diag.displacementIndex !== null ? `bar ${diag.displacementIndex}` : "none after sweep" },
    { id: "bos", group: "structure", kind: "condition", label: "BOS / CHoCH on candle close", pass: !!diag.brk, detail: diag.brk ? `${diag.brk.kind} ${diag.brk.side} through ${diag.brk.level.toPrecision(6)}` : "no close-based break" },
    { id: "fvg", group: "structure", kind: "condition", label: "Fair value gap (informational)", pass: true, detail: diag.fvg ? `${diag.fvg.side} FVG ${diag.fvg.low.toPrecision(6)}–${diag.fvg.high.toPrecision(6)}` : "no FVG in displacement leg" },
    { id: "retest", group: "structure", kind: "condition", label: "Retest & hold on closed 15m trigger candle", pass: !!diag.setup, detail: diag.setup ? `retest bar ${diag.setup.retest.index}, holds` : diag.retest ? "retest is not on the latest closed candles or no longer holds" : "no valid retest yet" },
  );
  if (!diag.setup) return finish(base, checks);
  const setup = diag.setup;
  base.side = side;
  base.breakLevel = setup.brk.level;
  base.triggerCandleTime = c15[setup.triggerIndex]!.time;
  const lastC = c15[c15.length - 1]!;
  const isLong = side === "bull";

  // 3. Market context conditions
  const ctx15 = buildTimeframeContext("15m", c15, settings);
  const s = ctx15.snapshot;
  const want = isLong ? "bullish" : "bearish";
  for (const tf of ["1h", "4h"] as const) {
    const ctx = buildTimeframeContext(tf, tfs[tf]!.candles, settings);
    checks.push({ id: `trend_${tf}`, group: "context", kind: "condition", label: `${tf} EMA trend`, pass: ctx.trend === want, detail: `${tf} trend ${ctx.trend}` });
  }
  const emaOk = s.ema20 !== null && s.ema50 !== null && (isLong ? s.ema20 > s.ema50 && s.close > s.ema20 : s.ema20 < s.ema50 && s.close < s.ema20);
  checks.push({ id: "ema", group: "context", kind: "condition", label: "15m EMA20/EMA50 alignment", pass: emaOk, detail: `EMA20 ${s.ema20?.toPrecision(6) ?? "n/a"}, EMA50 ${s.ema50?.toPrecision(6) ?? "n/a"}, close ${s.close}` });
  const rsiOk = s.rsi14 !== null && (isLong ? s.rsi14 >= 50 && s.rsi14 <= 75 : s.rsi14 <= 50 && s.rsi14 >= 25);
  checks.push({ id: "rsi", group: "context", kind: "condition", label: `15m RSI14 ${isLong ? "50–75" : "25–50"}`, pass: rsiOk, detail: `RSI ${s.rsi14?.toFixed(1) ?? "n/a"}` });
  const macdOk = s.macdHistogram !== null && (isLong ? s.macdHistogram > 0 : s.macdHistogram < 0);
  checks.push({ id: "macd", group: "context", kind: "condition", label: "15m MACD histogram", pass: macdOk, detail: `hist ${s.macdHistogram?.toPrecision(4) ?? "n/a"}` });
  const d = setup.displacementIndex;
  const prior = c15.slice(Math.max(0, d - 20), d);
  const avgVol = prior.length === 20 ? prior.reduce((a, c) => a + c.volume, 0) / 20 : null;
  const volRatio = avgVol ? c15[d]!.volume / avgVol : null;
  checks.push({ id: "volume", group: "context", kind: "condition", label: `Displacement volume ≥ ${settings.volumeSpikeRatio}× 20-bar avg`, pass: volRatio !== null && volRatio >= settings.volumeSpikeRatio, detail: volRatio !== null ? `${volRatio.toFixed(2)}×` : "not enough history" });
  const atrOk = s.atrPct !== null && s.atrPct >= settings.minAtrPct && s.atrPct <= settings.maxAtrPct;
  checks.push({ id: "atr", group: "context", kind: "condition", label: "15m volatility within bounds", pass: atrOk, detail: `ATR% ${s.atrPct?.toFixed(2) ?? "n/a"}` });
  const c5 = tfs["5m"]!.candles;
  const l5 = c5[c5.length - 1]!;
  const hold5 = isLong ? l5.close > setup.brk.level : l5.close < setup.brk.level;
  checks.push({ id: "hold_5m", group: "context", kind: "condition", label: "Latest closed 5m candle still holds level", pass: hold5, detail: `5m close ${l5.close}`, observedAt: tfs["5m"]!.health.lastClosedAt });
  const share = takerBuyShare(c15.slice(d));
  const takerOk = share !== null && (isLong ? share >= CONFIRM_THRESHOLDS.minTakerShare : share <= 1 - CONFIRM_THRESHOLDS.minTakerShare);
  checks.push({ id: "taker", group: "derivatives", kind: share === null ? "data" : "condition", label: "Kline taker-buy share since displacement", pass: takerOk, detail: share === null ? "taker-buy volume not observed" : `${(share * 100).toFixed(1)}% taker buy` });

  // Levels / risk
  const atrNow = atrAt(c15.length - 1);
  const entry = lastC.close;
  const stop = isLong ? setup.retest.touched - 0.2 * (atrNow ?? 0) : setup.retest.touched + 0.2 * (atrNow ?? 0);
  const risk = Math.abs(entry - stop);
  const riskOk = atrNow !== null && risk > 0 && risk <= CONFIRM_THRESHOLDS.maxRiskAtr * atrNow && (isLong ? stop < entry : stop > entry);
  const rr = settings.targetsR[1];
  checks.push({ id: "risk", group: "risk", kind: "condition", label: `Invalidation ≤ ${CONFIRM_THRESHOLDS.maxRiskAtr}×ATR, R:R ≥ ${settings.minRiskReward}`, pass: riskOk && rr >= settings.minRiskReward, detail: `risk ${risk.toPrecision(4)}, ATR ${atrNow?.toPrecision(4) ?? "n/a"}, TP2 R:R ${rr}` });
  if (riskOk) {
    const dir = isLong ? 1 : -1;
    base.levels = {
      entry,
      entryZone: [Math.min(setup.brk.level, entry), Math.max(setup.brk.level, entry)],
      stopLoss: stop,
      takeProfit1: entry + dir * risk * settings.targetsR[0],
      takeProfit2: entry + dir * risk * rr,
      riskPerUnit: risk,
      riskReward: rr,
    };
  }

  const conditionsOk = checks.every((c) => c.pass || c.kind === "data");
  base.needsEvidence = conditionsOk && checks.every((c) => c.pass);

  // 4. Binance derivatives evidence
  if (!derivatives) {
    checks.push({ id: "derivs", group: "derivatives", kind: "data", label: "Binance mark/funding/OI", pass: false, detail: "not fetched yet" });
  } else {
    const p = derivatives.premium;
    const pFresh = !!p && now - p.time <= CONFIRM_THRESHOLDS.premiumMaxAgeMs;
    checks.push({ id: "premium_fresh", group: "derivatives", kind: "data", label: "Mark price & funding fresh", pass: pFresh, detail: p ? `observed ${Math.round((now - p.time) / 1000)}s ago` : derivatives.premiumError ?? "unavailable", observedAt: p?.time ?? null });
    if (p && pFresh) {
      const adverse = isLong ? p.lastFundingRate > CONFIRM_THRESHOLDS.maxAdverseFunding : p.lastFundingRate < -CONFIRM_THRESHOLDS.maxAdverseFunding;
      checks.push({ id: "funding", group: "derivatives", kind: "condition", label: "Funding not crowded against trade", pass: !adverse, detail: `funding ${(p.lastFundingRate * 100).toFixed(4)}%` });
      const dev = Math.abs(p.markPrice - entry) / entry;
      checks.push({ id: "mark", group: "derivatives", kind: "data", label: "Mark price agrees with last close", pass: dev <= CONFIRM_THRESHOLDS.markMaxDeviation, detail: `mark ${p.markPrice}, deviation ${(dev * 100).toFixed(2)}%` });
    }
    const oi = derivatives.oiHist;
    const newest = oi && oi.length >= 2 ? oi[oi.length - 1]! : null;
    const oiFresh = !!newest && now - newest.time <= CONFIRM_THRESHOLDS.oiMaxAgeMs;
    checks.push({ id: "oi_fresh", group: "derivatives", kind: "data", label: "Open-interest history fresh", pass: oiFresh, detail: newest ? `newest point ${Math.round((now - newest.time) / 60000)}m old` : derivatives.oiError ?? "unavailable", observedAt: newest?.time ?? null });
    if (oi && newest && oiFresh) {
      const chg = (newest.openInterest - oi[0]!.openInterest) / oi[0]!.openInterest;
      checks.push({ id: "oi_change", group: "derivatives", kind: "condition", label: "Open interest not falling (participation)", pass: chg >= 0, detail: `${(chg * 100).toFixed(2)}% over ${oi.length} × 5m` });
    }
  }

  // 5. Cross-exchange
  if (!venues) {
    checks.push({ id: "venues", group: "venue", kind: "data", label: "Independent venue confirmation", pass: false, detail: "not fetched yet" });
  } else {
    let any = false;
    for (const v of venues) {
      const r = venueConfirms(v, side, setup.brk.level, lastC);
      if (r.pass) any = true;
      checks.push({ id: `venue_${v.venue}`, group: "venue", kind: "data", label: `${v.venue.toUpperCase()} cross-check (optional individually)`, pass: r.pass, detail: r.detail, observedAt: v.health?.lastClosedAt ?? null });
    }
    checks.push({ id: "venue_any", group: "venue", kind: "data", label: "≥1 independent venue confirms", pass: any, detail: any ? "confirmed" : "no venue confirmed" });
  }

  return finish(base, checks, true);
}

function rank(d: SetupDiagnostics): number {
  return ["none", "sweep", "displacement", "break", "retest", "complete"].indexOf(d.stage);
}

export function finish(base: ConfirmedEvaluation, checks: Check[], full = false): ConfirmedEvaluation {
  // Individual venue adapters are optional: only the aggregate venue_any
  // requirement gates confirmation. One healthy independent venue is enough.
  const requiredData = checks.filter(
    (c) => c.group !== "venue" || c.id === "venue_any",
  );
  if (!requiredData.filter((c) => c.kind === "data").every((c) => c.pass)) {
    base.status = "UNCONFIRMED";
    return base;
  }
  const relevant = checks.filter((c) => !c.id.startsWith("venue_") || c.id === "venue_any");
  if (relevant.some((c) => !c.pass && c.kind === "condition") || !full) {
    base.status = "NO_TRADE";
    return base;
  }
  if (relevant.some((c) => !c.pass)) {
    base.status = "UNCONFIRMED";
    return base;
  }
  base.status = "CONFIRMED";
  base.direction = base.side === "bull" ? "LONG" : "SHORT";
  return base;
}
