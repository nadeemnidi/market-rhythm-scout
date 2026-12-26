import { downloadConfirmedHistoricalDataset } from "../src/lib/market/confirmed-history";
import { runConfirmedReplay } from "../src/lib/backtest/confirmed-replay";
import { DEFAULT_ENGINE_SETTINGS } from "../src/lib/types";

const symbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const to = Date.now();
const from = to - 3 * 24 * 60 * 60_000;
const failures: string[] = [];

for (const symbol of symbols) {
  console.log("\n=== " + symbol + " ===");
  try {
    const dataset = await downloadConfirmedHistoricalDataset({ symbol, from, to });
    const candleCounts = Object.fromEntries(
      (["5m", "15m", "1h", "4h"] as const).map((tf) => [tf, dataset.candles[tf].length]),
    );
    const venueCounts = Object.fromEntries(
      dataset.evidence.venues.map((venue) => [venue.venue, venue.candles.length]),
    );
    const result = runConfirmedReplay({
      config: {
        symbol,
        startingEquity: 100,
        riskPerTradePct: 1,
        feePctPerSide: 0.05,
        slippagePctPerSide: 0.02,
        maxBarsInTrade: 48,
        from: dataset.from,
        to: dataset.to,
        direction: "BOTH",
      },
      candles: dataset.candles,
      evidenceAt: dataset.evidenceAt,
      fundingEvents: dataset.evidence.fundingEvents ?? [],
      settings: DEFAULT_ENGINE_SETTINGS,
    });

    const venueCoverage = dataset.evidence.venues.some((venue) => venue.candles.length >= 30);
    const checks = {
      candles: Object.values(candleCounts).every((count) => count > 0),
      funding: (dataset.evidence.fundingEvents?.length ?? 0) > 0,
      markPrice: dataset.evidence.premium.length > 0,
      openInterest: dataset.evidence.openInterest.length > 0,
      independentVenue: venueCoverage,
      replay: result.barsEvaluated > 0,
    };
    console.log(JSON.stringify({
      symbol,
      candleCounts,
      fundingEvents: dataset.evidence.fundingEvents?.length ?? 0,
      markPriceObservations: dataset.evidence.premium.length,
      openInterestPoints: dataset.evidence.openInterest.length,
      venueCounts,
      replay: {
        barsEvaluated: result.barsEvaluated,
        confirmedCandidates: result.confirmedCandidates,
        trades: result.totalTrades,
        netReturnPct: Number(result.netReturnPct.toFixed(4)),
        totalFundingPnl: Number(result.totalFundingPnl.toFixed(6)),
        unconfirmedBars: result.unconfirmedBars,
        missingEvidenceBars: result.evidenceMissingBars,
      },
      checks,
      warnings: dataset.warnings,
    }, null, 2));

    for (const [name, passed] of Object.entries(checks)) {
      if (!passed) failures.push(symbol + ": " + name + " check failed");
    }
  } catch (error) {
    failures.push(symbol + ": " + (error instanceof Error ? error.message : String(error)));
    console.error("SMOKE ERROR", symbol, error);
  }
}

if (failures.length) {
  console.error("\nLIVE DATA SMOKE FAILED:\n" + failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("\nLIVE DATA SMOKE PASSED for all symbols.");
}
