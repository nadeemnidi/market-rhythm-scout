import { describe, expect, it } from "vitest";
import { aggregateUtcH3 } from "@/lib/backtest/aggregate-h3";
import type { Candle } from "@/lib/types";

const HOUR = 60 * 60 * 1_000;

function bar(time: number, values: Partial<Candle> = {}): Candle {
  return {
    time, open: 10, high: 12, low: 8, close: 11, volume: 5,
    quoteVolume: 50, takerBuyVolume: 2, closeTime: time + HOUR - 1,
    ...values,
  };
}

describe("UTC H3 aggregation", () => {
  it("aggregates exactly three consecutive UTC hours", () => {
    const bars = [bar(2 * HOUR, { close: 13 }), bar(0, { open: 9 }), bar(HOUR, { high: 15, low: 7 })];
    expect(aggregateUtcH3(bars)).toEqual([{
      time: 0, open: 9, high: 15, low: 7, close: 13, volume: 15,
      quoteVolume: 150, takerBuyVolume: 6, closeTime: 3 * HOUR - 1,
    }]);
  });

  it("rejects incomplete groups and gaps", () => {
    const bars = [bar(0), bar(HOUR), bar(3 * HOUR), bar(4 * HOUR), bar(5 * HOUR)];
    expect(aggregateUtcH3(bars)).toEqual([]);
  });

  it("rejects duplicate hours rather than creating a false H3 candle", () => {
    expect(aggregateUtcH3([bar(0), bar(0), bar(HOUR), bar(2 * HOUR)])).toEqual([]);
  });

  it("does not invent optional volume fields when one source bar lacks them", () => {
    const bars = [bar(0), bar(HOUR, { quoteVolume: undefined }), bar(2 * HOUR)];
    const [h3] = aggregateUtcH3(bars);
    expect(h3.quoteVolume).toBeUndefined();
    expect(h3.takerBuyVolume).toBe(6);
  });
});
