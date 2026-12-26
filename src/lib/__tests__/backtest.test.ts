
import { describe, expect, it } from "vitest";
import {
  createCandleDatasetFingerprint,
  haveConsistentDatasets,
  matchesDirectionFilter,
} from "@/lib/backtest";
import type { BacktestRunResult } from "@/lib/backtest";
import type { Candle } from "@/lib/types";

const sampleCandles: Candle[] = [
  {
    time: 1_700_000_000_000,
    open: 100,
    high: 110,
    low: 95,
    close: 105,
    volume: 1000,
    closeTime: 1_700_000_059_999,
    quoteVolume: 105000,
    takerBuyVolume: 600,
  },
  {
    time: 1_700_000_060_000,
    open: 105,
    high: 115,
    low: 100,
    close: 112,
    volume: 1200,
  },
];

describe("Backtest direction filter", () => {
  it("allows both LONG and SHORT in BOTH mode", () => {
    expect(matchesDirectionFilter("LONG", "BOTH")).toBe(true);
    expect(matchesDirectionFilter("SHORT", "BOTH")).toBe(true);
  });

  it("allows only LONG trades in LONG_ONLY mode", () => {
    expect(matchesDirectionFilter("LONG", "LONG_ONLY")).toBe(true);
    expect(matchesDirectionFilter("SHORT", "LONG_ONLY")).toBe(false);
  });

  it("allows only SHORT trades in SHORT_ONLY mode", () => {
    expect(matchesDirectionFilter("SHORT", "SHORT_ONLY")).toBe(true);
    expect(matchesDirectionFilter("LONG", "SHORT_ONLY")).toBe(false);
  });

  it("never allows WAIT signals", () => {
    expect(matchesDirectionFilter("WAIT", "BOTH")).toBe(false);
    expect(matchesDirectionFilter("WAIT", "LONG_ONLY")).toBe(false);
    expect(matchesDirectionFilter("WAIT", "SHORT_ONLY")).toBe(false);
  });
});

describe("Backtest candle dataset consistency", () => {
  it("generates the same fingerprint for identical candle datasets", () => {
    const first = createCandleDatasetFingerprint(sampleCandles);
    const second = createCandleDatasetFingerprint(sampleCandles);

    expect(first).toBe(second);
  });

  it("detects a change in candle market data", () => {
    const changedCandles = sampleCandles.map((candle, index) =>
      index === 0 ? { ...candle, close: candle.close + 1 } : candle,
    );

    expect(createCandleDatasetFingerprint(changedCandles)).not.toBe(
      createCandleDatasetFingerprint(sampleCandles),
    );
  });

  it("detects inconsistent fingerprints between comparisons", () => {
    const result = (fingerprint: string) =>
      ({ datasetFingerprint: fingerprint }) as BacktestRunResult;

    expect(
      haveConsistentDatasets([
        result("same-data"),
        result("same-data"),
        result("same-data"),
      ]),
    ).toBe(true);

    expect(
      haveConsistentDatasets([
        result("same-data"),
        result("different-data"),
        result("same-data"),
      ]),
    ).toBe(false);
  });
});
