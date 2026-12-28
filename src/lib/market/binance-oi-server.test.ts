import { describe, expect, it } from "vitest";
import { fetchHistoricalOi } from "./binance-oi-server";

const now = Date.now();

function oiRow(timestamp: number) {
  return {
    symbol: "BTCUSDT",
    sumOpenInterest: "123.45",
    sumOpenInterestValue: "6789.01",
    timestamp,
  };
}

describe("server-side Binance OI history", () => {
  it("falls back to another official host after a browser-independent network failure", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (urls.length === 1) throw new TypeError("network unavailable");
      return Response.json([oiRow(now - 300_000), oiRow(now - 600_000)]);
    };

    const rows = await fetchHistoricalOi("BTCUSDT", now - 900_000, now, fetchImpl);

    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("fapi.binance.com");
    expect(urls[1]).toContain("fapi1.binance.com");
    expect(new URL(urls[0]!).searchParams.has("startTime")).toBe(false);
    expect(rows.map((row) => row.time)).toEqual([now - 600_000, now - 300_000]);
  });

  it("paginates backwards using the oldest timestamp and returns chronological rows", async () => {
    const from = now - 503 * 300_000;
    const firstPage = Array.from({ length: 500 }, (_, index) => oiRow(now - (index + 1) * 300_000));
    const olderPage = [oiRow(from + 300_000), oiRow(from + 600_000), oiRow(from + 900_000)];
    const urls: URL[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      return Response.json(urls.length === 1 ? firstPage : olderPage);
    };

    const rows = await fetchHistoricalOi("BTCUSDT", from, now, fetchImpl);

    expect(urls).toHaveLength(2);
    expect(Number(urls[1]!.searchParams.get("endTime"))).toBe(from + 2 * 300_000 - 1);
    expect(rows).toHaveLength(503);
    expect(rows[0]!.time).toBe(from + 300_000);
    expect(rows.at(-1)!.time).toBe(now - 300_000);
  });

  it("rejects ranges longer than Binance's one-month retention", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error("must not fetch");
    };
    await expect(
      fetchHistoricalOi("BTCUSDT", now - 31 * 24 * 60 * 60_000, now, fetchImpl),
    ).rejects.toThrow("limited to 30 days");
  });
});
