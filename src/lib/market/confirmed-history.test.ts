import { describe, expect, it } from "vitest";
import { getHistoricalJson, getNextOiCursor } from "./confirmed-history";
import { RequestScheduler } from "./scheduler";

function scheduler(fetchImpl: typeof fetch) {
  return new RequestScheduler({
    name: "test Binance",
    budgetPerMinute: 100,
    maxConcurrent: 1,
    fetchImpl,
    now: () => 1_000,
    sleep: async () => undefined,
  });
}

describe("getHistoricalJson Binance host fallback", () => {
  it("tries the next official host after a regional block", async () => {
    const urls: string[] = [];
    const client = scheduler(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith("https://fapi.binance.com/")) {
        return new Response("{}", { status: 451 });
      }
      return new Response("[]", { status: 200 });
    });

    const result = await getHistoricalJson<unknown[]>(
      "https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT",
      client,
    );

    expect(result).toEqual([]);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain("https://fapi1.binance.com/");
  });

  it("rejects empty JSON responses from all mirror hosts", async () => {
    const urls: string[] = [];
    const client = scheduler(async (input) => {
      urls.push(String(input));
      return new Response("null", { status: 202 });
    });

    await expect(
      getHistoricalJson<unknown[]>(
        "https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT",
        client,
      ),
    ).rejects.toThrow("All Binance USD-M API hosts failed");
    expect(urls).toHaveLength(5);
  });
});


describe("Binance open-interest pagination", () => {
  it("advances using the newest timestamp when a page is newest-first", () => {
    expect(getNextOiCursor(
      [{ timestamp: 1_000 }, { timestamp: 2_000 }, { timestamp: 3_000 }],
      1_000,
    )).toBe(3_001);
  });

  it("rejects a page that cannot advance beyond the current cursor", () => {
    expect(() => getNextOiCursor(
      [{ timestamp: 900 }, { timestamp: 999 }],
      1_000,
    )).toThrow("Open-interest pagination did not advance");
  });
});
