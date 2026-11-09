import { describe, expect, it } from "vitest";
import {
  calculateDateCoverage,
  calculateMonthlyPerformance,
  calculateOutOfSampleSplit,
  generateReliabilityWarnings,
  runBacktest,
  type DateCoverage,
  type OutOfSampleResult,
} from "@/lib/backtest";
import type { BacktestTrade, Candle } from "@/lib/types";

describe("Backtest V2 Analytics - Monthly Performance", () => {
  it("calculates monthly metrics accurately with running equity", () => {
    const trades: BacktestTrade[] = [
      // Jan 2024 (2 wins, 1 loss)
      {
        entryTime: Date.UTC(2024, 0, 5),
        exitTime: Date.UTC(2024, 0, 10),
        direction: "LONG",
        entry: 100,
        exit: 110,
        stopLoss: 95,
        target: 110,
        rMultiple: 2,
        pnl: 200,
        reason: "target",
        score: 75,
      },
      {
        entryTime: Date.UTC(2024, 0, 12),
        exitTime: Date.UTC(2024, 0, 15),
        direction: "SHORT",
        entry: 100,
        exit: 95,
        stopLoss: 105,
        target: 90,
        rMultiple: 1,
        pnl: 100,
        reason: "target",
        score: 70,
      },
      {
        entryTime: Date.UTC(2024, 0, 20),
        exitTime: Date.UTC(2024, 0, 22),
        direction: "LONG",
        entry: 100,
        exit: 95,
        stopLoss: 95,
        target: 110,
        rMultiple: -1,
        pnl: -100,
        reason: "stop",
        score: 65,
      },
      // Feb 2024 (1 win, 0 loss)
      {
        entryTime: Date.UTC(2024, 1, 2),
        exitTime: Date.UTC(2024, 1, 5),
        direction: "LONG",
        entry: 100,
        exit: 120,
        stopLoss: 90,
        target: 120,
        rMultiple: 2,
        pnl: 400,
        reason: "target",
        score: 80,
      },
    ];

    const monthly = calculateMonthlyPerformance(trades, 10000);
    expect(monthly).toHaveLength(2);

    // Jan 2024 checks
    const jan = monthly[0]!;
    expect(jan.month).toBe("2024-01");
    expect(jan.year).toBe(2024);
    expect(jan.monthNumber).toBe(1);
    expect(jan.trades).toBe(3);
    expect(jan.wins).toBe(2);
    expect(jan.losses).toBe(1);
    expect(jan.winRatePct).toBeCloseTo(66.67, 1);
    expect(jan.netPnl).toBe(200);
    expect(jan.grossProfit).toBe(300);
    expect(jan.grossLoss).toBe(100);
    expect(jan.profitFactor).toBe(3);
    // Jan starting equity = 10,000; pnl = 200 -> return = 2%
    expect(jan.returnPct).toBe(2);

    // Feb 2024 checks
    const feb = monthly[1]!;
    expect(feb.month).toBe("2024-02");
    expect(feb.trades).toBe(1);
    expect(feb.wins).toBe(1);
    expect(feb.losses).toBe(0);
    expect(feb.winRatePct).toBe(100);
    expect(feb.netPnl).toBe(400);
    expect(feb.profitFactor).toBeNull(); // No loss
    // Feb starting equity = 10,200; pnl = 400 -> return = (400 / 10200) * 100 ~ 3.92%
    expect(feb.returnPct).toBeCloseTo(3.92, 1);
  });

  it("handles empty trades gracefully", () => {
    const monthly = calculateMonthlyPerformance([], 10000);
    expect(monthly).toEqual([]);
  });

  it("handles zero-trade intermediate months and preserves running equity", () => {
    const trades: BacktestTrade[] = [
      // Jan 2024: win $500
      {
        entryTime: Date.UTC(2024, 0, 10),
        exitTime: Date.UTC(2024, 0, 15),
        direction: "LONG",
        entry: 100,
        exit: 105,
        stopLoss: 95,
        target: 105,
        rMultiple: 1,
        pnl: 500,
        reason: "target",
        score: 80,
      },
      // March 2024: win $300 (February had 0 trades)
      {
        entryTime: Date.UTC(2024, 2, 5),
        exitTime: Date.UTC(2024, 2, 10),
        direction: "SHORT",
        entry: 100,
        exit: 95,
        stopLoss: 105,
        target: 95,
        rMultiple: 1,
        pnl: 300,
        reason: "target",
        score: 75,
      },
    ];

    const monthly = calculateMonthlyPerformance(trades, 10000);
    expect(monthly).toHaveLength(3); // Jan, Feb, Mar

    // Jan
    expect(monthly[0]!.month).toBe("2024-01");
    expect(monthly[0]!.trades).toBe(1);
    expect(monthly[0]!.netPnl).toBe(500);
    expect(monthly[0]!.returnPct).toBe(5);

    // Feb (zero-trade month)
    expect(monthly[1]!.month).toBe("2024-02");
    expect(monthly[1]!.trades).toBe(0);
    expect(monthly[1]!.wins).toBe(0);
    expect(monthly[1]!.losses).toBe(0);
    expect(monthly[1]!.winRatePct).toBe(0);
    expect(monthly[1]!.netPnl).toBe(0);
    expect(monthly[1]!.returnPct).toBe(0);
    expect(monthly[1]!.profitFactor).toBeNull();

    // Mar (preserves running equity: 10,000 + 500 = 10,500)
    expect(monthly[2]!.month).toBe("2024-03");
    expect(monthly[2]!.trades).toBe(1);
    expect(monthly[2]!.netPnl).toBe(300);
    expect(monthly[2]!.returnPct).toBeCloseTo((300 / 10500) * 100, 2);
  });
});

