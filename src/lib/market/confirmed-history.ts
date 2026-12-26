/**
 * Download point-in-time historical inputs for the CONFIRMED replay.
 *
 * Public read-only endpoints only. The replay window is capped at 30 days
 * because Binance's public open-interest history is short-retention data.
 * Venue failures are retained as per-venue errors; they are never fabricated.
 */
import type { Candle, Timeframe } from "@/lib/types";
import {
  FAPI_BASE,
  parseKlines,
  type OpenInterestPoint,
  type PremiumIndex,
} from "./binance-futures";
import {
  BYBIT_BASE,
  OKX_BASE,
  type VenueId,
  parseBybitCandles,
  parseOkxCandles,
} from "./venues";
import { RateLimitedError, binanceScheduler, bybitScheduler, okxScheduler } from "./scheduler";
import {
  createHistoricalEvidenceLookup,
  type HistoricalEvidenceAt,
  type HistoricalEvidenceSeries,
  type HistoricalFundingPayment,
  type HistoricalVenueSeries,
} from "@/lib/backtest/confirmed-replay";

const TF_LIST: Timeframe[] = ["5m", "15m", "1h", "4h"];
const DAY = 24 * 60 * 60_000;
const MAX_RANGE = 30 * DAY;

export interface ConfirmedHistoricalDataset {
  symbol: string;
  from: number;
  to: number;
  candles: Record<Timeframe, Candle[]>;
  evidence: HistoricalEvidenceSeries;
  evidenceAt: HistoricalEvidenceAt;
  warnings: string[];
}

