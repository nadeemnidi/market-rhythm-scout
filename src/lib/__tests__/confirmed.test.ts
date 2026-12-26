import { describe, expect, it } from "vitest";
import { confirmedAlertKey, selectNewConfirmed } from "@/lib/alerts";
import { filterUsdtPerpetuals, parseKlines } from "@/lib/market/binance-futures";
import { closedOnly, feedHealth, timeframeMs } from "@/lib/market/candles";
import { RateLimitedError, RequestScheduler } from "@/lib/market/scheduler";
import { mapToBybit, mapToOkx, parseOkxCandles } from "@/lib/market/venues";
import { evaluateConfirmed, finish, venueConfirms, type ConfirmedEvaluation, type TfInput } from "@/lib/strategy/confirm";
import {
  detectFvgs,
  detectRetest,
  detectStructureBreaks,
  detectSweeps,
  displacementSide,
} from "@/lib/strategy/smc";
import type { Candle, SwingPoint, Timeframe } from "@/lib/types";

const k = (time: number, o: number, h: number, l: number, c: number, v = 10): Candle => ({ time, open: o, high: h, low: l, close: c, volume: v });
const sw = (index: number, kind: "high" | "low", price: number): SwingPoint => ({ index, kind, price, time: index });

function series(tf: Timeframe, n: number, now: number, closedAgo = 0): Candle[] {
  const step = timeframeMs(tf);
  const lastOpen = Math.floor(now / step) * step - step - closedAgo; // newest fully closed
  return Array.from({ length: n }, (_, i) => {
    const t = lastOpen - (n - 1 - i) * step;
    const p = 100 + Math.sin(i / 5);
    return { ...k(t, p, p + 0.5, p - 0.5, p + 0.1), closeTime: t + step - 1, takerBuyVolume: 5 };
  });
}

describe("closed-candle filtering", () => {
  it("drops the forming candle", () => {
    const now = 1_000_000_000_000;
    const step = timeframeMs("15m");
    const open = Math.floor(now / step) * step;
    const candles = [k(open - step, 1, 1, 1, 1), k(open, 1, 1, 1, 1)];
    expect(closedOnly(candles, "15m", now).map((c) => c.time)).toEqual([open - step]);
  });
  it("uses exchange closeTime when present", () => {
    expect(closedOnly([{ ...k(0, 1, 1, 1, 1), closeTime: 500 }], "5m", 400)).toHaveLength(0);
  });
  it("parses Binance kline open/close/taker fields", () => {
    const [c] = parseKlines([[0, "1", "2", "0.5", "1.5", "10", 899999, "15", 3, "6"]]);
    expect(c).toMatchObject({ closeTime: 899999, quoteVolume: 15, takerBuyVolume: 6 });
  });
});

describe("feed health fails closed", () => {
  const now = Date.UTC(2026, 0, 1, 12, 7);
  it("LIVE for fresh complete series", () => {
    expect(feedHealth({ candles: series("15m", 80, now), tf: "15m", now }).state).toBe("LIVE");
  });
  it("STALE when newest closed candle is too old", () => {
    expect(feedHealth({ candles: series("15m", 80, now, 3 * timeframeMs("15m")), tf: "15m", now }).state).toBe("STALE");
  });
  it("UNAVAILABLE on error, missing data or gaps", () => {
    expect(feedHealth({ candles: null, tf: "15m", now }).state).toBe("UNAVAILABLE");
    expect(feedHealth({ candles: [], tf: "15m", now, error: "451" }).state).toBe("UNAVAILABLE");
    const gappy = series("15m", 80, now);
    gappy.splice(70, 1);
    expect(feedHealth({ candles: gappy, tf: "15m", now }).state).toBe("UNAVAILABLE");
  });
  it("DEMO never reports LIVE", () => {
    expect(feedHealth({ candles: series("15m", 80, now), tf: "15m", now, isDemo: true }).state).toBe("DEMO");
  });
});

