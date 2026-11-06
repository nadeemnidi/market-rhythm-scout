/**
 * Orchestration layer: fetch candles from the configured data source, build the
 * multi-timeframe indicator contexts and run the rule engine.
 */
import { useQuery } from "@tanstack/react-query";
import { getDataSource } from "@/lib/market";
import { closedOnly } from "@/lib/market/candles";
import { buildTimeframeContext, generateSignal, type TimeframeContexts } from "@/lib/strategy";
import type { AppSettings, Candle, Signal, Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export interface SymbolAnalysis {
  symbol: string;
  candles: Partial<Record<Timeframe, Candle[]>>;
  contexts: TimeframeContexts;
  signal: Signal;
  isDemoData: boolean;
}

export async function analyzeSymbol(
  symbol: string,
  settings: AppSettings,
  triggerTimeframe: Timeframe = "5m",
): Promise<SymbolAnalysis> {
  const source = getDataSource(settings.dataSource);
  const candles: Partial<Record<Timeframe, Candle[]>> = {};
  const contexts: TimeframeContexts = {};

  for (const tf of TIMEFRAMES) {
    // Forming candle excluded: indicators/signals use closed candles only.
    const data = closedOnly(await source.getCandles({ symbol, timeframe: tf, limit: 300 }), tf);
    candles[tf] = data;
    contexts[tf] = buildTimeframeContext(tf, data, settings);
  }

  const signal = generateSignal({
    symbol,
    contexts,
    settings,
    triggerTimeframe,
    dataSource: source.id,
    isDemoData: source.isDemo,
  });

  return { symbol, candles, contexts, signal, isDemoData: source.isDemo };
}

export function useSymbolAnalysis(
  symbol: string,
  settings: AppSettings,
  triggerTimeframe: Timeframe = "5m",
) {
  return useQuery({
    queryKey: ["analysis", symbol, settings.dataSource, triggerTimeframe, settings.minScore, settings.atrStopMultiple],
    queryFn: () => analyzeSymbol(symbol, settings, triggerTimeframe),
    refetchInterval: settings.scanIntervalSec * 1000,
    staleTime: 15_000,
  });
}

export function useScan(
  symbols: string[],
  settings: AppSettings,
  triggerTimeframe: Timeframe = "5m",
) {
  return useQuery({
    queryKey: ["scan", symbols.join(","), settings.dataSource, triggerTimeframe, settings.minScore],
    queryFn: async () => {
      const results: SymbolAnalysis[] = [];
      for (const s of symbols) {
        results.push(await analyzeSymbol(s, settings, triggerTimeframe));
      }
      return results;
    },
    refetchInterval: settings.scanIntervalSec * 1000,
    staleTime: 15_000,
  });
}
