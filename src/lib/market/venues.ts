/**
 * Read-only public adapters for independent confirmation venues:
 * OKX SWAP (linear USDT) and Bybit V5 linear perpetuals.
 *
 * Mapping is by exact instrument identity; anything ambiguous (e.g. Binance
 * `1000PEPEUSDT` vs OKX `PEPE-USDT-SWAP`, different multipliers) is reported as
 * unmapped and therefore cannot confirm.
 */
import type { Candle, Timeframe } from "@/lib/types";
import { timeframeMs } from "./candles";
import { bybitScheduler, okxScheduler } from "./scheduler";

export type VenueId = "okx" | "bybit";

export const OKX_BASE = "https://www.okx.com";
export const BYBIT_BASE = "https://api.bybit.com";

const OKX_BAR: Record<Timeframe, string> = { "5m": "5m", "15m": "15m", "1h": "1H", "4h": "4H" };
const BYBIT_INTERVAL: Record<Timeframe, string> = { "5m": "5", "15m": "15", "1h": "60", "4h": "240" };

export interface OkxInstrument {
  instId: string;
  uly?: string;
  settleCcy: string;
  ctType: string;
  state: string;
  ctValCcy?: string;
}

export interface BybitInstrument {
  symbol: string;
  status: string;
  quoteCoin: string;
  contractType: string;
  baseCoin: string;
}

/** Binance base asset -> OKX instId, only for live linear USDT swaps with the same base. */
export function mapToOkx(binanceBase: string, instruments: OkxInstrument[]): string | null {
  const id = `${binanceBase}-USDT-SWAP`;
  const hit = instruments.find((i) => i.instId === id && i.state === "live" && i.settleCcy === "USDT" && i.ctType === "linear");
  return hit ? hit.instId : null;
}

/** Binance symbol -> Bybit symbol, only for Trading USDT LinearPerpetual with identical name. */
export function mapToBybit(binanceSymbol: string, instruments: BybitInstrument[]): string | null {
  const hit = instruments.find(
    (i) =>
      i.symbol === binanceSymbol &&
      i.baseCoin === binanceSymbol.slice(0, -"USDT".length) &&
      i.status === "Trading" &&
      i.quoteCoin === "USDT" &&
      i.contractType === "LinearPerpetual",
  );
  return hit ? hit.symbol : null;
}

/** OKX rows: [ts,o,h,l,c,vol,volCcy,volCcyQuote,confirm], newest first. Keeps confirm=1 only. */
export function parseOkxCandles(rows: string[][], tf: Timeframe): Candle[] {
  return rows
    .filter((r) => r[8] === "1")
    .map((r) => ({
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[6] ?? r[5]),
      closeTime: Number(r[0]) + timeframeMs(tf) - 1,
    }))
    .sort((a, b) => a.time - b.time);
}

/** Bybit rows: [start,o,h,l,c,volume,turnover], newest first. */
export function parseBybitCandles(rows: string[][], tf: Timeframe): Candle[] {
  return rows
    .filter((r) => r.length >= 7 && r.slice(0, 7).every((value) => value.trim() !== "" && Number.isFinite(Number(value))))
    .map((r) => ({
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
      quoteVolume: Number(r[6]),
      closeTime: Number(r[0]) + timeframeMs(tf) - 1,
    }))
    .sort((a, b) => a.time - b.time);
}

const INSTR_TTL = 30 * 60_000;
let okxInstr: { at: number; list: OkxInstrument[] } | null = null;
let bybitInstr: { at: number; list: BybitInstrument[] } | null = null;

export async function fetchOkxInstruments(): Promise<OkxInstrument[]> {
  if (okxInstr && Date.now() - okxInstr.at < INSTR_TTL) return okxInstr.list;
  const res = await okxScheduler.fetch(`${OKX_BASE}/api/v5/public/instruments?instType=SWAP`, 1);
  if (!res.ok) throw new Error(`OKX instruments failed (${res.status})`);
  const j = (await res.json()) as { code: string; data: OkxInstrument[] };
  if (j.code !== "0") throw new Error(`OKX instruments error code ${j.code}`);
  okxInstr = { at: Date.now(), list: j.data };
  return j.data;
}

export async function fetchBybitInstruments(): Promise<BybitInstrument[]> {
  if (bybitInstr && Date.now() - bybitInstr.at < INSTR_TTL) return bybitInstr.list;
  const list: BybitInstrument[] = [];
  let cursor = "";
  for (let page = 0; page < 10; page++) {
    const res = await bybitScheduler.fetch(
      `${BYBIT_BASE}/v5/market/instruments-info?category=linear&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      1,
    );
    if (!res.ok) throw new Error(`Bybit instruments failed (${res.status})`);
    const j = (await res.json()) as { retCode: number; result: { list: BybitInstrument[]; nextPageCursor?: string } };
    if (j.retCode !== 0) throw new Error(`Bybit instruments retCode ${j.retCode}`);
    list.push(...j.result.list);
    cursor = j.result.nextPageCursor ?? "";
    if (!cursor) break;
  }
  bybitInstr = { at: Date.now(), list };
  return list;
}

export async function fetchOkxCandles(instId: string, tf: Timeframe, limit = 100): Promise<Candle[]> {
  const res = await okxScheduler.fetch(`${OKX_BASE}/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${OKX_BAR[tf]}&limit=${limit}`, 1);
  if (!res.ok) throw new Error(`OKX candles failed (${res.status})`);
  const j = (await res.json()) as { code: string; data: string[][] };
  if (j.code !== "0") throw new Error(`OKX candles error code ${j.code}`);
  return parseOkxCandles(j.data, tf);
}

export async function fetchBybitCandles(symbol: string, tf: Timeframe, limit = 100): Promise<Candle[]> {
  const res = await bybitScheduler.fetch(
    `${BYBIT_BASE}/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${BYBIT_INTERVAL[tf]}&limit=${limit}`,
    1,
  );
  if (!res.ok) throw new Error(`Bybit kline failed (${res.status})`);
  const j = (await res.json()) as { retCode: number; result: { list: string[][] } };
  if (j.retCode !== 0) throw new Error(`Bybit kline retCode ${j.retCode}`);
  return parseBybitCandles(j.result.list, tf);
}