describe("structure detectors", () => {
  it("liquidity sweep requires wick beyond swing and close back inside", () => {
    const candles = [k(0, 105, 106, 104, 105), k(1, 105, 106, 104, 105), k(2, 102, 103, 100, 101), ...[3, 4, 5, 6].map((t) => k(t, 105, 106, 104, 105)), k(7, 101, 102, 99, 101.5)];
    const s = detectSweeps(candles, [sw(2, "low", 100)]);
    expect(s).toEqual([{ side: "bull", index: 7, level: 100, extreme: 99 }]);
    candles[7] = k(7, 101, 102, 98, 99); // closed below = break, not sweep
    expect(detectSweeps(candles, [sw(2, "low", 100)])).toEqual([]);
  });
  it("displacement is body relative to ATR, not wick", () => {
    expect(displacementSide(k(0, 100, 103.2, 99.9, 103), 2)).toBe("bull");
    expect(displacementSide(k(0, 103, 103.1, 99.8, 100), 2)).toBe("bear");
    expect(displacementSide(k(0, 100, 106, 99, 100.5), 2)).toBeNull();
    expect(displacementSide(k(0, 100, 103, 100, 103), null)).toBeNull();
  });
  it("BOS then CHoCH on closes; wick-only does not break", () => {
    const flat = (t: number) => k(t, 105, 106, 104, 105);
    const candles = [flat(0), flat(1), flat(2), flat(3), flat(4), k(5, 105, 112, 104, 106), k(6, 106, 112, 105, 111), flat(7), flat(8), flat(9), k(10, 101, 101, 95, 96)];
    const br = detectStructureBreaks(candles, [sw(1, "high", 110), sw(0, "low", 100)]);
    expect(br.map((b) => [b.kind, b.side, b.index])).toEqual([
      ["BOS", "bull", 6],
      ["CHoCH", "bear", 10],
    ]);
  });
  it("detects bullish and bearish FVGs", () => {
    expect(detectFvgs([k(0, 99, 100, 98, 99.5), k(1, 100, 104, 99.8, 103.8), k(2, 103, 105, 102, 104)])).toEqual([{ side: "bull", index: 1, low: 100, high: 102 }]);
    expect(detectFvgs([k(0, 105, 106, 104, 104.5), k(1, 104, 104, 99, 99.5), k(2, 100, 101, 98, 99)])[0]?.side).toBe("bear");
  });
  it("retest must touch the zone and close beyond; a close back through fails", () => {
    const after = [k(0, 101, 103, 101, 102), k(1, 102, 102.5, 100.1, 102)];
    expect(detectRetest(after, "bull", 100, 0, 0.2)?.index).toBe(1);
    expect(detectRetest([k(0, 101, 103, 101, 102), k(1, 101, 101, 97, 98), k(2, 98, 101, 99, 100.5)], "bull", 100, 0, 0.2)).toBeNull();
  });
});

describe("confirmed gate", () => {
  const now = Date.UTC(2026, 0, 1, 12, 7);
  const tfInput = (tf: Timeframe, closedAgo = 0): TfInput => {
    const candles = series(tf, tf === "5m" ? 99 : 300, now, closedAgo);
    return { candles, health: feedHealth({ candles, tf, now }) };
  };
  it("missing timeframe => UNCONFIRMED", () => {
    const e = evaluateConfirmed({ symbol: "BTCUSDT", tfs: { "15m": tfInput("15m") }, derivatives: null, venues: null, now });
    expect(e.status).toBe("UNCONFIRMED");
    expect(e.direction).toBeNull();
  });
  it("stale timeframe => UNCONFIRMED", () => {
    const e = evaluateConfirmed({ symbol: "BTCUSDT", tfs: { "5m": tfInput("5m"), "15m": tfInput("15m"), "1h": tfInput("1h", 3 * 3_600_000), "4h": tfInput("4h") }, derivatives: null, venues: null, now });
    expect(e.status).toBe("UNCONFIRMED");
  });
  it("fresh data without a setup => NO_TRADE, never forced", () => {
    const e = evaluateConfirmed({ symbol: "BTCUSDT", tfs: { "5m": tfInput("5m"), "15m": tfInput("15m"), "1h": tfInput("1h"), "4h": tfInput("4h") }, derivatives: null, venues: null, now });
    expect(e.status).toBe("NO_TRADE");
    expect(e.levels === null || e.status !== "CONFIRMED").toBe(true);
  });
});

