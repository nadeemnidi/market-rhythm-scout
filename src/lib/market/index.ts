import type { DataSourceId, MarketDataSource } from "@/lib/types";
import { binanceDataSource } from "./binance";
import { binanceFuturesDataSource } from "./binance-futures";
import { demoDataSource, DEMO_SYMBOLS } from "./demo";

export { DEMO_SYMBOLS, demoDataSource, generateDemoCandles } from "./demo";
export { binanceDataSource } from "./binance";
export { binanceFuturesDataSource } from "./binance-futures";

const SOURCES: Record<DataSourceId, MarketDataSource> = {
  demo: demoDataSource,
  binance: binanceDataSource,
  "binance-futures": binanceFuturesDataSource,
};

/**
 * Resolve a data source by id. DEMO is the default because no exchange
 * credentials / connectivity are assumed to exist.
 */
export function getDataSource(id: DataSourceId = "demo"): MarketDataSource {
  return SOURCES[id] ?? demoDataSource;
}

export function symbolLabel(symbol: string): string {
  const info = DEMO_SYMBOLS.find((s) => s.symbol === symbol);
  return info ? `${info.base}/${info.quote}` : symbol;
}

export function symbolName(symbol: string): string {
  return DEMO_SYMBOLS.find((s) => s.symbol === symbol)?.name ?? symbol;
}
