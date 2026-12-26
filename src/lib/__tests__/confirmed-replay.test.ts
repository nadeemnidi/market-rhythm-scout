import { describe, expect, it } from "vitest";
import { runConfirmedReplay } from "@/lib/backtest/confirmed-replay";
import type { Candle, Timeframe } from "@/lib/types";

function candles(tf: Timeframe, count: number, step: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const time = 1_700_000_000_000 + i * step;
    const close = 100 + Math.sin(i / 4);
    return { time, open: close - 0.1, high: close + 0.5, low: close - 0.5, close, volume: 100 };
  });
}

describe("confirmed historical replay", () => {
  it("fails closed when historical timeframe and external evidence are unavailable", () => {
    const m15 = candles("15m", 65, 15 * 60_000);
    const empty = [] as Candle[];
    const result = runConfirmedReplay({
      config: {
        symbol: "BTCUSDT", startingEquity: 100, riskPerTradePct: 1,
        feePctPerSide: 0.04, slippagePctPerSide: 0.02, maxBarsInTrade: 48,
      },
      candles: {
        "5m": empty, "15m": m15, "1h": empty, "4h": empty,
      },
      evidenceAt: () => ({ derivatives: null, venues: null }),
    });
    expect(result.totalTrades).toBe(0);
    expect(result.unconfirmedBars).toBeGreaterThan(0);
    expect(result.confirmedCandidates).toBe(0);
    expect(result.evidenceMissingBars).toBeGreaterThan(0);
    expect(result.endingEquity).toBe(100);
  });

  it("returns an empty, explicit research result for an empty dataset", () => {
    const empty = [] as Candle[];
    const result = runConfirmedReplay({
      config: {
        symbol: "ETHUSDT", startingEquity: 100, riskPerTradePct: 1,
        feePctPerSide: 0.04, slippagePctPerSide: 0.02, maxBarsInTrade: 48,
      },
      candles: { "5m": empty, "15m": empty, "1h": empty, "4h": empty },
      evidenceAt: () => ({ derivatives: null, venues: null }),
    });
    expect(result.totalTrades).toBe(0);
    expect(result.barsEvaluated).toBe(0);
    expect(result.dataStart).toBeNull();
    expect(result.dataEnd).toBeNull();
  });
});