describe("cross-exchange", () => {
  const live = { state: "LIVE" as const, lastClosedAt: 1, ageMs: 0, detail: "" };
  it("requires at least one venue, not every optional venue adapter", () => {
    const base: ConfirmedEvaluation = {
      symbol: "BTCUSDT", status: "UNCONFIRMED", direction: null, side: "bull",
      stage: "complete", checks: [], levels: null, triggerCandleTime: 1,
      breakLevel: 100, lastClose: 101, evaluatedAt: 1, needsEvidence: false,
    };
    const optionalVenueChecks = [
      { id: "venue_okx", group: "venue" as const, kind: "data" as const, label: "OKX optional", pass: false, detail: "unavailable" },
      { id: "venue_bybit", group: "venue" as const, kind: "data" as const, label: "Bybit optional", pass: true, detail: "confirmed" },
      { id: "venue_any", group: "venue" as const, kind: "data" as const, label: "At least one venue", pass: true, detail: "confirmed" },
    ];
    expect(finish(base, optionalVenueChecks, true).status).toBe("CONFIRMED");
    expect(finish(base, optionalVenueChecks.map((c) => c.id === "venue_any" ? { ...c, pass: false } : c), true).status).toBe("UNCONFIRMED");
  });
  const bin = k(1000, 100, 102, 99, 101);
  it("mismatched candle time, price or structure is not confirmation", () => {
    expect(venueConfirms({ venue: "okx", instrument: "X", candles: [k(900, 100, 102, 99, 101)], health: live }, "bull", 100, bin).pass).toBe(false);
    expect(venueConfirms({ venue: "okx", instrument: "X", candles: [k(1000, 100, 102, 99, 110)], health: live }, "bull", 100, bin).pass).toBe(false);
    expect(venueConfirms({ venue: "okx", instrument: "X", candles: [k(1000, 100, 102, 99, 100.5)], health: live }, "bull", 101, bin).pass).toBe(false);
    expect(venueConfirms({ venue: "okx", instrument: null, candles: null, health: null }, "bull", 100, bin).pass).toBe(false);
    expect(venueConfirms({ venue: "bybit", instrument: "X", candles: [k(1000, 100, 102, 99, 101.1)], health: { ...live, state: "STALE" } }, "bull", 100, bin).pass).toBe(false);
    expect(venueConfirms({ venue: "bybit", instrument: "X", candles: [k(1000, 100, 102, 99, 101.1)], health: live }, "bull", 100, bin).pass).toBe(true);
  });
  it("maps instruments only on exact identity", () => {
    const okx = [{ instId: "BTC-USDT-SWAP", settleCcy: "USDT", ctType: "linear", state: "live" }, { instId: "PEPE-USDT-SWAP", settleCcy: "USDT", ctType: "linear", state: "live" }];
    expect(mapToOkx("BTC", okx)).toBe("BTC-USDT-SWAP");
    expect(mapToOkx("1000PEPE", okx)).toBeNull();
    expect(mapToBybit("ETHUSDT", [{ symbol: "ETHUSDT", status: "Trading", quoteCoin: "USDT", contractType: "LinearPerpetual", baseCoin: "ETH" }])).toBe("ETHUSDT");
    expect(mapToBybit("ETHUSDT", [{ symbol: "ETHUSDT", status: "Trading", quoteCoin: "USDT", contractType: "LinearPerpetual", baseCoin: "WETH" }])).toBeNull();
    expect(mapToBybit("ETHUSDT", [{ symbol: "ETHUSDT", status: "Closed", quoteCoin: "USDT", contractType: "LinearPerpetual", baseCoin: "ETH" }])).toBeNull();
  });
  it("OKX unconfirmed candles are dropped and order is ascending", () => {
    const rows = [["2000", "1", "1", "1", "1", "1", "1", "1", "0"], ["1000", "1", "1", "1", "1", "1", "1", "1", "1"], ["0", "1", "1", "1", "1", "1", "1", "1", "1"]];
    expect(parseOkxCandles(rows, "15m").map((c) => c.time)).toEqual([0, 1000]);
  });
});

describe("universe", () => {
  it("keeps only TRADING USDT PERPETUAL", () => {
    const out = filterUsdtPerpetuals({
      symbols: [
        { symbol: "BTCUSDT", status: "TRADING", contractType: "PERPETUAL", quoteAsset: "USDT", baseAsset: "BTC" },
        { symbol: "BTCUSDC", status: "TRADING", contractType: "PERPETUAL", quoteAsset: "USDC", baseAsset: "BTC" },
        { symbol: "BTCUSDT_260327", status: "TRADING", contractType: "CURRENT_QUARTER", quoteAsset: "USDT", baseAsset: "BTC" },
        { symbol: "OLDUSDT", status: "SETTLING", contractType: "PERPETUAL", quoteAsset: "USDT", baseAsset: "OLD" },
      ],
    });
    expect(out.map((s) => s.symbol)).toEqual(["BTCUSDT"]);
  });
});

describe("rate limiting", () => {
  it("pauses the venue on 429 and refuses further calls until retry", async () => {
    let t = 0;
    let calls = 0;
    const s = new RequestScheduler({
      name: "t", budgetPerMinute: 100, maxConcurrent: 2, now: () => t, sleep: async () => {},
      fetchImpl: (async () => { calls++; return new Response("", { status: 429, headers: { "retry-after": "30" } }); }) as typeof fetch,
    });
    await expect(s.fetch("u")).rejects.toBeInstanceOf(RateLimitedError);
    t = 10_000;
    await expect(s.fetch("u")).rejects.toBeInstanceOf(RateLimitedError);
    expect(calls).toBe(1);
    expect(s.status().pausedUntil).toBe(30_000);
  });
});

describe("alert dedupe", () => {
  const conf = (over: Partial<ConfirmedEvaluation> = {}): ConfirmedEvaluation => ({
    symbol: "BTCUSDT", status: "CONFIRMED", direction: "LONG", side: "bull", stage: "complete", checks: [], levels: null,
    triggerCandleTime: 1000, breakLevel: 100, lastClose: 101, evaluatedAt: 0, needsEvidence: false, ...over,
  });
  it("notifies once per confirmed setup, never for NO_TRADE/UNCONFIRMED", () => {
    const first = selectNewConfirmed([conf(), conf({ symbol: "ETHUSDT", status: "UNCONFIRMED" })], {}, 0);
    expect(first.fresh.map((e) => e.symbol)).toEqual(["BTCUSDT"]);
    const again = selectNewConfirmed([conf({ evaluatedAt: 999 })], first.seen, 60_000);
    expect(again.fresh).toHaveLength(0);
    const newer = selectNewConfirmed([conf({ triggerCandleTime: 2000 })], again.seen, 60_000);
    expect(newer.fresh).toHaveLength(1);
    expect(confirmedAlertKey(conf({ status: "NO_TRADE" }))).toBeNull();
  });
});
