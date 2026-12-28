import {
  createHistoricalEvidenceLookup,
  runConfirmedReplay,
  type ConfirmedReplayConfig,
  type ConfirmedReplayDirection,
  type ConfirmedReplayResult,
  type HistoricalEvidenceSeries,
} from "@/lib/backtest/confirmed-replay";
import type { Candle, EngineSettings, Timeframe } from "@/lib/types";

interface ReplayWorkerRequest {
  dataset: {
    candles: Record<Timeframe, Candle[]>;
    evidence: HistoricalEvidenceSeries;
  };
  commonConfig: Omit<ConfirmedReplayConfig, "direction">;
  settings: EngineSettings;
  directions: ConfirmedReplayDirection[];
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ReplayWorkerRequest>) => void) | null;
  postMessage: (message: unknown) => void;
};

workerScope.onmessage = (event) => {
  try {
    const { dataset, commonConfig, settings, directions } = event.data;
    const evidenceAt = createHistoricalEvidenceLookup(dataset.evidence);
    const results: ConfirmedReplayResult[] = [];

    for (const direction of directions) {
      workerScope.postMessage({ type: "progress", direction });
      results.push(runConfirmedReplay({
        config: { ...commonConfig, direction },
        candles: dataset.candles,
        evidenceAt,
        fundingEvents: dataset.evidence.fundingEvents ?? [],
        settings,
      }));
    }

    workerScope.postMessage({ type: "complete", results });
  } catch (error) {
    workerScope.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