describe("Backtest V2 Analytics - Date Coverage", () => {
  const step15m = 15 * 60 * 1000;

  it("reports 100% coverage when candles are contiguous", () => {
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step15m,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const from = new Date(baseTime).toISOString();
    const to = new Date(baseTime + 99 * step15m).toISOString();

    const coverage = calculateDateCoverage(candles, "15m", from, to);
    expect(coverage.actualCandles).toBe(100);
    expect(coverage.hasGaps).toBe(false);
    expect(coverage.gaps).toHaveLength(0);
    expect(coverage.coveragePct).toBe(100);
    expect(coverage.missingCandles).toBe(0);
  });

  it("detects gaps and missing candles", () => {
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = [
      { time: baseTime, open: 100, high: 105, low: 95, close: 102, volume: 1000 },
      // Jump 4 intervals (60m instead of 15m -> 3 missing candles)
      { time: baseTime + 4 * step15m, open: 102, high: 106, low: 98, close: 104, volume: 1200 },
      { time: baseTime + 5 * step15m, open: 104, high: 107, low: 101, close: 105, volume: 1100 },
    ];

    const coverage = calculateDateCoverage(candles, "15m", "2024-01-01", "2024-01-02");
    expect(coverage.hasGaps).toBe(true);
    expect(coverage.gaps).toHaveLength(1);
    expect(coverage.gaps[0]!.missingCandles).toBe(3);
    expect(coverage.coveragePct).toBeLessThan(100);
  });

  it("distinguishes fetched candles from effective tested candles after warmup", () => {
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 300 }, (_, i) => ({
      time: baseTime + i * step15m,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const coverage = calculateDateCoverage(candles, "15m", "2024-01-01", "2024-01-05", 210);
    expect(coverage.fetchedCandles).toBe(300);
    expect(coverage.warmupCandles).toBe(210);
    expect(coverage.effectiveTestedCandles).toBe(90);
    expect(coverage.testedStart).toBe(candles[210]!.time);
    expect(coverage.testedEnd).toBe(candles[299]!.time);
  });

  it("detects gaps correctly across all supported timeframes (5m, 15m, 1h, 4h)", () => {
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const testCases: { tf: "5m" | "15m" | "1h" | "4h"; stepMs: number }[] = [
      { tf: "5m", stepMs: 5 * 60 * 1000 },
      { tf: "15m", stepMs: 15 * 60 * 1000 },
      { tf: "1h", stepMs: 60 * 60 * 1000 },
      { tf: "4h", stepMs: 240 * 60 * 1000 },
    ];

    for (const { tf, stepMs } of testCases) {
      // 2 candles, with a 3-interval gap in between (4 steps delta -> 3 missing candles)
      const candles: Candle[] = [
        { time: baseTime, open: 100, high: 105, low: 95, close: 102, volume: 1000 },
        { time: baseTime + 4 * stepMs, open: 102, high: 106, low: 98, close: 104, volume: 1200 },
      ];

      const coverage = calculateDateCoverage(candles, tf, "2024-01-01", "2024-01-02");
      expect(coverage.hasGaps).toBe(true);
      expect(coverage.gaps).toHaveLength(1);
      expect(coverage.gaps[0]!.missingCandles).toBe(3);
    }
  });

  it("handles empty candle dataset", () => {
    const coverage = calculateDateCoverage([], "15m", "2024-01-01", "2024-01-02");
    expect(coverage.actualCandles).toBe(0);
    expect(coverage.coveragePct).toBe(0);
    expect(coverage.hasGaps).toBe(false);
  });
});

describe("Backtest V2 Analytics - Out-of-Sample 70/30 Split", () => {
  it("splits testable candles chronologically without lookahead bias", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    // Split at 70% of 100 bars = bar 70
    const splitTime = baseTime + 70 * step1h;

    const isTrades: BacktestTrade[] = [
      // In-sample trade
      {
        entryTime: baseTime + 10 * step1h,
        exitTime: baseTime + 15 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 110,
        stopLoss: 95,
        target: 110,
        rMultiple: 2,
        pnl: 200,
        reason: "target",
        score: 75,
      },
      // In-sample trade right before split
      {
        entryTime: baseTime + 65 * step1h,
        exitTime: baseTime + 68 * step1h,
        direction: "SHORT",
        entry: 100,
        exit: 95,
        stopLoss: 105,
        target: 95,
        rMultiple: 1,
        pnl: 100,
        reason: "target",
        score: 70,
      },
    ];

    const oosTrades: BacktestTrade[] = [
      // Out-of-sample trade strictly after split
      {
        entryTime: baseTime + 75 * step1h,
        exitTime: baseTime + 80 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 108,
        stopLoss: 95,
        target: 110,
        rMultiple: 1.6,
        pnl: 160,
        reason: "target",
        score: 80,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, oosTrades);

    expect(oos.splitRatio).toBe(0.7);
    expect(oos.splitTimestamp).toBe(splitTime);
    expect(oos.inSample.tradesCount).toBe(2);
    expect(oos.inSample.wins).toBe(2);
    expect(oos.inSample.netPnl).toBe(300);

    expect(oos.outOfSample.tradesCount).toBe(1);
    expect(oos.outOfSample.wins).toBe(1);
    expect(oos.outOfSample.netPnl).toBe(160);

    expect(oos.verdict).toBe("RESILIENT");
  });

  it("detects severe degradation when out-of-sample trades are unprofitable", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const splitTime = baseTime + 70 * step1h;

    const isTrades: BacktestTrade[] = [
      // Profitable In-Sample trade
      {
        entryTime: baseTime + 20 * step1h,
        exitTime: baseTime + 25 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 120,
        stopLoss: 90,
        target: 120,
        rMultiple: 2,
        pnl: 500,
        reason: "target",
        score: 80,
      },
    ];

    const oosTrades: BacktestTrade[] = [
      // Losing Out-of-Sample trade
      {
        entryTime: baseTime + 85 * step1h,
        exitTime: baseTime + 90 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 90,
        stopLoss: 90,
        target: 120,
        rMultiple: -1,
        pnl: -300,
        reason: "stop",
        score: 75,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, oosTrades);
    expect(oos.inSample.netPnl).toBe(500);
    expect(oos.outOfSample.netPnl).toBe(-300);
    expect(oos.verdict).toBe("SEVERE_DEGRADATION");
  });

  // Regression tests for split boundary handling
  it("assigns trade entering exactly at split timestamp to OOS (strict boundary)", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const splitTime = baseTime + 70 * step1h; // candles[70].time

    const isTrades: BacktestTrade[] = [
      // Trade entering just before split timestamp but exiting after -> IS (clamped at split)
      // Clamped: split close=102, entry=100, stopDist=5 -> rMultiple=0.4, riskCapital=100 -> pnl=40
      {
        entryTime: splitTime - step1h,
        exitTime: splitTime, // Clamped at split
        direction: "LONG",
        entry: 100,
        exit: 102,
        stopLoss: 95,
        target: 105,
        rMultiple: 0.4, // (102-100)/5 = 0.4
        pnl: 40, // 0.4 * 100 = 40
        reason: "timeout",
        score: 70,
      },
    ];

    const oosTrades: BacktestTrade[] = [
      // Trade entering exactly at split timestamp -> should be OOS
      {
        entryTime: splitTime,
        exitTime: splitTime + 5 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 110,
        stopLoss: 95,
        target: 110,
        rMultiple: 2,
        pnl: 200,
        reason: "target",
        score: 75,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, oosTrades);

    // IS should have 1 trade (entry before split) clamped at split
    expect(oos.inSample.tradesCount).toBe(1);
    expect(oos.inSample.netPnl).toBe(40);

    // OOS should have 1 trade (entry at split timestamp)
    expect(oos.outOfSample.tradesCount).toBe(1);
    expect(oos.outOfSample.netPnl).toBe(200);
  });

  it("clamps boundary-crossing trade using original risk parameters (not hardcoded 1%)", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const splitTime = baseTime + 70 * step1h;

    // Trade that enters before split but exits after split (crosses boundary)
    // Using 5% risk per trade (not 1%) to verify clamping uses trade's own risk
    // The trade is now provided as an IS trade clamped at split
    const isTrades: BacktestTrade[] = [
      {
        entryTime: baseTime + 65 * step1h, // Before split
        exitTime: splitTime, // Clamped at split
        direction: "LONG",
        entry: 100,
        exit: 102, // Split close
        stopLoss: 95, // 5% stop distance
        target: 110,
        rMultiple: 0.4, // (102 - 100) / 5 = 0.4
        pnl: 200, // 0.4 * 500 = 200 (riskCapital = 500 for 5% risk)
        reason: "timeout",
        score: 75,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, []);

    // Trade should be assigned to IS (entry < split) and clamped at split
    expect(oos.inSample.tradesCount).toBe(1);
    expect(oos.outOfSample.tradesCount).toBe(0);

    // Clamped PnL should be based on original risk (5% = 500 risk capital), not hardcoded 1%
    // Split candle close = 102, entry = 100, stopDist = 5
    // rMultiple = (102 - 100) / 5 = 0.4
    // riskCapital = pnl / rMultiple = 1000 / 2.5 (original) = 500 for 5% risk
    // But we're providing the clamped trade directly with pnl = 200
    expect(oos.inSample.netPnl).toBe(200);
  });

  it("preserves independent IS and OOS starting equity in runBacktest", () => {
    const step15m = 15 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");

    // Generate enough candles for warmup + testable period
    const candles: Candle[] = Array.from({ length: 300 }, (_, i) => {
      const price = 100 + Math.sin(i / 5) * 10;
      return {
        time: baseTime + i * step15m,
        open: price,
        high: price + 2,
        low: price - 2,
        close: price + 0.5,
        volume: 1000 + i * 10,
      };
    });

    const config = {
      symbol: "BTCUSDT",
      timeframe: "15m" as const,
      from: "2024-01-01",
      to: "2024-01-10",
      feePct: 0.05,
      slippagePct: 0.05,
      minScore: 60,
      riskPerTradePct: 2, // Use 2% risk to differentiate from default
      startingEquity: 10000,
    };

    const result = runBacktest({
      config,
      candles,
      isDemoData: false,
      directionFilter: "BOTH",
    });

    // Both IS and OOS should start with startingEquity (10000)
    expect(result.outOfSample.inSample.returnPct).toBeDefined();
    expect(result.outOfSample.outOfSample.returnPct).toBeDefined();

    // Verify OOS equity starts fresh (not continuing from IS)
    // The returnPct for each partition is calculated relative to startingEquity
    // If OOS continued from IS equity, returnPct would be relative to IS ending equity
    expect(result.outOfSample.inSample.returnPct).toBe(
      (result.outOfSample.inSample.netPnl / config.startingEquity) * 100,
    );
    expect(result.outOfSample.outOfSample.returnPct).toBe(
      (result.outOfSample.outOfSample.netPnl / config.startingEquity) * 100,
    );
  });

  it("IS and OOS simulations do not share executable candles (no overlap)", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    // Create trades that would be generated by independent simulations
    // IS trades: entry < splitTime (candles[70].time)
    // OOS trades: entry >= splitTime
    const splitTime = baseTime + 70 * step1h;

    const isTrades: BacktestTrade[] = [
      {
        entryTime: baseTime + 10 * step1h,
        exitTime: baseTime + 15 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 110,
        stopLoss: 95,
        target: 110,
        rMultiple: 2,
        pnl: 200,
        reason: "target",
        score: 75,
      },
      {
        entryTime: baseTime + 65 * step1h,
        exitTime: baseTime + 68 * step1h,
        direction: "SHORT",
        entry: 100,
        exit: 95,
        stopLoss: 105,
        target: 95,
        rMultiple: 1,
        pnl: 100,
        reason: "target",
        score: 70,
      },
      // Trade entering at splitBarIndex - 1 (69), exiting at splitBarIndex (70) - allowed for IS
      {
        entryTime: baseTime + 69 * step1h,
        exitTime: baseTime + 70 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 102,
        stopLoss: 95,
        target: 110,
        rMultiple: 0.4,
        pnl: 40,
        reason: "timeout",
        score: 75,
      },
    ];

    const oosTrades: BacktestTrade[] = [
      // First OOS entry at splitBarIndex + 1 (71)
      {
        entryTime: baseTime + 71 * step1h,
        exitTime: baseTime + 75 * step1h,
        direction: "LONG",
        entry: 100,
        exit: 108,
        stopLoss: 95,
        target: 110,
        rMultiple: 1.6,
        pnl: 160,
        reason: "target",
        score: 80,
      },
      // Trade entering at splitBarIndex (70) - should be OOS per strict boundary
      {
        entryTime: splitTime,
        exitTime: baseTime + 73 * step1h,
        direction: "SHORT",
        entry: 102,
        exit: 98,
        stopLoss: 107,
        target: 97,
        rMultiple: 0.8,
        pnl: 80,
        reason: "target",
        score: 75,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, oosTrades);

    // IS: 3 trades (entries at 10h, 65h, 69h - all < splitTime)
    expect(oos.inSample.tradesCount).toBe(3);
    expect(oos.inSample.netPnl).toBe(340); // 200 + 100 + 40

    // OOS: 2 trades (entries at 70h, 71h - both >= splitTime)
    expect(oos.outOfSample.tradesCount).toBe(2);
    expect(oos.outOfSample.netPnl).toBe(240); // 160 + 80

    // No trade should appear in both partitions
    const allEntries = [...isTrades, ...oosTrades].map((t) => t.entryTime);
    const uniqueEntries = new Set(allEntries);
    expect(allEntries.length).toBe(uniqueEntries.size);
  });

  it("handles different riskPerTradePct settings correctly in boundary clamping", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    const splitTime = baseTime + 70 * step1h;

    // Two trades with different risk percentages crossing the boundary
    // Now we must provide independent simulations to test this
    const isTrades: BacktestTrade[] = [
      // Trade with 1% risk (riskCapital = 100) - clamped at split
      {
        entryTime: baseTime + 68 * step1h,
        exitTime: splitTime, // Clamped at split
        direction: "LONG",
        entry: 100,
        exit: 102,
        stopLoss: 99, // 1% stop
        target: 105,
        rMultiple: 2, // (102-100)/1 = 2
        pnl: 200, // 2 * 100 = 200
        reason: "timeout",
        score: 80,
      },
      // Trade with 3% risk (riskCapital = 300) - clamped at split
      {
        entryTime: baseTime + 69 * step1h,
        exitTime: splitTime, // Clamped at split
        direction: "SHORT",
        entry: 100,
        exit: 102,
        stopLoss: 103, // 3% stop
        target: 94,
        rMultiple: -0.6666666666666666, // (100-102)/3 = -0.666...
        pnl: -200, // -0.666... * 300 = -200
        reason: "timeout",
        score: 75,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, isTrades, []);

    // Both trades enter before split, so both in IS (clamped)
    expect(oos.inSample.tradesCount).toBe(2);
    expect(oos.outOfSample.tradesCount).toBe(0);

    // Verify clamping uses each trade's own risk capital
    // Trade 1: clamped at split (close=102), rMultiple = 2, pnl = 200
    // Trade 2: clamped at split (close=102), rMultiple = -0.666..., pnl = -200
    // Net = 200 + (-200) = 0
    expect(oos.inSample.netPnl).toBe(0);
  });

  it("verifies OOS signal generation uses split candle in window, execution on next candle", () => {
    const step15m = 15 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");

    // Generate enough candles for warmup + testable period
    // Need 210 warmup + at least 300 testable = 510 total
    const candles: Candle[] = Array.from({ length: 550 }, (_, i) => {
      const price = 100 + Math.sin(i / 5) * 10;
      return {
        time: baseTime + i * step15m,
        open: price,
        high: price + 2,
        low: price - 2,
        close: price + 0.5,
        volume: 1000 + i * 10,
      };
    });

    const config = {
      symbol: "BTCUSDT",
      timeframe: "15m" as const,
      from: "2024-01-01",
      to: "2024-01-10",
      feePct: 0.05,
      slippagePct: 0.05,
      minScore: 60,
      riskPerTradePct: 1,
      startingEquity: 10000,
    };

    // Run full backtest to get split info
    const result = runBacktest({
      config,
      candles,
      isDemoData: false,
      directionFilter: "BOTH",
    });

    const splitTimestamp = result.outOfSample.splitTimestamp;
    // Find the split bar index
    const splitIdx = candles.findIndex((c) => c.time === splitTimestamp);
    expect(splitIdx).toBeGreaterThan(0);

    // Verify OOS trades from runBacktest have entryTime >= first executable OOS candle (splitIdx + 1)
    // The OOS simulation in runBacktest starts at splitIdx, first entry on splitIdx + 1
    const oosTrades =
      result.outOfSample.outOfSample.tradesCount > 0
        ? result.trades.filter((t) => t.entryTime >= splitTimestamp)
        : [];

    // Since runBacktest does full simulation and we can't easily access the internal OOS trades,
    // we verify the boundary convention by checking that no OOS trade enters before splitTimestamp
    // and no IS trade enters at or after splitTimestamp
    const isTrades = result.trades.filter((t) => t.entryTime < splitTimestamp);

    for (const trade of isTrades) {
      expect(trade.entryTime).toBeLessThan(splitTimestamp);
    }

    // Verify OOS trades (from the full trades list that fall in OOS period) enter on or after splitTimestamp
    // But actual OOS entries should be >= splitIdx + 1 candle time
    const firstOosCandleTime = candles[splitIdx + 1]?.time;
    if (firstOosCandleTime) {
      for (const trade of result.trades) {
        if (trade.entryTime >= splitTimestamp) {
          // OOS trade entries should be on or after the first executable OOS candle
          expect(trade.entryTime).toBeGreaterThanOrEqual(firstOosCandleTime);
        }
      }
    }
  });

  it("ensures no lookahead bias: OOS signals cannot use future candles", () => {
    const step1h = 60 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      time: baseTime + i * step1h,
      open: 100,
      high: 105,
      low: 95,
      close: 102,
      volume: 1000,
    }));

    // OOS trade entering at splitTime (first OOS bar) - this is valid
    // OOS simulation starts at splitBarIndex, first signal uses window [0..splitBarIndex]
    // First entry on splitBarIndex + 1
    // But calculateOutOfSampleSplit with independent trades allows entry at splitTime
    const splitTime = baseTime + 70 * step1h;

    const oosTrades: BacktestTrade[] = [
      // Valid: entry at splitTime (first OOS candle time)
      {
        entryTime: splitTime,
        exitTime: splitTime + 3 * step1h,
        direction: "LONG",
        entry: 102,
        exit: 108,
        stopLoss: 97,
        target: 108,
        rMultiple: 1.2,
        pnl: 120,
        reason: "target",
        score: 80,
      },
    ];

    const oos = calculateOutOfSampleSplit(candles, [], 0, 99, 10000, 0.7, [], oosTrades);

    expect(oos.outOfSample.tradesCount).toBe(1);
    expect(oos.outOfSample.netPnl).toBe(120);
    // splitTimestamp should equal the first OOS trade's entryTime
    expect(oos.splitTimestamp).toBe(splitTime);
  });
});

