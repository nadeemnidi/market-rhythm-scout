/**
 * Binance USD-M (USDT-margined perpetual) public market data — REST, read-only,
 * no API key. Used by the in-browser analysis pages. The always-on 24/7
 * monitor lives in /worker and uses the WebSocket streams instead.
 *
 * Note: Binance blocks some regions (HTTP 451/403). Errors are surfaced, never
 * replaced with invented prices.
 */
import type { Candle, CandleRequest, MarketDataSource, SymbolInfo } from "@/lib/types";
import { DEMO_SYMBOLS } from "./demo";

export const FAPI_BASE = "https://fapi.binance.com";
export const FSTREAM_BASE = "wss://fstream.binance.com";

type RawKline = [number, string, string, string, string, string, ...unknown[]];

export function parseKlines(raw: RawKline[]): Candle[] {
  return raw.map((k) => ({
    time: k[0],
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5]),
  }));
}

export async function fetchFuturesKlines(
  { symbol, timeframe, limit }: CandleRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<Candle[]> {
  const url = `${FAPI_BASE}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&limit=${Math.min(limit, 1500)}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Binance futures klines failed (${res.status}) for ${symbol} ${timeframe}`);
  return parseKlines((await res.json()) as RawKline[]);
}

export const binanceFuturesDataSource: MarketDataSource = {
  id: "binance-futures",
  label: "Binance USD-M perpetuals (live, public)",
  isDemo: false,
  async listSymbols(): Promise<SymbolInfo[]> {
    return DEMO_SYMBOLS;
  },
  getCandles: (req) => fetchFuturesKlines(req),
};
