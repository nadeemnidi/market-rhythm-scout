import { describe, expect, it } from "vitest";
import { mapToBybit, parseBybitCandles } from "@/lib/market/venues";

const instrument = {
  symbol: "BTCUSDT",
  status: "Trading",
  quoteCoin: "USDT",
  contractType: "LinearPerpetual",
  baseCoin: "BTC",
};

describe("Bybit public kline parsing", () => {
  it("parses newest-first rows into ascending candles with close and quote volume", () => {
    const candles = parseBybitCandles(
      [
        ["900000", "102", "104", "101", "103", "12.5", "1280.25"],
        ["0", "100", "103", "99", "102", "10", "1010"],
      ],
      "15m",
    );
    expect(candles).toEqual([
      {
        time: 0,
        open: 100,
        high: 103,
        low: 99,
        close: 102,
        volume: 10,
        quoteVolume: 1010,
        closeTime: 899_999,
      },
      {
        time: 900_000,
        open: 102,
        high: 104,
        low: 101,
        close: 103,
        volume: 12.5,
        quoteVolume: 1280.25,
        closeTime: 1_799_999,
      },
    ]);
  });

  it("drops malformed or incomplete rows instead of manufacturing numeric values", () => {
    const candles = parseBybitCandles(
      [
        ["900000", "102", "104", "101", "103", "12.5", "1280.25"],
        ["1800000", "not-a-price", "104", "101", "103", "12.5", "1280.25"],
        ["2700000", "102", "104"],
        [],
      ],
      "15m",
    );
    expect(candles.map((candle) => candle.time)).toEqual([900_000]);
    expect(candles.every((candle) => Object.values(candle).every(Number.isFinite))).toBe(true);
  });
});

describe("Bybit exact instrument mapping", () => {
  it.each([
    [{ ...instrument, quoteCoin: "USDC" }],
    [{ ...instrument, contractType: "InversePerpetual" }],
    [{ ...instrument, baseCoin: "WBTC" }],
    [{ ...instrument, status: "Closed" }],
  ])("rejects non-equivalent instrument %#", (candidate) => {
    expect(mapToBybit("BTCUSDT", [candidate])).toBeNull();
  });

  it("accepts only the exact live USDT linear perpetual", () => {
    expect(mapToBybit("BTCUSDT", [instrument])).toBe("BTCUSDT");
  });
});