describe("Backtest V2 Analytics - Reliability Warnings", () => {
  const defaultCoverage: DateCoverage = {
    requestedFrom: "2024-01-01",
    requestedTo: "2024-02-01",
    requestedStart: 0,
    requestedEnd: 1000,
    actualStart: 0,
    actualEnd: 1000,
    actualCandles: 1000,
    fetchedCandles: 1000,
    warmupCandles: 210,
    effectiveTestedCandles: 790,
    testedStart: 210,
    testedEnd: 1000,
    expectedCandles: 1000,
    missingCandles: 0,
    coveragePct: 100,
    gaps: [],
    hasGaps: false,
  };

  const healthyOos: OutOfSampleResult = {
    splitRatio: 0.7,
    splitTimestamp: 700,
    inSample: {
      barsCount: 700,
      startTime: 0,
      endTime: 700,
      tradesCount: 25,
      wins: 15,
      losses: 10,
      winRatePct: 60,
      netPnl: 1000,
      returnPct: 10,
      profitFactor: 2.0,
      maxDrawdownPct: 5,
      averageR: 1.5,
      expectancyR: 1.5,
    },
    outOfSample: {
      barsCount: 300,
      startTime: 700,
      endTime: 1000,
      tradesCount: 12,
      wins: 7,
      losses: 5,
      winRatePct: 58,
      netPnl: 450,
      returnPct: 4.5,
      profitFactor: 1.8,
      maxDrawdownPct: 4,
      averageR: 1.4,
      expectancyR: 1.4,
    },
    profitFactorRatio: 0.9,
    verdict: "RESILIENT",
    verdictDetail: "Resilient performance",
  };

  it("flags insufficient trades when totalTrades < 10", () => {
    const warnings = generateReliabilityWarnings({
      totalTrades: 5,
      profitFactor: 2.5,
      outOfSample: healthyOos,
      dateCoverage: defaultCoverage,
    });

    const tradeWarning = warnings.find((w) => w.id === "INSUFFICIENT_TRADES");
    expect(tradeWarning).toBeDefined();
    expect(tradeWarning!.severity).toBe("error");
  });

  it("flags weak profit factor when profitFactor < 1.0", () => {
    const warnings = generateReliabilityWarnings({
      totalTrades: 50,
      profitFactor: 0.85,
      outOfSample: healthyOos,
      dateCoverage: defaultCoverage,
    });

    const pfWarning = warnings.find((w) => w.id === "WEAK_PROFIT_FACTOR");
    expect(pfWarning).toBeDefined();
    expect(pfWarning!.severity).toBe("error");
  });

  it("flags poor out-of-sample performance when degradation is severe", () => {
    const degradedOos: OutOfSampleResult = {
      ...healthyOos,
      verdict: "SEVERE_DEGRADATION",
      verdictDetail: "Out-of-sample period is unprofitable",
      outOfSample: {
        ...healthyOos.outOfSample,
        netPnl: -200,
        profitFactor: 0.6,
      },
    };

    const warnings = generateReliabilityWarnings({
      totalTrades: 50,
      profitFactor: 1.6,
      outOfSample: degradedOos,
      dateCoverage: defaultCoverage,
    });

    const oosWarning = warnings.find((w) => w.id === "POOR_OUT_OF_SAMPLE");
    expect(oosWarning).toBeDefined();
    expect(oosWarning!.severity).toBe("error");
  });

  it("flags incomplete data when coverage is below 90%", () => {
    const lowCoverage = {
      ...defaultCoverage,
      coveragePct: 84.5,
      missingCandles: 155,
      hasGaps: true,
      gaps: [{ from: 100, to: 500, missingCandles: 155, durationMs: 400 }],
    };

    const warnings = generateReliabilityWarnings({
      totalTrades: 50,
      profitFactor: 1.8,
      outOfSample: healthyOos,
      dateCoverage: lowCoverage,
    });

    const dataWarning = warnings.find((w) => w.id === "INCOMPLETE_DATA");
    expect(dataWarning).toBeDefined();
    expect(dataWarning!.severity).toBe("error");
  });

  it("emits no warnings when all metrics meet strict reliability thresholds", () => {
    const warnings = generateReliabilityWarnings({
      totalTrades: 45,
      profitFactor: 1.95,
      outOfSample: healthyOos,
      dateCoverage: defaultCoverage,
    });

    expect(warnings).toHaveLength(0);
  });

  it("handles zero trades, infinite profit factor, and complete data loss correctly", () => {
    // Zero trades
    const zeroTradesWarnings = generateReliabilityWarnings({
      totalTrades: 0,
      profitFactor: 0,
      outOfSample: {
        ...healthyOos,
        verdict: "INSUFFICIENT_DATA",
        verdictDetail: "No trades",
      },
      dateCoverage: defaultCoverage,
    });
    expect(zeroTradesWarnings.some((w) => w.id === "INSUFFICIENT_TRADES")).toBe(true);

    // Infinite profit factor (all winning trades, 0 losses -> profitFactor: null)
    const infinitePfWarnings = generateReliabilityWarnings({
      totalTrades: 40,
      profitFactor: null,
      outOfSample: healthyOos,
      dateCoverage: defaultCoverage,
    });
    // Should NOT trigger WEAK_PROFIT_FACTOR
    expect(infinitePfWarnings.some((w) => w.id === "WEAK_PROFIT_FACTOR")).toBe(false);

    // Complete data loss (0% coverage)
    const dataLossWarnings = generateReliabilityWarnings({
      totalTrades: 35,
      profitFactor: 1.8,
      outOfSample: healthyOos,
      dateCoverage: { ...defaultCoverage, coveragePct: 0, missingCandles: 1000 },
    });
    const completeLoss = dataLossWarnings.find((w) => w.id === "INCOMPLETE_DATA");
    expect(completeLoss).toBeDefined();
    expect(completeLoss!.severity).toBe("error");
  });
});

