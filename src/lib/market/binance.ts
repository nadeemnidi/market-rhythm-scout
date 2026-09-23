/**
 * Binance public market data source.
 *
 * Uses only public REST endpoints (no API key, no signing, read-only), so it can
 * be switched on from Settings without any credentials. It implements the same
 * `MarketDataSource` interface as the DEMO source, so no UI change is needed.
 *
 * If the endpoint is unreachable (region block, CORS, rate limit) the call
 * throws and the UI surfaces the error instead of inventing prices.
 */
import type { Candle, CandleRequest, MarketDataSource, SymbolInfo } from "@/lib/types";
import { DEMO_SYMBOLS } from "./demo";

const BASE = "https://api.binance.com";

const INTERVAL_MAP = {
  "5m": "5m",
  "15m": "15m",
  "1h": "1h",
  "4h": "4h",
} as const;

type RawKline = [number, string, string, string, string, string, ...unknown[]];

export const binanceDataSource: MarketDataSource = {
  id: "binance",
  label: "Binance public API (live)",
  isDemo: false,

  async listSymbols(): Promise<SymbolInfo[]> {
    // The watchlist universe is intentionally identical to DEMO so switching
    // sources does not change navigation or stored signals.
    return DEMO_SYMBOLS;
  },

  async getCandles({ symbol, timeframe, limit }: CandleRequest): Promise<Candle[]> {
    const url = `${BASE}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${INTERVAL_MAP[timeframe]}&limit=${Math.min(limit, 1000)}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Binance request failed (${res.status}). Falling back requires DEMO mode.`);
    }
    const raw = (await res.json()) as RawKline[];
    return raw.map((k) => ({
      time: k[0],
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
  },
};
