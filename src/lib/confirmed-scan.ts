/**
 * Confirmed-only scanner orchestration (browser, public REST).
 * Rotates through the full Binance USDT-perpetual universe in bounded batches;
 * derivatives and cross-venue evidence are fetched only for symbols whose
 * closed-candle setup and market conditions already pass.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { closedOnly, feedHealth } from "@/lib/market/candles";
import {
  fetchFuturesKlines,
  fetchOpenInterestHist,
  fetchPremiumIndexAll,
  fetchQuoteVolumes,
  fetchUsdtPerpetualUniverse,
  InvalidSymbolError,
  markSymbolInvalid,
  type FuturesSymbol,
  type PremiumIndex,
} from "@/lib/market/binance-futures";
import { binanceScheduler, bybitScheduler, okxScheduler, type SchedulerStatus } from "@/lib/market/scheduler";
import {
  fetchBybitCandles,
  fetchBybitInstruments,
  fetchOkxCandles,
  fetchOkxInstruments,
  mapToBybit,
  mapToOkx,
  type BybitInstrument,
  type OkxInstrument,
} from "@/lib/market/venues";
import { syncExchangeClock } from "@/lib/market/server-time";
import { evaluateConfirmed, type ConfirmedEvaluation, type TfInput, type VenueEvidence } from "@/lib/strategy/confirm";
import type { EngineSettings, Timeframe } from "@/lib/types";

const LIMITS: Record<Timeframe, number> = { "5m": 99, "15m": 300, "1h": 300, "4h": 300 };

function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

async function loadTf(symbol: string, tf: Timeframe, now: number): Promise<TfInput> {
  try {
    const raw = await fetchFuturesKlines({ symbol, timeframe: tf, limit: LIMITS[tf] });
    const candles = closedOnly(raw, tf, now);
    return { candles, health: feedHealth({ candles, tf, now, minCandles: tf === "5m" ? 30 : 60 }) };
  } catch (e) {
    if (e instanceof InvalidSymbolError) markSymbolInvalid(symbol);
    return { candles: [], health: feedHealth({ candles: null, tf, now, error: errMsg(e) }) };
  }
}

interface SharedEvidence {
  premium: Map<string, PremiumIndex> | null;
  premiumError: string | null;
  okx: OkxInstrument[] | null;
  okxError: string | null;
  bybit: BybitInstrument[] | null;
  bybitError: string | null;
}

async function venueEvidence(sym: FuturesSymbol, shared: SharedEvidence, now: number): Promise<VenueEvidence[]> {
  const out: VenueEvidence[] = [];
  const jobs: Promise<void>[] = [];
  const okxId = shared.okx ? mapToOkx(sym.base, shared.okx) : null;
  const byId = shared.bybit ? mapToBybit(sym.symbol, shared.bybit) : null;
  const add = (venue: "okx" | "bybit", instrument: string | null, listErr: string | null, fn: () => Promise<import("@/lib/types").Candle[]>) => {
    if (!instrument) {
      out.push({ venue, instrument: null, candles: null, health: null, error: listErr ?? null });
      return;
    }
    jobs.push(
      fn()
        .then((raw) => {
          const candles = closedOnly(raw, "15m", now);
          out.push({ venue, instrument, candles, health: feedHealth({ candles, tf: "15m", now, minCandles: 30 }) });
        })
        .catch((e) => {
          out.push({ venue, instrument, candles: null, health: null, error: errMsg(e) });
        }),
    );
  };
  add("okx", okxId, shared.okxError, () => fetchOkxCandles(okxId!, "15m"));
  add("bybit", byId, shared.bybitError, () => fetchBybitCandles(byId!, "15m"));
  await Promise.all(jobs);
  return out.sort((a, b) => a.venue.localeCompare(b.venue));
}

export async function scanSymbol(sym: FuturesSymbol, shared: SharedEvidence, settings: EngineSettings): Promise<ConfirmedEvaluation> {
  const clock = await syncExchangeClock();
  // No local-clock fallback: when clock is not ok, NaN makes closedOnly keep nothing and the gate fails closed.
  const now = clock.ok && clock.now !== null ? clock.now : Number.NaN;
  const tfList: Timeframe[] = ["5m", "15m", "1h", "4h"];
  const loaded = await Promise.all(tfList.map((tf) => loadTf(sym.symbol, tf, now)));
  const tfs = Object.fromEntries(tfList.map((tf, i) => [tf, loaded[i]!])) as Record<Timeframe, TfInput>;
  const first = evaluateConfirmed({ symbol: sym.symbol, tfs, derivatives: null, venues: null, settings, clock });
  if (!first.needsEvidence) return first;

  let oiHist = null;
  let oiError: string | null = null;
  try {
    oiHist = await fetchOpenInterestHist(sym.symbol, 13);
  } catch (e) {
    oiError = errMsg(e);
  }
  const venues = await venueEvidence(sym, shared, now);
  return evaluateConfirmed({
    symbol: sym.symbol,
    tfs,
    derivatives: { premium: shared.premium?.get(sym.symbol) ?? null, premiumError: shared.premiumError, oiHist, oiError },
    venues,
    settings,
    clock: await syncExchangeClock(),
  });
}

export interface ScannerState {
  universe: FuturesSymbol[];
  universeFetchedAt: number | null;
  universeError: string | null;
  results: Record<string, ConfirmedEvaluation>;
  cursor: number;
  running: boolean;
  lastBatchAt: number | null;
  schedulers: SchedulerStatus[];
  venueErrors: { okx: string | null; bybit: string | null; premium: string | null };
}

export function useUniverse() {
  return useQuery({
    queryKey: ["usdt-perp-universe"],
    queryFn: async () => {
      const { symbols, fetchedAt } = await fetchUsdtPerpetualUniverse();
      let vols: Map<string, number> | null = null;
      try {
        vols = await fetchQuoteVolumes();
      } catch {
        vols = null; // ranking only; order falls back to listing order
      }
      const ranked = vols ? [...symbols].sort((a, b) => (vols!.get(b.symbol) ?? 0) - (vols!.get(a.symbol) ?? 0)) : symbols;
      return { symbols: ranked, fetchedAt };
    },
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
    retry: 1,
  });
}

/** Scans the next `batchSize` symbols every `intervalSec`, rotating through the whole universe. */
export function useConfirmedScanner(settings: EngineSettings & { scanIntervalSec: number; scanBatchSize: number }, enabled = true) {
  const universe = useUniverse();
  const [results, setResults] = useState<Record<string, ConfirmedEvaluation>>({});
  const [cursor, setCursor] = useState(0);
  const [running, setRunning] = useState(false);
  const [lastBatchAt, setLastBatchAt] = useState<number | null>(null);
  const [venueErrors, setVenueErrors] = useState<ScannerState["venueErrors"]>({ okx: null, bybit: null, premium: null });
  const cursorRef = useRef(0);
  const busy = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const runBatch = useCallback(async () => {
    const list = universe.data?.symbols;
    if (!list || list.length === 0 || busy.current) return;
    busy.current = true;
    setRunning(true);
    try {
      const shared: SharedEvidence = { premium: null, premiumError: null, okx: null, okxError: null, bybit: null, bybitError: null };
      await Promise.all([
        fetchPremiumIndexAll().then((m) => (shared.premium = m)).catch((e) => (shared.premiumError = errMsg(e))),
        fetchOkxInstruments().then((l) => (shared.okx = l)).catch((e) => (shared.okxError = errMsg(e))),
        fetchBybitInstruments().then((l) => (shared.bybit = l)).catch((e) => (shared.bybitError = errMsg(e))),
      ]);
      setVenueErrors({ okx: shared.okxError, bybit: shared.bybitError, premium: shared.premiumError });
      const size = Math.max(1, Math.min(settingsRef.current.scanBatchSize, list.length));
      const start = cursorRef.current % list.length;
      const batch = Array.from({ length: size }, (_, i) => list[(start + i) % list.length]!);
      const evals = await Promise.all(batch.map((s) => scanSymbol(s, shared, settingsRef.current)));
      setResults((prev) => {
        const next = { ...prev };
        for (const e of evals) next[e.symbol] = e;
        return next;
      });
      cursorRef.current = (start + size) % list.length;
      setCursor(cursorRef.current);
      setLastBatchAt(Date.now());
    } finally {
      busy.current = false;
      setRunning(false);
    }
  }, [universe.data]);

  useEffect(() => {
    if (!enabled || !universe.data) return;
    void runBatch();
    const id = setInterval(() => void runBatch(), Math.max(30, settings.scanIntervalSec) * 1000);
    return () => clearInterval(id);
  }, [enabled, universe.data, runBatch, settings.scanIntervalSec]);

  const [schedulers, setSchedulers] = useState<SchedulerStatus[]>([]);
  useEffect(() => {
    const id = setInterval(() => setSchedulers([binanceScheduler.status(), okxScheduler.status(), bybitScheduler.status()]), 2000);
    return () => clearInterval(id);
  }, []);

  return { universe, results, cursor, running, lastBatchAt, schedulers, venueErrors, runBatch };
}

/** One-off evaluation for the detail page. */
export function useConfirmedSymbol(symbol: string, settings: EngineSettings) {
  return useQuery({
    queryKey: ["confirmed", symbol, settings.minRiskReward, settings.volumeSpikeRatio],
    queryFn: async () => {
      const { symbols } = await fetchUsdtPerpetualUniverse();
      const sym = symbols.find((s) => s.symbol === symbol);
      if (!sym) throw new Error(`${symbol} is not a TRADING USDT perpetual on Binance USD-M`);
      const shared: SharedEvidence = { premium: null, premiumError: null, okx: null, okxError: null, bybit: null, bybitError: null };
      await Promise.all([
        fetchPremiumIndexAll().then((m) => (shared.premium = m)).catch((e) => (shared.premiumError = errMsg(e))),
        fetchOkxInstruments().then((l) => (shared.okx = l)).catch((e) => (shared.okxError = errMsg(e))),
        fetchBybitInstruments().then((l) => (shared.bybit = l)).catch((e) => (shared.bybitError = errMsg(e))),
      ]);
      return scanSymbol(sym, shared, settings);
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: 0,
  });
}
