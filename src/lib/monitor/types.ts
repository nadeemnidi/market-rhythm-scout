import type { OrderFlowSnapshot } from "./orderflow";
import type { Timeframe } from "@/lib/types";

export interface FuturesSignalCard {
  id: string;
  symbol: string;
  /** Optional for backward-compatible display; alerts require exactly CONFIRMED. */
  status?: "CONFIRMED" | "UNCONFIRMED" | "NO_TRADE" | "LONG" | "SHORT" | "WAIT" | string | undefined;
  /** Explicit completed trigger-candle open time; candleCloseTime is not a substitute. */
  triggerCandleTime?: number | null;
  breakLevel?: number | null;
  direction: "LONG" | "SHORT";
  timeframe: Timeframe;
  /** Rule-based score 0-100. Not a probability. */
  score: number;
  entryZone: [number, number];
  entry: number;
  stopLoss: number;
  takeProfits: [number, number, number];
  riskReward: number;
  reasons: string[];
  warnings: string[];
  orderFlow: OrderFlowSnapshot | null;
  orderFlowAgrees: boolean | null;
  createdAt: number;
  /** Close time of the candle that triggered it. */
  candleCloseTime: number;
  source: "binance-usdm-public";
}

export interface MonitorHealth {
  status: "ok" | "degraded" | "starting";
  connected: boolean;
  startedAt: number;
  lastEventAt: number | null;
  lastSignalAt: number | null;
  reconnects: number;
  symbols: string[];
  timeframes: Timeframe[];
  telegramConfigured: boolean;
  cooldownMinutes: number;
  version: string;
}
