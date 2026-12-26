import { describe, expect, it } from "vitest";
import { getHistoricalJson, getOiWindowEnd } from "./confirmed-history";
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


describe("Binance open-interest time windows", () => {
  it("caps each request at 500 five-minute records", () => {
    expect(getOiWindowEnd(1_000, 1_000_000_000)).toBe(1_000 + 500 * 5 * 60_000 - 1);
  });

  it("uses the requested end when the remaining window is shorter", () => {
    expect(getOiWindowEnd(1_000, 100_000)).toBe(100_000);
  });

  it("rejects an invalid time window", () => {
    expect(() => getOiWindowEnd(2_000, 1_000)).toThrow("Invalid open-interest time window");
  });
});
