import type { Signal } from "@/lib/types";
import type { OrderFlowSnapshot } from "./orderflow";
import type { FuturesSignalCard } from "./types";

/**
 * Convert a directional engine Signal into an alert card. Entry zone is
 * entry ± `zoneAtrFraction` × ATR-risk so users don't chase a single tick.
 */
export function toSignalCard(
  signal: Signal,
  orderFlow: OrderFlowSnapshot | null,
  candleCloseTime: number,
  zoneFraction = 0.15,
): FuturesSignalCard | null {
  if (signal.direction === "WAIT" || !signal.levels) return null;
  const l = signal.levels;
  const half = l.riskPerUnit * zoneFraction;
  const warnings = [...signal.warnings];
  let agrees: boolean | null = null;
  if (orderFlow && orderFlow.trades > 0) {
    agrees =
      signal.direction === "LONG" ? orderFlow.bias === "buy" : orderFlow.bias === "sell";
    if (!agrees) warnings.push(`orderflow_not_confirming:${orderFlow.bias}`);
  } else {
    warnings.push("orderflow_unavailable");
  }
  return {
    id: `${signal.symbol}-${signal.triggerTimeframe}-${signal.direction}-${candleCloseTime}`,
    symbol: signal.symbol,
    direction: signal.direction,
    timeframe: signal.triggerTimeframe,
    score: signal.score,
    entry: l.entry,
    entryZone: [l.entry - half, l.entry + half],
    stopLoss: l.stopLoss,
    takeProfits: [l.takeProfit1, l.takeProfit2, l.takeProfit3],
    riskReward: l.riskReward,
    reasons: signal.reasons,
    warnings,
    orderFlow,
    orderFlowAgrees: agrees,
    createdAt: signal.createdAt,
    candleCloseTime,
    source: "binance-usdm-public",
  };
}
