/**
 * Node entrypoint for the scheduled Modal worker.
 * Reuses the exact browser scanner and confirmation engine; no strategy fork.
 */
import { scanSymbol } from "../src/lib/confirmed-scan";
import {
  fetchPremiumIndexAll,
  fetchQuoteVolumes,
  fetchUsdtPerpetualUniverse,
} from "../src/lib/market/binance-futures";
import {
  fetchBybitInstruments,
  fetchOkxInstruments,
} from "../src/lib/market/venues";
import { DEFAULT_ENGINE_SETTINGS } from "../src/lib/types";

type Args = { cursor: number; batchSize?: number };
const args = JSON.parse(process.argv[2] ?? "{}") as Args;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const startedAt = Date.now();
  const { symbols, fetchedAt } = await fetchUsdtPerpetualUniverse();
  let volumes: Map<string, number> | null = null;
  try {
    volumes = await fetchQuoteVolumes();
  } catch {
    // Volume only ranks the universe; it is not a signal requirement.
  }
  const ranked = volumes
    ? [...symbols].sort((a, b) => (volumes!.get(b.symbol) ?? 0) - (volumes!.get(a.symbol) ?? 0))
    : symbols;

  const [premiumResult, okxResult, bybitResult] = await Promise.allSettled([
    fetchPremiumIndexAll(),
    fetchOkxInstruments(),
    fetchBybitInstruments(),
  ]);
  const shared = {
    premium: premiumResult.status === "fulfilled" ? premiumResult.value : null,
    premiumError: premiumResult.status === "rejected" ? message(premiumResult.reason) : null,
    okx: okxResult.status === "fulfilled" ? okxResult.value : null,
    okxError: okxResult.status === "rejected" ? message(okxResult.reason) : null,
    bybit: bybitResult.status === "fulfilled" ? bybitResult.value : null,
    bybitError: bybitResult.status === "rejected" ? message(bybitResult.reason) : null,
  };

  if (ranked.length === 0) throw new Error("Binance returned an empty USDT perpetual universe");
  const batchSize = Math.max(1, Math.min(args.batchSize ?? 40, ranked.length));
  const rawCursor = Number.isFinite(args.cursor) ? Math.trunc(args.cursor) : 0;
  const start = ((rawCursor % ranked.length) + ranked.length) % ranked.length;
  const batch = Array.from({ length: batchSize }, (_, i) => ranked[(start + i) % ranked.length]!);
  const evaluations = await Promise.all(
    batch.map((symbol) => scanSymbol(symbol, shared, DEFAULT_ENGINE_SETTINGS)),
  );

  const signals = evaluations
    .filter((evaluation) => evaluation.status === "CONFIRMED" && evaluation.direction && evaluation.levels && evaluation.triggerCandleTime !== null)
    .map((evaluation) => {
      const levels = evaluation.levels!;
      const risk = levels.riskPerUnit;
      const direction = evaluation.direction!;
      const sign = direction === "LONG" ? 1 : -1;
      const triggerCandleTime = evaluation.triggerCandleTime!;
      return {
        id: `${evaluation.symbol}-15m-${direction}-${triggerCandleTime}-${evaluation.breakLevel}`,
        symbol: evaluation.symbol,
        status: "CONFIRMED" as const,
        triggerCandleTime,
        breakLevel: evaluation.breakLevel,
        direction,
        timeframe: "15m" as const,
        // This is a fully passed ruleset, not a probability or win-rate estimate.
        score: 100,
        entryZone: levels.entryZone,
        entry: levels.entry,
        stopLoss: levels.stopLoss,
        takeProfits: [
          levels.takeProfit1,
          levels.takeProfit2,
          levels.entry + sign * risk * DEFAULT_ENGINE_SETTINGS.targetsR[2],
        ] as [number, number, number],
        riskReward: levels.riskReward,
        reasons: evaluation.checks.filter((check) => check.pass).map((check) => `${check.label}: ${check.detail}`),
        warnings: ["Order-flow is not part of this confirmed-only scanner."],
        orderFlow: null,
        orderFlowAgrees: null,
        createdAt: evaluation.evaluatedAt,
        candleCloseTime: triggerCandleTime + 15 * 60_000 - 1,
        source: "binance-usdm-public" as const,
      };
    });

  process.stdout.write(JSON.stringify({
    startedAt,
    finishedAt: Date.now(),
    universeCount: ranked.length,
    universeFetchedAt: fetchedAt,
    scannedSymbols: batch.map((symbol) => symbol.symbol),
    nextCursor: (start + batchSize) % ranked.length,
    signals,
    venueErrors: {
      premium: shared.premiumError,
      okx: shared.okxError,
      bybit: shared.bybitError,
    },
  }));
}

main().catch((error) => {
  console.error(message(error));
  process.exitCode = 1;
});
