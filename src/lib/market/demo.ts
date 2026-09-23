/**
 * DEMO market data source.
 *
 * Generates deterministic *synthetic* OHLCV candles so the app is runnable with
 * zero configuration. These are NOT market prices and are never presented as
 * such: `isDemo` is true and the UI labels every screen with a DEMO badge.
 *
 * The generator uses a seeded PRNG plus a slow regime oscillator, so trends,
 * ranges, breakouts and volume spikes all occur — which is what the signal
 * engine needs to be exercised realistically.
 */
import type { Candle, CandleRequest, MarketDataSource, SymbolInfo } from "@/lib/types";
import { TIMEFRAME_MINUTES } from "@/lib/types";

export const DEMO_SYMBOLS: SymbolInfo[] = [
  { symbol: "BTCUSDT", base: "BTC", quote: "USDT", name: "Bitcoin" },
  { symbol: "ETHUSDT", base: "ETH", quote: "USDT", name: "Ethereum" },
  { symbol: "SOLUSDT", base: "SOL", quote: "USDT", name: "Solana" },
  { symbol: "BNBUSDT", base: "BNB", quote: "USDT", name: "BNB" },
  { symbol: "XRPUSDT", base: "XRP", quote: "USDT", name: "XRP" },
  { symbol: "ADAUSDT", base: "ADA", quote: "USDT", name: "Cardano" },
  { symbol: "AVAXUSDT", base: "AVAX", quote: "USDT", name: "Avalanche" },
  { symbol: "LINKUSDT", base: "LINK", quote: "USDT", name: "Chainlink" },
  { symbol: "DOGEUSDT", base: "DOGE", quote: "USDT", name: "Dogecoin" },
  { symbol: "DOTUSDT", base: "DOT", quote: "USDT", name: "Polkadot" },
  { symbol: "ARBUSDT", base: "ARB", quote: "USDT", name: "Arbitrum" },
  { symbol: "OPUSDT", base: "OP", quote: "USDT", name: "Optimism" },
];

/**
 * Synthetic starting levels for the simulation only (order-of-magnitude scale so
 * charts and tick sizes look sane). Not quotes, not predictions, not market data.
 */
const DEMO_SCALE: Record<string, number> = {
  BTCUSDT: 60000,
  ETHUSDT: 3000,
  SOLUSDT: 150,
  BNBUSDT: 500,
  XRPUSDT: 0.6,
  ADAUSDT: 0.5,
  AVAXUSDT: 30,
  LINKUSDT: 15,
  DOGEUSDT: 0.15,
  DOTUSDT: 7,
  ARBUSDT: 1.2,
  OPUSDT: 2,
};

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 — small, fast, deterministic PRNG. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface DemoCandleOptions {
  symbol: string;
  timeframe: keyof typeof TIMEFRAME_MINUTES;
  limit: number;
  /** Candle close time of the most recent bar; defaults to now bucketed. */
  endTime?: number;
}

export function generateDemoCandles(opts: DemoCandleOptions): Candle[] {
  const { symbol, timeframe, limit } = opts;
  const stepMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const end = Math.floor((opts.endTime ?? Date.now()) / stepMs) * stepMs;
  const start = end - (limit - 1) * stepMs;

  const rng = makeRng(hashSeed(`${symbol}:${timeframe}:v1`));
  const scale = DEMO_SCALE[symbol] ?? 10;
  // Volatility per bar scales with the square root of the bar duration.
  const barVol = 0.004 * Math.sqrt(TIMEFRAME_MINUTES[timeframe] / 15);
  const regimeLength = 40 + Math.floor(rng() * 60);
  const regimePhase = rng() * Math.PI * 2;

  let price = scale * (0.85 + rng() * 0.3);
  const candles: Candle[] = [];

  for (let i = 0; i < limit; i++) {
    const regime = Math.sin(regimePhase + (i / regimeLength) * Math.PI);
    const drift = regime * barVol * 0.45;
    const shock = rng() < 0.012 ? gaussian(rng) * barVol * 4 : 0;
    const ret = drift + gaussian(rng) * barVol + shock;
    const open = price;
    const close = Math.max(open * (1 + ret), scale * 0.05);
    const wick = Math.abs(gaussian(rng)) * barVol * 0.8;
    const high = Math.max(open, close) * (1 + wick);
    const low = Math.min(open, close) * (1 - Math.abs(gaussian(rng)) * barVol * 0.8);
    const move = Math.abs(ret) / barVol;
    const volume =
      scale * 12 * (0.6 + rng() * 0.8) * (1 + move * 0.7) * (shock !== 0 ? 2.4 : 1);

    candles.push({
      time: start + i * stepMs,
      open: round(open),
      high: round(high),
      low: round(Math.min(low, open, close)),
      close: round(close),
      volume: Math.round(volume * 100) / 100,
    });
    price = close;
  }
  return candles;
}

function round(v: number): number {
  const digits = v >= 1000 ? 2 : v >= 1 ? 4 : 6;
  return Number(v.toFixed(digits));
}

export const demoDataSource: MarketDataSource = {
  id: "demo",
  label: "DEMO (seeded simulation)",
  isDemo: true,
  async listSymbols() {
    return DEMO_SYMBOLS;
  },
  async getCandles({ symbol, timeframe, limit }: CandleRequest) {
    return generateDemoCandles({ symbol, timeframe, limit });
  },
};
