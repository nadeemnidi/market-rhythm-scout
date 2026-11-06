/**
 * Binance USD-M (USDT-margined perpetual) public market data — REST, read-only,
 * no API key. All calls go through the weight-aware `binanceScheduler`.
 *
 * Binance blocks some regions (HTTP 451/403). Errors are surfaced, never
 * replaced with invented prices.
 */
import type { Candle, CandleRequest, MarketDataSource, SymbolInfo, Timeframe } from "@/lib/types";
import { binanceScheduler, type RequestScheduler } from "./scheduler";

export const FAPI_BASE = "https://fapi.binance.com";
export const FSTREAM_BASE = "wss://fstream.binance.com";

type RawKline = [number, string, string, string, string, string, number, string, number, string, ...unknown[]];

export function parseKlines(raw: unknown[][]): Candle[] {
  return (raw as RawKline[]).map((k) => {
    const c: Candle = {
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    };
    if (k[6] !== undefined) c.closeTime = Number(k[6]);
    if (k[7] !== undefined) c.quoteVolume = Number(k[7]);
    if (k[9] !== undefined) c.takerBuyVolume = Number(k[9]);
    return c;
  });
}

/** Binance kline request weight by limit. */
export function klineWeight(limit: number): number {
  if (limit < 100) return 1;
  if (limit < 500) return 2;
  if (limit <= 1000) return 5;
  return 10;
}

export class InvalidSymbolError extends Error {}

export async function fetchFuturesKlines(
  { symbol, timeframe, limit }: CandleRequest,
  scheduler: RequestScheduler = binanceScheduler,
): Promise<Candle[]> {
  const l = Math.min(limit, 1500);
  const url = `${FAPI_BASE}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&limit=${l}`;
  const res = await scheduler.fetch(url, klineWeight(l));
  if (res.status === 400) throw new InvalidSymbolError(`${symbol} is not a valid/active USD-M symbol`);
  if (!res.ok) throw new Error(`Binance futures klines failed (${res.status}) for ${symbol} ${timeframe}`);
  return parseKlines((await res.json()) as unknown[][]);
}

// ---------- Universe ----------

export interface FuturesSymbol extends SymbolInfo {
  onboardDate?: number | undefined;
}

interface RawExchangeSymbol {
  symbol: string;
  status: string;
  contractType: string;
  quoteAsset: string;
  baseAsset: string;
  onboardDate?: number;
}

/** status=TRADING, quoteAsset=USDT, contractType=PERPETUAL only. */
export function filterUsdtPerpetuals(raw: { symbols?: RawExchangeSymbol[] }): FuturesSymbol[] {
  return (raw.symbols ?? [])
    .filter((s) => s.status === "TRADING" && s.quoteAsset === "USDT" && s.contractType === "PERPETUAL")
    .map((s) => ({ symbol: s.symbol, base: s.baseAsset, quote: "USDT", name: s.baseAsset, onboardDate: s.onboardDate }));
}

export const UNIVERSE_TTL_MS = 30 * 60_000;
let universeCache: { at: number; symbols: FuturesSymbol[] } | null = null;
const invalidSymbols = new Set<string>();

export function markSymbolInvalid(symbol: string) {
  invalidSymbols.add(symbol);
}

export async function fetchUsdtPerpetualUniverse(force = false): Promise<{ symbols: FuturesSymbol[]; fetchedAt: number }> {
  const now = Date.now();
  if (!force && universeCache && now - universeCache.at < UNIVERSE_TTL_MS) {
    return { symbols: universeCache.symbols.filter((s) => !invalidSymbols.has(s.symbol)), fetchedAt: universeCache.at };
  }
  const res = await binanceScheduler.fetch(`${FAPI_BASE}/fapi/v1/exchangeInfo`, 1);
  if (!res.ok) throw new Error(`Binance exchangeInfo failed (${res.status})`);
  const symbols = filterUsdtPerpetuals(await res.json());
  invalidSymbols.clear(); // fresh listing supersedes previous invalid marks
  universeCache = { at: now, symbols };
  return { symbols, fetchedAt: now };
}

/** 24h quote volume per symbol (one all-symbol call, weight 40) for ranking. */
export async function fetchQuoteVolumes(): Promise<Map<string, number>> {
  const res = await binanceScheduler.fetch(`${FAPI_BASE}/fapi/v1/ticker/24hr`, 40);
  if (!res.ok) throw new Error(`Binance 24h ticker failed (${res.status})`);
  const rows = (await res.json()) as { symbol: string; quoteVolume: string }[];
  return new Map(rows.map((r) => [r.symbol, Number(r.quoteVolume)]));
}

// ---------- Derivatives evidence ----------

export interface PremiumIndex {
  symbol: string;
  markPrice: number;
  lastFundingRate: number;
  nextFundingTime: number;
  /** Exchange timestamp of the observation. */
  time: number;
}

/** All-symbol mark price + funding (weight 10). */
export async function fetchPremiumIndexAll(): Promise<Map<string, PremiumIndex>> {
  const res = await binanceScheduler.fetch(`${FAPI_BASE}/fapi/v1/premiumIndex`, 10);
  if (!res.ok) throw new Error(`Binance premiumIndex failed (${res.status})`);
  const rows = (await res.json()) as { symbol: string; markPrice: string; lastFundingRate: string; nextFundingTime: number; time: number }[];
  return new Map(
    rows.map((r) => [
      String(r.symbol),
      {
        symbol: String(r.symbol),
        markPrice: Number(r.markPrice),
        lastFundingRate: Number(r.lastFundingRate),
        nextFundingTime: Number(r.nextFundingTime),
        time: Number(r.time),
      },
    ]),
  );
}

export interface OpenInterestPoint {
  time: number;
  openInterest: number;
  openInterestValue?: number;
}

export async function fetchOpenInterest(symbol: string): Promise<OpenInterestPoint> {
  const res = await binanceScheduler.fetch(`${FAPI_BASE}/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`, 1);
  if (!res.ok) throw new Error(`Binance openInterest failed (${res.status})`);
  const r = (await res.json()) as { openInterest: string; time: number };
  return { time: Number(r.time), openInterest: Number(r.openInterest) };
}

/** 5m OI history (Binance keeps ~1 month). */
export async function fetchOpenInterestHist(symbol: string, limit = 13): Promise<OpenInterestPoint[]> {
  const res = await binanceScheduler.fetch(
    `${FAPI_BASE}/futures/data/openInterestHist?symbol=${encodeURIComponent(symbol)}&period=5m&limit=${limit}`,
    1,
  );
  if (!res.ok) throw new Error(`Binance openInterestHist failed (${res.status})`);
  const rows = (await res.json()) as { timestamp: number; sumOpenInterest: string; sumOpenInterestValue: string }[];
  return rows
    .map((r) => ({ time: Number(r.timestamp), openInterest: Number(r.sumOpenInterest), openInterestValue: Number(r.sumOpenInterestValue) }))
    .sort((a, b) => a.time - b.time);
}

export const binanceFuturesDataSource: MarketDataSource = {
  id: "binance-futures",
  label: "Binance USD-M perpetuals (live, public)",
  isDemo: false,
  async listSymbols(): Promise<SymbolInfo[]> {
    return (await fetchUsdtPerpetualUniverse()).symbols;
  },
  getCandles: (req) => fetchFuturesKlines(req),
};

export type { Timeframe };