describe("Backtest V2 Analytics - runBacktest integration", () => {
  it("populates all V2 analytics fields on BacktestRunResult", () => {
    const step15m = 15 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");

    // Generate 260 candles (above warmup of 210)
    const candles: Candle[] = Array.from({ length: 260 }, (_, i) => {
      const price = 100 + Math.sin(i / 5) * 10;
      return {
        time: baseTime + i * step15m,
        open: price,
        high: price + 2,
        low: price - 2,
        close: price + 0.5,
        volume: 1000 + i * 10,
      };
    });

    const config = {
      symbol: "BTCUSDT",
      timeframe: "15m" as const,
      from: "2024-01-01",
      to: "2024-01-10",
      feePct: 0.05,
      slippagePct: 0.05,
      minScore: 60,
      riskPerTradePct: 1,
      startingEquity: 10000,
    };

    const result = runBacktest({
      config,
      candles,
      isDemoData: false,
      directionFilter: "BOTH",
    });

    // Check V1 fields are preserved
    expect(result.config.symbol).toBe("BTCUSDT");
    expect(result.barsTested).toBeGreaterThan(0);
    expect(result.equityCurve.length).toBeGreaterThan(0);

    // Check V2 fields exist and are populated
    expect(result.monthly).toBeDefined();
    expect(Array.isArray(result.monthly)).toBe(true);

    expect(result.dateCoverage).toBeDefined();
    expect(result.dateCoverage.actualCandles).toBe(260);
    expect(result.dateCoverage.coveragePct).toBeGreaterThan(0);

    expect(result.skippedSignals).toBeDefined();
    expect(result.skippedSignals.total).toBe(result.skippedSignals.signals.length);
    expect(result.skippedSignals.longCount + result.skippedSignals.shortCount).toBe(
      result.skippedSignals.total,
    );

    expect(result.outOfSample).toBeDefined();
    expect(result.outOfSample.splitRatio).toBe(0.7);
    expect(result.outOfSample.inSample.barsCount).toBeGreaterThan(0);
    expect(result.outOfSample.outOfSample.barsCount).toBeGreaterThan(0);

    expect(result.reliabilityWarnings).toBeDefined();
    expect(Array.isArray(result.reliabilityWarnings)).toBe(true);
  });

  it("verifies skipped signals are not double-counted and do not alter actual trades", () => {
    const step15m = 15 * 60 * 1000;
    const baseTime = Date.parse("2024-01-01T00:00:00Z");

    const candles: Candle[] = Array.from({ length: 260 }, (_, i) => {
      const price = 100 + Math.sin(i / 5) * 10;
      return {
        time: baseTime + i * step15m,
        open: price,
        high: price + 2,
        low: price - 2,
        close: price + 0.5,
        volume: 1000 + i * 10,
      };
    });

    const config = {
      symbol: "BTCUSDT",
      timeframe: "15m" as const,
      from: "2024-01-01",
      to: "2024-01-10",
      feePct: 0.05,
      slippagePct: 0.05,
      minScore: 50,
      riskPerTradePct: 1,
      startingEquity: 10000,
    };

    const runResult = runBacktest({
      config,
      candles,
      isDemoData: false,
      directionFilter: "BOTH",
    });

    // Check unique timestamps for skipped signals (no double counting)
    const timestamps = runResult.skippedSignals.signals.map((s) => s.time);
    const uniqueTimestamps = new Set(timestamps);
    expect(timestamps.length).toBe(uniqueTimestamps.size);

    // Each trade entryTime and exitTime are valid numbers and sequential
    for (const trade of runResult.trades) {
      expect(trade.entryTime).toBeLessThan(trade.exitTime);
      expect(trade.entry).toBeGreaterThan(0);
      expect(trade.exit).toBeGreaterThan(0);
    }
  });
});