function sortedUnique(candles: Candle[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const candle of candles) byTime.set(candle.time, candle);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

const BINANCE_FAPI_BASES = [
  FAPI_BASE,
  "https://fapi1.binance.com",
  "https://fapi2.binance.com",
  "https://fapi3.binance.com",
  "https://fapi4.binance.com",
];

/** Retry Binance's documented USD-M API hosts on geo/edge blocks only. */
export async function getHistoricalJson<T>(
  url: string,
  scheduler: typeof binanceScheduler,
): Promise<T> {
  const isBinance = url.startsWith(`${FAPI_BASE}/`);
  const candidates = isBinance
    ? BINANCE_FAPI_BASES.map((base) => url.replace(FAPI_BASE, base))
    : [url];
  let lastError: Error | null = null;
  const attempts: string[] = [];

  for (const candidate of candidates) {
    try {
      const response = await scheduler.fetch(candidate, 1);
      if (response.ok) {
        const data = (await response.json()) as T | null;
        if (data !== null) return data as T;
        lastError = new Error(`HTTP ${response.status} returned JSON null: ${candidate.split("?")[0]}`);
        attempts.push(lastError.message);
        continue;
      }
      const error = new Error(`HTTP ${response.status}: ${candidate.split("?")[0]}`);
      if (isBinance && (response.status === 403 || response.status === 451)) {
        lastError = error;
        attempts.push(error.message);
        continue;
      }
      throw error;
    } catch (error) {
      if (error instanceof RateLimitedError) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
      attempts.push(lastError.message);
      if (!isBinance || candidate === candidates[candidates.length - 1]) throw lastError;
    }
  }
  throw new Error(
    isBinance
      ? `All Binance USD-M API hosts failed: ${attempts.join(" | ")}`
      : lastError?.message ?? "No reachable API host",
  );
}

async function fetchBinanceKlineRange(
  symbol: string, interval: Timeframe, from: number, to: number,
): Promise<Candle[]> {
  const rows: Candle[] = [];
  let cursor = from;
  for (let page = 0; page < 30 && cursor <= to; page++) {
    const url = `${FAPI_BASE}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&startTime=${cursor}&endTime=${to}&limit=1500`;
    const batch = parseKlines(await getHistoricalJson<unknown[][]>(url, binanceScheduler));
    if (!batch.length) break;
    rows.push(...batch);
    const next = batch[batch.length - 1]!.time + 1;
    if (next <= cursor) throw new Error("Binance kline pagination did not advance");
    cursor = next;
    if (batch.length < 1500) break;
  }
  return sortedUnique(rows).filter((c) => c.time >= from && c.time <= to);
}

interface FundingRow { symbol: string; fundingRate: string; fundingTime: number; markPrice: string }
async function fetchFundingRange(symbol: string, from: number, to: number): Promise<HistoricalFundingPayment[]> {
  const rows: HistoricalFundingPayment[] = [];
  let cursor = from;
  for (let page = 0; page < 10 && cursor <= to; page++) {
    const url = `${FAPI_BASE}/fapi/v1/fundingRate?symbol=${encodeURIComponent(symbol)}&startTime=${cursor}&endTime=${to}&limit=1000`;
    const batch = await getHistoricalJson<FundingRow[]>(url, binanceScheduler);
    if (!batch.length) break;
    rows.push(...batch.map((r) => ({
      time: Number(r.fundingTime), rate: Number(r.fundingRate), markPrice: Number(r.markPrice),
    })));
    const next = Number(batch[batch.length - 1]!.fundingTime) + 1;
    if (next <= cursor) throw new Error("Funding pagination did not advance");
    cursor = next;
    if (batch.length < 1000) break;
  }
  return rows.sort((a, b) => a.time - b.time);
}

interface RawOi { timestamp: number; sumOpenInterest: string; sumOpenInterestValue: string }

/** Keep each OI request within Binance's 500-record maximum (5m buckets). */
const OI_BUCKET_MS = 5 * 60_000;
const OI_PAGE_WINDOW_MS = 500 * OI_BUCKET_MS;

export function getOiWindowEnd(cursor: number, to: number): number {
  if (!Number.isFinite(cursor) || !Number.isFinite(to) || cursor > to)
    throw new Error("Invalid open-interest time window");
  return Math.min(to, cursor + OI_PAGE_WINDOW_MS - 1);
}

async function fetchOiRange(symbol: string, from: number, to: number): Promise<OpenInterestPoint[]> {
  const rows: OpenInterestPoint[] = [];
  let cursor = from;
  // Use disjoint time windows instead of response-order pagination. Binance
  // caps this endpoint at 500 records; a 500 x 5m window cannot exceed it.
  for (let page = 0; page < 70 && cursor <= to; page++) {
    const windowEnd = getOiWindowEnd(cursor, to);
    const url = `${FAPI_BASE}/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=5m&startTime=${cursor}&endTime=${windowEnd}&limit=500`;
    const batch = await getHistoricalJson<RawOi[]>(url, binanceScheduler);
    if (batch.length) {
      const pageRows = batch
        .map((r) => ({
          time: Number(r.timestamp),
          openInterest: Number(r.sumOpenInterest),
          openInterestValue: Number(r.sumOpenInterestValue),
        }))
        .filter((r) =>
          Number.isFinite(r.time) &&
          Number.isFinite(r.openInterest) &&
          Number.isFinite(r.openInterestValue) &&
          r.time >= cursor &&
          r.time <= windowEnd
        );
      rows.push(...pageRows);
    }
    if (windowEnd >= to) break;
    cursor = windowEnd + 1;
  }
  const byTime = new Map<number, OpenInterestPoint>();
  for (const row of rows) byTime.set(row.time, row);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

interface RawMarkKline {
  time: number; markPrice: number;
}
async function fetchMarkPriceRange(symbol: string, from: number, to: number): Promise<RawMarkKline[]> {
  const rows: RawMarkKline[] = [];
  let cursor = from;
  for (let page = 0; page < 30 && cursor <= to; page++) {
    const url = `${FAPI_BASE}/fapi/v1/markPriceKlines?symbol=${encodeURIComponent(symbol)}&interval=1m&startTime=${cursor}&endTime=${to}&limit=1500`;
    const batch = parseKlines(await getHistoricalJson<unknown[][]>(url, binanceScheduler));
    if (!batch.length) break;
    rows.push(...batch.map((c) => ({ time: c.closeTime ?? c.time + 60_000 - 1, markPrice: c.close })));
    const next = batch[batch.length - 1]!.time + 1;
    if (next <= cursor) throw new Error("Mark-price pagination did not advance");
    cursor = next;
    if (batch.length < 1500) break;
  }
  return rows.sort((a, b) => a.time - b.time);
}

function combinePremium(
  marks: RawMarkKline[], funding: HistoricalFundingPayment[], symbol: string,
): PremiumIndex[] {
  let fundingIndex = -1;
  return marks.map((mark) => {
    while (fundingIndex + 1 < funding.length && funding[fundingIndex + 1]!.time <= mark.time) fundingIndex++;
    const f = fundingIndex >= 0 ? funding[fundingIndex]! : null;
    return {
      symbol, markPrice: mark.markPrice, lastFundingRate: f?.rate ?? 0,
      nextFundingTime: f ? f.time + 8 * 60 * 60_000 : 0, time: mark.time,
    };
  }).filter((p) => p.time >= 0 && funding.some((f) => f.time <= p.time));
}

async function fetchOkxRange(base: string, from: number, to: number): Promise<Candle[]> {
  const instId = `${base}-USDT-SWAP`;
  const rows: string[][] = [];
  let after = String(to + 1);
  for (let page = 0; page < 70; page++) {
    const url = `${OKX_BASE}/api/v5/market/history-candles?instId=${encodeURIComponent(instId)}&bar=15m&after=${after}&limit=100`;
    const j = await getHistoricalJson<{ code: string; data: string[][] }>(url, okxScheduler);
    if (j.code !== "0") throw new Error(`OKX history candles code ${j.code}`);
    if (!j.data.length) break;
    rows.push(...j.data);
    const oldest = Math.min(...j.data.map((r) => Number(r[0])));
    if (oldest <= from || j.data.length < 100) break;
    if (String(oldest) === after) throw new Error("OKX candle pagination did not advance");
    after = String(oldest);
  }
  return sortedUnique(parseOkxCandles(rows, "15m")).filter((c) => c.time >= from && c.time <= to);
}

async function fetchBybitRange(symbol: string, from: number, to: number): Promise<Candle[]> {
  const rows: string[][] = [];
  let end = to;
  for (let page = 0; page < 10 && end >= from; page++) {
    const url = `${BYBIT_BASE}/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=15&start=${from}&end=${end}&limit=1000`;
    const j = await getHistoricalJson<{ retCode: number; retMsg?: string; result: { list: string[][] } }>(url, bybitScheduler);
    if (j.retCode !== 0) throw new Error(`Bybit kline retCode ${j.retCode}: ${j.retMsg ?? ""}`);
    if (!j.result.list.length) break;
    rows.push(...j.result.list);
    const oldest = Math.min(...j.result.list.map((r) => Number(r[0])));
    if (oldest <= from || j.result.list.length < 1000) break;
    if (oldest >= end) throw new Error("Bybit candle pagination did not advance");
    end = oldest - 1;
  }
  return sortedUnique(parseBybitCandles(rows, "15m")).filter((c) => c.time >= from && c.time <= to);
}

/**
 * Downloads at most 30 days. OKX and Bybit are independent optional sources;
 * one may fail while the other still supplies the independent confirmation.
 */
export async function downloadConfirmedHistoricalDataset(input: {
  symbol: string;
  from: number;
  to: number;
}): Promise<ConfirmedHistoricalDataset> {
  const { symbol } = input;
  const to = Math.min(input.to, Date.now());
  const requestedFrom = input.from;
  const from = Math.max(requestedFrom, to - MAX_RANGE);
  const candleFrom = Math.max(0, from - 10 * DAY);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to)
    throw new Error("Invalid historical date range");
  if (!/^[A-Z0-9]{3,30}USDT$/.test(symbol))
    throw new Error("Only Binance USDT perpetual symbols are supported");

  const warnings: string[] = [];
  if (from > requestedFrom) warnings.push("Requested date range exceeded 30 days; replay start was limited to the latest 30 days because public Binance OI history is short-retention.");
  const candleEntries = await Promise.all(TF_LIST.map(async (tf) => {
    try { return [tf, await fetchBinanceKlineRange(symbol, tf, candleFrom, to)] as const; }
    catch (error) {
      warnings.push(`Binance ${tf}: ${error instanceof Error ? error.message : String(error)}`);
      return [tf, [] as Candle[]] as const;
    }
  }));
  const candles = Object.fromEntries(candleEntries) as Record<Timeframe, Candle[]>;

  const base = symbol.slice(0, -4);
  const [fundingResult, markResult, oiResult, okxResult, bybitResult] = await Promise.allSettled([
    fetchFundingRange(symbol, from, to),
    fetchMarkPriceRange(symbol, from, to),
    fetchOiRange(symbol, from, to),
    fetchOkxRange(base, from, to),
    fetchBybitRange(symbol, from, to),
  ]);

  const funding = fundingResult.status === "fulfilled" ? fundingResult.value : [];
  const marks = markResult.status === "fulfilled" ? markResult.value : [];
  const oi = oiResult.status === "fulfilled" ? oiResult.value : [];
  if (fundingResult.status === "rejected") warnings.push(`Binance funding: ${String(fundingResult.reason)}`);
  if (markResult.status === "rejected") warnings.push(`Binance mark price: ${String(markResult.reason)}`);
  if (oiResult.status === "rejected") warnings.push(`Binance OI: ${String(oiResult.reason)}`);

  const premium = combinePremium(marks, funding, symbol);
  const venues: HistoricalVenueSeries[] = [];
  if (okxResult.status === "fulfilled") {
    venues.push({ venue: "okx", instrument: `${base}-USDT-SWAP`, candles: okxResult.value });
  } else {
    const message = String(okxResult.reason);
    warnings.push(`OKX: ${message}`);
    venues.push({ venue: "okx", instrument: null, candles: [], error: message });
  }
  if (bybitResult.status === "fulfilled") {
    venues.push({ venue: "bybit", instrument: symbol, candles: bybitResult.value });
  } else {
    const message = String(bybitResult.reason);
    warnings.push(`Bybit: ${message}`);
    venues.push({ venue: "bybit", instrument: null, candles: [], error: message });
  }

  const evidence: HistoricalEvidenceSeries = {
    premium,
    fundingEvents: funding.filter((event) => Number.isFinite(event.markPrice) && event.markPrice > 0),
    openInterest: oi,
    venues,
    premiumError: premium.length ? null : "No historical funding + mark-price overlap",
    openInterestError: oi.length ? null : "No historical OI series returned",
  };
  return {
    symbol, from, to, candles, evidence,
    evidenceAt: createHistoricalEvidenceLookup(evidence),
    warnings,
  };
}
