import { describe, expect, it } from "vitest";
import { createHistoricalEvidenceLookup, runConfirmedReplay } from "@/lib/backtest/confirmed-replay";
import type { Candle } from "@/lib/types";

function candles(count: number, step: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const time = 1_700_000_000_000 + i * step;
    const close = 100 + Math.sin(i / 4);
    return { time, open: close - 0.1, high: close + 0.5, low: close - 0.5, close, volume: 100 };
  });
}

describe("confirmed historical replay", () => {
  it("fails closed when historical timeframe and external evidence are unavailable", () => {
    const m15 = candles(65, 15 * 60_000);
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

  it("never exposes future funding, OI or venue candles to a historical decision", () => {
    const step = 15 * 60_000;
    const asOf = 30 * step + 1;
    const venueCandles = Array.from({ length: 31 }, (_, i) => ({
      time: i * step, closeTime: (i + 1) * step - 1,
      open: 100, high: 101, low: 99, close: 100, volume: 10,
    }));
    const lookup = createHistoricalEvidenceLookup({
      premium: [
        { symbol: "BTCUSDT", markPrice: 100, lastFundingRate: 0.0001, nextFundingTime: 0, time: asOf - 1 },
        { symbol: "BTCUSDT", markPrice: 200, lastFundingRate: 0.9, nextFundingTime: 0, time: asOf + 1 },
      ],
      openInterest: [
        { time: asOf - 2, openInterest: 100 },
        { time: asOf + 2, openInterest: 999 },
      ],
      venues: [{ venue: "bybit", instrument: "BTCUSDT", candles: venueCandles }],
    });
    const evidence = lookup(asOf);
    expect(evidence.derivatives?.premium?.markPrice).toBe(100);
    expect(evidence.derivatives?.oiHist?.map((point) => point.openInterest)).toEqual([100]);
    expect(evidence.venues?.[0]?.candles).toHaveLength(30);
    expect(evidence.venues?.[0]?.candles?.[29]?.time).toBe(29 * step);
  });
});
