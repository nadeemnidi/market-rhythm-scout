import { createFileRoute } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";
import { useEffect, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { AppShell, DemoBadge } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  haveConsistentDatasets,
  runBacktest,
  type BacktestDirectionFilter,
  type BacktestRunResult,
} from "@/lib/backtest";
import { closedOnly } from "@/lib/market/candles";
import { downloadConfirmedHistoricalDataset } from "@/lib/market/confirmed-history";
import type { ConfirmedReplayResult } from "@/lib/backtest/confirmed-replay";
import { formatNumber, formatPct, formatPrice, formatTime } from "@/lib/format";
import { getDataSource } from "@/lib/market";
import { useSettings } from "@/lib/settings-store";
import { TIMEFRAMES, TIMEFRAME_LABELS, type BacktestConfig, type Timeframe } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/backtest")({
  head: () => ({
    meta: [
      { title: "Backtest — CryptoBise AI" },
      {
        name: "description",
        content:
          "Simulated historical backtest of the rule engine with configurable fees, slippage and risk. Results are calculations, not performance promises.",
      },
      { property: "og:title", content: "Backtest — CryptoBise AI" },
      {
        property: "og:description",
        content: "Simulated historical calculation of the signal rules over past candles.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BacktestPage,
});

const DIRECTION_FILTERS: BacktestDirectionFilter[] = ["BOTH", "LONG_ONLY", "SHORT_ONLY"];

const DIRECTION_LABELS: Record<BacktestDirectionFilter, string> = {
  BOTH: "BOTH",
  LONG_ONLY: "LONG ONLY",
  SHORT_ONLY: "SHORT ONLY",
};

function Metric({ label, value, tone }: { label: string; value: string; tone?: "bull" | "bear" }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p
          className={cn(
            "mt-1 text-xl font-semibold tabular-nums",
            tone === "bull" && "text-bull",
            tone === "bear" && "text-bear",
          )}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

function BacktestPage() {
  const { settings } = useSettings();

  const [symbol, setSymbol] = useState("BTCUSDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [feePct, setFeePct] = useState("0.05");
  const [slippagePct, setSlippagePct] = useState("0.02");
  const [minScore, setMinScore] = useState(String(settings.minScore));
  const [riskPerTradePct, setRiskPerTradePct] = useState("1");
  const [startingEquity, setStartingEquity] = useState("100");
  const [selectedDirection, setSelectedDirection] = useState<BacktestDirectionFilter>("BOTH");

  const [running, setRunning] = useState(false);
  const [comparisonResults, setComparisonResults] = useState<BacktestRunResult[]>([]);
  const [confirmedRunning, setConfirmedRunning] = useState(false);
  const [confirmedProgress, setConfirmedProgress] = useState("Preparing replay…");
  const [confirmedResults, setConfirmedResults] = useState<ConfirmedReplayResult[]>([]);
  const [confirmedMeta, setConfirmedMeta] = useState<{
    from: number; to: number; candleCounts: Record<Timeframe, number>; warnings: string[];
  } | null>(null);

  const result =
    comparisonResults.find((item) => item.directionFilter === selectedDirection) ?? null;

  useEffect(() => {
    const now = new Date();
    const past = new Date(now.getTime() - 60 * 24 * 3600 * 1000);
    setFrom(past.toISOString().slice(0, 10));
    setTo(now.toISOString().slice(0, 10));
  }, []);

  const handleRun = async () => {
    setRunning(true);

    try {
      const source = getDataSource(settings.dataSource);

      // Load and prepare the historical candles exactly once.
      const candles = closedOnly(
        await source.getCandles({ symbol, timeframe, limit: 1000 }),
        timeframe,
      );

      const config: BacktestConfig = {
        symbol,
        timeframe,
        from,
        to,
        feePct: Number(feePct) || 0,
        slippagePct: Number(slippagePct) || 0,
        minScore: Number(minScore) || 0,
        riskPerTradePct: Number(riskPerTradePct) || 1,
        startingEquity: Number(startingEquity) || 100,
      };

      // All three runs receive the same candles, config and settings.
      const nextResults = DIRECTION_FILTERS.map((directionFilter) =>
        runBacktest({
          config,
          candles,
          settings,
          isDemoData: source.isDemo,
          directionFilter,
        }),
      );

      setComparisonResults(nextResults);

      if (!haveConsistentDatasets(nextResults)) {
        toast.warning("Dataset mismatch detected", {
          description: "The three direction comparisons do not have matching candle fingerprints.",
        });
      } else {
        toast.success("All three backtests completed", {
          description: `${candles.length} candles used for each direction comparison.`,
        });
      }
    } catch (err) {
      toast.error("Backtest data could not be loaded", {
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setRunning(false);
    }
  };

  const datasetsMatch = comparisonResults.length === 3 && haveConsistentDatasets(comparisonResults);
  const confirmedResult = confirmedResults.find((item) => item.config.direction === selectedDirection) ?? null;

  const handleRunConfirmed = async () => {
    if (!from || !to) {
      toast.error("Select a valid date range first");
      return;
    }
    setConfirmedRunning(true);
    setConfirmedProgress("Downloading historical candles and evidence…");
    try {
      const fromMs = Date.parse(`${from}T00:00:00.000Z`);
      const toMs = Date.parse(`${to}T23:59:59.999Z`);
      const dataset = await downloadConfirmedHistoricalDataset({ symbol, from: fromMs, to: toMs });
      const commonConfig = {
        symbol,
        startingEquity: Number(startingEquity) || 10000,
        riskPerTradePct: Number(riskPerTradePct) || 1,
        feePctPerSide: Number(feePct) || 0,
        slippagePctPerSide: Number(slippagePct) || 0,
        maxBarsInTrade: 48,
        from: dataset.from,
        to: dataset.to,
      };
      setConfirmedProgress("Calculating BOTH / LONG / SHORT in background…");
      const next = await new Promise<ConfirmedReplayResult[]>((resolve, reject) => {
        const worker = new Worker(
          new URL("../workers/confirmed-replay.worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = (event: MessageEvent<
          | { type: "progress"; direction: string }
          | { type: "complete"; results: ConfirmedReplayResult[] }
          | { type: "error"; message: string }
        >) => {
          if (event.data.type === "progress") {
            setConfirmedProgress(`Calculating ${event.data.direction}…`);
          } else if (event.data.type === "complete") {
            worker.terminate();
            resolve(event.data.results);
          } else {
            worker.terminate();
            reject(new Error(event.data.message));
          }
        };
        worker.onerror = (event) => {
          worker.terminate();
          reject(new Error(event.message || "Background replay worker failed"));
        };
        worker.postMessage({
          dataset: {
            candles: dataset.candles,
            evidence: dataset.evidence,
          },
          commonConfig,
          settings,
          directions: DIRECTION_FILTERS,
        });
      });
      setConfirmedResults(next);
      setConfirmedMeta({
        from: dataset.from,
        to: dataset.to,
        candleCounts: {
          "5m": dataset.candles["5m"].length,
          "15m": dataset.candles["15m"].length,
          "1h": dataset.candles["1h"].length,
          "4h": dataset.candles["4h"].length,
        },
        warnings: dataset.warnings,
      });
      toast.success("CONFIRMED replay completed", {
        description: `${dataset.candles["15m"].length} Binance 15m candles downloaded. Review evidence coverage below.`,
      });
    } catch (err) {
      toast.error("CONFIRMED replay could not run", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setConfirmedRunning(false);
    }
  };

  return (
    <AppShell
      title="Backtest"
      subtitle="Simulated historical calculation over the loaded candles. Entries fill at the next bar's open with your fee and slippage assumptions; if stop and target are touched in the same bar, the stop is assumed first. Results are not live trading performance."      right={<DemoBadge isDemo={settings.dataSource === "demo"} />}
    >
      <Card className="mb-6 border-primary/40">
        <CardHeader>
          <CardTitle className="text-sm">CONFIRMED strategy — multi-timeframe historical replay</CardTitle>
          <p className="text-sm text-muted-foreground">
            Uses the live sweep → displacement → BOS → retest confirmation gate with Binance
            5M/15M/1H/4H candles, historical funding/OI and independent OKX/Bybit 15M candles.
            Public exchange data only; no orders are placed.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleRunConfirmed} disabled={confirmedRunning}>
              <FlaskConical className="size-4" />
              {confirmedRunning ? confirmedProgress : "Run CONFIRMED replay (3 directions)"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Maximum historical window: 30 days (Binance public OI history limit).
            </span>
          </div>
          {confirmedResults.length > 0 && confirmedMeta && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(["5m", "15m", "1h", "4h"] as Timeframe[]).map((tf) => (
                  <div key={tf} className="rounded-md border p-3">
                    <p className="text-xs text-muted-foreground">Binance {tf.toUpperCase()} candles</p>
                    <p className="text-lg font-semibold tabular-nums">{confirmedMeta.candleCounts[tf].toLocaleString()}</p>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Metric</TableHead>
                      <TableHead className="text-right">BOTH</TableHead>
                      <TableHead className="text-right">LONG ONLY</TableHead>
                      <TableHead className="text-right">SHORT ONLY</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell>Confirmed trades</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums">{r.totalTrades}</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Win rate</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums">{formatNumber(r.winRatePct, 2)}%</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Net return</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className={cn("text-right tabular-nums", r.netReturnPct >= 0 ? "text-bull" : "text-bear")}>{formatPct(r.netReturnPct)}</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Funding PnL (USDT)</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className={cn("text-right tabular-nums", r.totalFundingPnl >= 0 ? "text-bull" : "text-bear")}>{formatNumber(r.totalFundingPnl, 4)}</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Profit factor</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums">{r.profitFactor === null ? "∞" : formatNumber(r.profitFactor, 2)}</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Max drawdown</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums text-bear">-{formatNumber(r.maxDrawdownPct, 2)}%</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>UNCONFIRMED bars</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums">{r.unconfirmedBars}</TableCell>)}
                    </TableRow>
                    <TableRow>
                      <TableCell>Missing evidence bars</TableCell>
                      {confirmedResults.map((r) => <TableCell key={r.config.direction} className="text-right tabular-nums">{r.evidenceMissingBars}</TableCell>)}
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
              {confirmedResult && (
                <div className="rounded-md border p-3 text-sm space-y-2">
                  <p className="font-medium">{DIRECTION_LABELS[selectedDirection]} replay details</p>
                  <p className="text-muted-foreground">
                    Data window: {formatTime(confirmedMeta.from)} — {formatTime(confirmedMeta.to)}
                  </p>
                  <p className="text-muted-foreground">
                    Evaluated bars: {confirmedResult.barsEvaluated.toLocaleString()} · confirmed candidates: {confirmedResult.confirmedCandidates} · NO_TRADE: {confirmedResult.noTradeBars}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Missing external evidence never becomes a trade. Zero trades may mean the strategy found no setup, or required historical evidence was unavailable.
                  </p>
                  {confirmedMeta.warnings.length > 0 && (
                    <div className="rounded-md bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
                      <p className="font-medium">Data warnings</p>
                      <ul className="mt-1 list-disc pl-5">
                        {confirmedMeta.warnings.map((warning, i) => <li key={i} className="break-all">{warning}</li>)}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Conservative model: stop is assumed first if stop and target touch in the same 15M candle. Fees and slippage are applied on entry and exit. Funding cashflows are included where settlement timing is unambiguous; exit-candle settlements are excluded.
                  </p>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
      <Card className="mb-6 border-amber-500/40">
        <CardHeader>
          <CardTitle className="text-sm">Research limitation — legacy score engine</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The legacy results below use a single-timeframe score-based engine (EMA, momentum,
          breakout/MACD trigger). They are not equivalent to the CONFIRMED-only replay above
          and must not be used to estimate the live confirmed scanner's performance.
        </CardContent>
      </Card>
      <Card className="mb-6">
        <CardContent className="grid gap-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="bt-symbol">Binance USD-M symbol</Label>
            <Input
              id="bt-symbol"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/\s/g, ""))}
              placeholder="BTCUSDT"
              autoComplete="off"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Timeframe</Label>
            <Select value={timeframe} onValueChange={(v) => setTimeframe(v as Timeframe)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIMEFRAMES.map((tf) => (
                  <SelectItem key={tf} value={tf}>
                    {TIMEFRAME_LABELS[tf]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-from">From</Label>
            <Input
              id="bt-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-to">To</Label>
            <Input id="bt-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-fee">Fee % per side</Label>
            <Input
              id="bt-fee"
              type="number"
              step="0.01"
              value={feePct}
              onChange={(e) => setFeePct(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-slip">Slippage %</Label>
            <Input
              id="bt-slip"
              type="number"
              step="0.01"
              value={slippagePct}
              onChange={(e) => setSlippagePct(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-score">Min score</Label>
            <Input
              id="bt-score"
              type="number"
              min={0}
              max={100}
              value={minScore}
              onChange={(e) => setMinScore(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-risk">Risk per trade %</Label>
            <Input
              id="bt-risk"
              type="number"
              step="0.25"
              value={riskPerTradePct}
              onChange={(e) => setRiskPerTradePct(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bt-equity">Starting equity (USDT)</Label>
            <Input
              id="bt-equity"
              type="number"
              step="100"
              value={startingEquity}
              onChange={(e) => setStartingEquity(e.target.value)}
            />
          </div>

          <div className="flex items-end">
            <Button onClick={handleRun} disabled={running} className="w-full">
              <FlaskConical className="size-4" />
              {running ? "Running…" : "Run 3 comparisons"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {comparisonResults.length > 0 ? (
        <>
          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-sm">Direction performance comparison</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Metric</TableHead>
                      <TableHead className="text-right">BOTH</TableHead>
                      <TableHead className="text-right">LONG ONLY</TableHead>
                      <TableHead className="text-right">SHORT ONLY</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell>Trades</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell key={r.directionFilter} className="text-right tabular-nums">
                          {r.totalTrades}
                        </TableCell>
                      ))}
                    </TableRow>
                    <TableRow>
                      <TableCell>Win rate</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell key={r.directionFilter} className="text-right tabular-nums">
                          {formatPct(r.winRatePct).replace("+", "")}
                        </TableCell>
                      ))}
                    </TableRow>
                    <TableRow>
                      <TableCell>Net return</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell
                          key={r.directionFilter}
                          className={cn(
                            "text-right font-medium tabular-nums",
                            r.netReturnPct >= 0 ? "text-bull" : "text-bear",
                          )}
                        >
                          {formatPct(r.netReturnPct)}
                        </TableCell>
                      ))}
                    </TableRow>
                    <TableRow>
                      <TableCell>Profit factor</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell key={r.directionFilter} className="text-right tabular-nums">
                          {r.profitFactor === null ? "∞" : formatNumber(r.profitFactor, 2)}
                        </TableCell>
                      ))}
                    </TableRow>
                    <TableRow>
                      <TableCell>Max drawdown</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell                          key={r.directionFilter}
                          className="text-right tabular-nums text-bear"
                        >
                          -{formatNumber(r.maxDrawdownPct, 2)}%
                        </TableCell>
                      ))}
                    </TableRow>
                    <TableRow>
                      <TableCell>Expectancy (R)</TableCell>
                      {comparisonResults.map((r) => (
                        <TableCell key={r.directionFilter} className="text-right tabular-nums">
                          {formatNumber(r.expectancyR, 2)}
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-sm">Historical dataset verification</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p>
                <span className="text-muted-foreground">Candle count: </span>
                <strong>{comparisonResults[0]!.candleCount}</strong>
              </p>
              <p>
                <span className="text-muted-foreground">Actual data range: </span>
                <strong>
                  {comparisonResults[0]!.datasetStartTime !== null
                    ? formatTime(comparisonResults[0]!.datasetStartTime)
                    : "—"}
                  {" — "}
                  {comparisonResults[0]!.datasetEndTime !== null
                    ? formatTime(comparisonResults[0]!.datasetEndTime)
                    : "—"}
                </strong>
              </p>
              <p>
                <span className="text-muted-foreground">Dataset fingerprint: </span>
                <span className="font-mono text-xs">{comparisonResults[0]!.datasetFingerprint}</span>
              </p>

              {datasetsMatch ? (
                <p className="font-medium text-bull">
                  All three comparisons used matching candle datasets.
                </p>
              ) : (
                <p className="font-medium text-bear">
                  Warning: Dataset fingerprints do not match. Do not compare these results until the
                  data mismatch is resolved.
                </p>
              )}

              {comparisonResults[0]!.isDemoData && (
                <p className="text-amber-500">These results use DEMO data.</p>
              )}
            </CardContent>
          </Card>

          <Card className="mb-6">
            <CardContent className="py-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <Label>Direction Filter — detailed results</Label>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Select which direction's equity curve and trades to view.
                  </p>
                </div>
                <Select
                  value={selectedDirection}
                  onValueChange={(v) => setSelectedDirection(v as BacktestDirectionFilter)}
                >
                  <SelectTrigger className="w-full sm:w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DIRECTION_FILTERS.map((filter) => (
                      <SelectItem key={filter} value={filter}>
                        {DIRECTION_LABELS[filter]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {result && (
            <>
              <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <Metric label="Trades" value={String(result.totalTrades)} />
                <Metric label="Win rate" value={formatPct(result.winRatePct).replace("+", "")} />
                <Metric
                  label="Net return"
                  value={formatPct(result.netReturnPct)}
                  tone={result.netReturnPct >= 0 ? "bull" : "bear"}
                />
                <Metric
                  label="Profit factor"
                  value={result.profitFactor === null ? "∞" : formatNumber(result.profitFactor, 2)}
                />
                <Metric
                  label="Max drawdown"
                  value={`-${formatNumber(result.maxDrawdownPct, 2)}%`}
                  tone="bear"
                />
                <Metric label="Expectancy (R)" value={formatNumber(result.expectancyR, 2)} />
              </div>

              <Card className="mb-6">
                <CardHeader>
                  <CardTitle className="text-sm">
                    {DIRECTION_LABELS[selectedDirection]} equity curve — simulated (
                    {result.barsTested} bars tested)
                    {result.isDemoData ? " · DEMO data" : ""}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div style={{ height: 260 }} className="w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={result.equityCurve}
                        margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
                      >
                        <defs>
                          <linearGradient id="eq" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <XAxis dataKey="time" hide />
                        <YAxis domain={["dataMin", "dataMax"]} hide />
                        <Tooltip
                          contentStyle={{
                            background: "var(--card)",
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            fontSize: 12,
                            color: "var(--foreground)",
                          }}
                          labelFormatter={(v) => formatTime(Number(v))}
                          formatter={(v) => [formatNumber(Number(v), 2), "Equity"]}
                        />
                        <Area
                          type="monotone"
                          dataKey="equity"
                          stroke="var(--primary)"
                          strokeWidth={1.8}
                          fill="url(#eq)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">
                    {DIRECTION_LABELS[selectedDirection]} trades ({result.trades.length})
                  </CardTitle>
                </CardHeader>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Entry time</TableHead>
                      <TableHead>Side</TableHead>
                      <TableHead className="text-right">Entry</TableHead>
                      <TableHead className="text-right">Exit</TableHead>
                      <TableHead>Exit reason</TableHead>
                      <TableHead className="text-right">R multiple</TableHead>
                      <TableHead className="text-right">PnL</TableHead>
                      <TableHead className="text-right">Score</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.trades.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                          No trades met the rules in this direction. Try a lower minimum score or a
                          wider date range.
                        </TableCell>
                      </TableRow>
                    ) : (
                      result.trades.map((t, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-xs">{formatTime(t.entryTime)}</TableCell>
                          <TableCell>
                            <span
                              className={
                                t.direction === "LONG"
                                  ? "font-semibold text-bull"
                                  : "font-semibold text-bear"
                              }
                            >
                              {t.direction}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatPrice(t.entry)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatPrice(t.exit)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {t.reason}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatNumber(t.rMultiple, 2)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "text-right font-medium tabular-nums",
                              t.pnl >= 0 ? "text-bull" : "text-bear",
                            )}
                          >
                            {formatNumber(t.pnl, 2)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t.score.toFixed(0)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </Card>
            </>
          )}
        </>
      ) : (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Configure the simulation and press “Run 3 comparisons”. The same loaded historical
            candles will be used for BOTH, LONG ONLY and SHORT ONLY. No live trades are placed.
          </CardContent>
        </Card>
      )}
    </AppShell>
  );
}