import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FlaskConical,
  Info,
  Layers,
  ShieldAlert,
  Split,
  TrendingUp,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { AppShell, DemoBadge } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  haveConsistentDatasets,
  runBacktest,
  type BacktestDirectionFilter,
  type BacktestRunResult,
  type ReliabilityWarning,
} from "@/lib/backtest";
import { closedOnly } from "@/lib/market/candles";
import { formatNumber, formatPct, formatPrice, formatTime } from "@/lib/format";
import { DEMO_SYMBOLS, getDataSource } from "@/lib/market";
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

function ReliabilityBanner({ warnings }: { warnings: ReliabilityWarning[] }) {
  if (warnings.length === 0) {
    return (
      <div className="mb-6 flex items-center gap-3 rounded-lg border border-bull/30 bg-bull/10 p-4 text-sm text-bull">
        <CheckCircle2 className="size-5 shrink-0" />
        <div>
          <p className="font-semibold">All Reliability Checks Passed</p>
          <p className="text-xs opacity-90">
            Strategy meets strict statistical criteria: robust trade sample, healthy profit factor,
            resilient out-of-sample testing, and continuous candle data.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-6 space-y-2">
      {warnings.map((w, idx) => {
        const isError = w.severity === "error";
        const isWarning = w.severity === "warning";
        return (
          <div
            key={idx}
            className={cn(
              "flex items-start gap-3 rounded-lg border p-3.5 text-sm",
              isError && "border-bear/40 bg-bear/10 text-bear",
              isWarning && "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
              !isError &&
                !isWarning &&
                "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400",
            )}
          >
            {isError ? (
              <AlertCircle className="mt-0.5 size-5 shrink-0" />
            ) : isWarning ? (
              <AlertTriangle className="mt-0.5 size-5 shrink-0" />
            ) : (
              <Info className="mt-0.5 size-5 shrink-0" />
            )}
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{w.title}</span>
                {w.metric && (
                  <Badge
                    variant={isError ? "destructive" : "secondary"}
                    className="px-1.5 py-0 text-[10px]"
                  >
                    {w.metric}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs opacity-90">{w.message}</p>
            </div>
          </div>
        );
      })}
    </div>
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
  const [startingEquity, setStartingEquity] = useState("10000");
  const [selectedDirection, setSelectedDirection] = useState<BacktestDirectionFilter>("BOTH");

  const [running, setRunning] = useState(false);
  const [comparisonResults, setComparisonResults] = useState<BacktestRunResult[]>([]);

  const result =
    comparisonResults.find((item) => item.directionFilter === selectedDirection) ?? null;
  const baselineResult = comparisonResults[0];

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
        startingEquity: Number(startingEquity) || 10000,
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

  return (
    <AppShell
      title="Backtest"
      subtitle="Simulated historical calculation over the loaded candles. Entries fill at the next bar's open with your fee and slippage assumptions; if stop and target are touched in the same bar, the stop is assumed first. Results are not live trading performance."
      right={<DemoBadge isDemo={settings.dataSource === "demo"} />}
    >
      <Card className="mb-6">
        <CardContent className="grid gap-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Symbol</Label>
            <Select value={symbol} onValueChange={setSymbol}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEMO_SYMBOLS.map((s) => (
                  <SelectItem key={s.symbol} value={s.symbol}>
                    {s.base}/{s.quote}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
            <Label htmlFor="bt-equity">Starting equity</Label>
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

      {comparisonResults.length > 0 && baselineResult ? (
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
                        <TableCell
                          key={r.directionFilter}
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
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle className="text-sm">Historical dataset verification</CardTitle>
                <Badge
                  variant={
                    baselineResult.dateCoverage.coveragePct >= 98 ? "default" : "destructive"
                  }
                >
                  {formatNumber(baselineResult.dateCoverage.coveragePct, 1)}% Coverage
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
<div className="grid gap-2 sm:grid-cols-3">
                <p>
                  <span className="text-muted-foreground">Fetched candles: </span>
                  <strong>{baselineResult.dateCoverage.fetchedCandles}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">Warmup candles: </span>
                  <strong>{baselineResult.dateCoverage.warmupCandles}</strong>
                </p>
                <p>
                  <span className="text-muted-foreground">Effective tested: </span>
                  <strong className="text-bull">
                    {baselineResult.dateCoverage.effectiveTestedCandles}
                  </strong>
                </p>
              </div>
              <p>
                <span className="text-muted-foreground">Actual data range: </span>
                <strong>
                  {baselineResult.datasetStartTime !== null
                    ? formatTime(baselineResult.datasetStartTime)
                    : "—"}
                  {" — "}
                  {baselineResult.datasetEndTime !== null
                    ? formatTime(baselineResult.datasetEndTime)
                    : "—"}
                </strong>
              </p>
              <p>
                <span className="text-muted-foreground">Dataset fingerprint: </span>
                <span className="font-mono text-xs">{baselineResult.datasetFingerprint}</span>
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

{baselineResult.isDemoData && (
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
                    Select which direction's detailed analytics and trade logs to view.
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
              {/* Reliability Warnings Section */}
              <ReliabilityBanner warnings={result.reliabilityWarnings} />

              {/* Summary Metrics */}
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

              {/* V2 Analytics Tabs */}
              <Tabs defaultValue="equity-trades" className="space-y-4">
                <TabsList className="flex flex-wrap h-auto gap-1 bg-muted p-1">
                  <TabsTrigger value="equity-trades" className="text-xs">
                    Equity & Trades ({result.trades.length})
                  </TabsTrigger>
                  <TabsTrigger value="monthly" className="text-xs">
                    Monthly Performance ({result.monthly.length} mo)
                  </TabsTrigger>
                  <TabsTrigger value="out-of-sample" className="text-xs">
                    Out-of-Sample (70/30)
                  </TabsTrigger>
                  <TabsTrigger value="skipped-signals" className="text-xs">
                    Skipped Signals ({result.skippedSignals.total})
                  </TabsTrigger>
                  <TabsTrigger value="date-coverage" className="text-xs">
                    Date Coverage ({formatNumber(result.dateCoverage.coveragePct, 0)}%)
                  </TabsTrigger>
                </TabsList>

                {/* Tab 1: Equity Curve & Trades Log */}
                <TabsContent value="equity-trades" className="space-y-6">
                  <Card>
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
                            <TableCell
                              colSpan={8}
                              className="py-8 text-center text-muted-foreground"
                            >
                              No trades met the rules in this direction. Try a lower minimum score
                              or a wider date range.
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
                </TabsContent>

                {/* Tab 2: Monthly Performance */}
                <TabsContent value="monthly">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm">
                        Monthly Performance Breakdown ({result.monthly.length} months)
                      </CardTitle>
                    </CardHeader>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Month</TableHead>
                          <TableHead className="text-right">Trades</TableHead>
                          <TableHead className="text-right">Win rate</TableHead>
                          <TableHead className="text-right">Gross profit</TableHead>
                          <TableHead className="text-right">Gross loss</TableHead>
                          <TableHead className="text-right">Profit factor</TableHead>
                          <TableHead className="text-right">Net PnL</TableHead>
                          <TableHead className="text-right">Return %</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {result.monthly.length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={8}
                              className="py-8 text-center text-muted-foreground"
                            >
                              No monthly trade activity recorded.
                            </TableCell>
                          </TableRow>
                        ) : (
                          result.monthly.map((m) => (
                            <TableRow key={m.month}>
                              <TableCell className="font-mono text-xs font-medium">
                                {m.month}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{m.trades}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {formatPct(m.winRatePct).replace("+", "")}
                              </TableCell>
                              <TableCell className="text-right tabular-nums text-bull">
                                +{formatNumber(m.grossProfit, 2)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums text-bear">
                                -{formatNumber(m.grossLoss, 2)}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {m.profitFactor === null ? "∞" : formatNumber(m.profitFactor, 2)}
                              </TableCell>
                              <TableCell
                                className={cn(
                                  "text-right font-medium tabular-nums",
                                  m.netPnl >= 0 ? "text-bull" : "text-bear",
                                )}
                              >
                                {formatNumber(m.netPnl, 2)}
                              </TableCell>
                              <TableCell
                                className={cn(
                                  "text-right font-medium tabular-nums",
                                  m.returnPct >= 0 ? "text-bull" : "text-bear",
                                )}
                              >
                                {formatPct(m.returnPct)}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </Card>
                </TabsContent>

                {/* Tab 3: Out-of-Sample 70/30 Split */}
                <TabsContent value="out-of-sample">
                  <Card>
                    <CardHeader>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <CardTitle className="text-sm">
                            Chronological Out-of-Sample Split (70% Train / 30% Test)
                          </CardTitle>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Strict chronological partitioning with zero lookahead bias. Evaluates
                            whether signal rules generalize to unseen market conditions.
                          </p>
                        </div>
                        <Badge
                          variant={
                            result.outOfSample.verdict === "RESILIENT"
                              ? "default"
                              : result.outOfSample.verdict === "MODERATE_DEGRADATION"
                                ? "secondary"
                                : "destructive"
                          }
                        >
                          {result.outOfSample.verdict.replace("_", " ")}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="rounded-md border p-3 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Split Cutoff: </span>
                        <span className="font-mono">
                          {formatTime(result.outOfSample.splitTimestamp)}
                        </span>
                        <span className="mx-2">•</span>
                        <span>{result.outOfSample.verdictDetail}</span>
                      </div>

                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Metric</TableHead>
                            <TableHead className="text-right">In-Sample (Training 70%)</TableHead>
                            <TableHead className="text-right">
                              Out-of-Sample (Testing 30%)
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow>
                            <TableCell>Bars evaluated</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.inSample.barsCount}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.outOfSample.barsCount}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Trades</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.inSample.tradesCount}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.outOfSample.tradesCount}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Win rate</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatPct(result.outOfSample.inSample.winRatePct).replace("+", "")}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatPct(result.outOfSample.outOfSample.winRatePct).replace(
                                "+",
                                "",
                              )}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Net PnL</TableCell>
                            <TableCell
                              className={cn(
                                "text-right font-medium tabular-nums",
                                result.outOfSample.inSample.netPnl >= 0 ? "text-bull" : "text-bear",
                              )}
                            >
                              {formatNumber(result.outOfSample.inSample.netPnl, 2)}
                            </TableCell>
                            <TableCell
                              className={cn(
                                "text-right font-medium tabular-nums",
                                result.outOfSample.outOfSample.netPnl >= 0
                                  ? "text-bull"
                                  : "text-bear",
                              )}
                            >
                              {formatNumber(result.outOfSample.outOfSample.netPnl, 2)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Return %</TableCell>
                            <TableCell
                              className={cn(
                                "text-right font-medium tabular-nums",
                                result.outOfSample.inSample.returnPct >= 0
                                  ? "text-bull"
                                  : "text-bear",
                              )}
                            >
                              {formatPct(result.outOfSample.inSample.returnPct)}
                            </TableCell>
                            <TableCell
                              className={cn(
                                "text-right font-medium tabular-nums",
                                result.outOfSample.outOfSample.returnPct >= 0
                                  ? "text-bull"
                                  : "text-bear",
                              )}
                            >
                              {formatPct(result.outOfSample.outOfSample.returnPct)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Profit factor</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.inSample.profitFactor === null
                                ? "∞"
                                : formatNumber(result.outOfSample.inSample.profitFactor, 2)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {result.outOfSample.outOfSample.profitFactor === null
                                ? "∞"
                                : formatNumber(result.outOfSample.outOfSample.profitFactor, 2)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Max drawdown</TableCell>
                            <TableCell className="text-right tabular-nums text-bear">
                              -{formatNumber(result.outOfSample.inSample.maxDrawdownPct, 2)}%
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-bear">
                              -{formatNumber(result.outOfSample.outOfSample.maxDrawdownPct, 2)}%
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Expectancy (R)</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatNumber(result.outOfSample.inSample.expectancyR, 2)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatNumber(result.outOfSample.outOfSample.expectancyR, 2)}
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                </TabsContent>

                {/* Tab 4: Skipped Signals */}
                <TabsContent value="skipped-signals">
                  <Card>
                    <CardHeader>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <CardTitle className="text-sm">
                            Skipped Signals While in Position ({result.skippedSignals.total})
                          </CardTitle>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Valid setup signals detected while an existing trade was active. One
                            position is held at a time to prevent duplicate capital risk.
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          <Badge variant="outline">Total: {result.skippedSignals.total}</Badge>
                          <Badge variant="secondary">LONG: {result.skippedSignals.longCount}</Badge>
                          <Badge variant="secondary">
                            SHORT: {result.skippedSignals.shortCount}
                          </Badge>
                          <Badge variant="outline">
                            Same Side: {result.skippedSignals.sameDirectionCount}
                          </Badge>
                          <Badge variant="outline">
                            Opposite Side: {result.skippedSignals.oppositeDirectionCount}
                          </Badge>
                        </div>
                      </div>
                    </CardHeader>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Signal time</TableHead>
                          <TableHead>Side</TableHead>
                          <TableHead className="text-right">Score</TableHead>
                          <TableHead>Skip reason</TableHead>
                          <TableHead>Active trade context</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {result.skippedSignals.signals.length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={5}
                              className="py-8 text-center text-muted-foreground"
                            >
                              No signals were skipped during active positions.
                            </TableCell>
                          </TableRow>
                        ) : (
                          result.skippedSignals.signals.slice(0, 50).map((s, idx) => (
                            <TableRow key={idx}>
                              <TableCell className="text-xs">{formatTime(s.time)}</TableCell>
                              <TableCell>
                                <span
                                  className={
                                    s.direction === "LONG"
                                      ? "font-semibold text-bull"
                                      : "font-semibold text-bear"
                                  }
                                >
                                  {s.direction}
                                </span>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {s.score.toFixed(0)}
                              </TableCell>
                              <TableCell className="text-xs font-medium">
                                {s.reason === "SAME_DIRECTION_POSITION_OPEN"
                                  ? "Same-direction position open"
                                  : "Opposite position open"}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {s.reasonDetail}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                    {result.skippedSignals.signals.length > 50 && (
                      <div className="border-t p-3 text-center text-xs text-muted-foreground">
                        Showing first 50 of {result.skippedSignals.total} skipped signals.
                      </div>
                    )}
                  </Card>
                </TabsContent>

                {/* Tab 5: Date Coverage */}
                <TabsContent value="date-coverage">
                  <Card>
                    <CardHeader>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <CardTitle className="text-sm">
                            Historical Candle Coverage & Data Integrity
                          </CardTitle>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Verification of requested vs actual candle range, expected candle
                            counts, and time continuity.
                          </p>
                        </div>
                        <Badge
                          variant={
                            result.dateCoverage.coveragePct >= 98 ? "default" : "destructive"
                          }
                        >
                          {formatNumber(result.dateCoverage.coveragePct, 1)}% Coverage
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4 text-sm">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <div className="rounded-lg border p-3">
                          <p className="text-xs text-muted-foreground">Fetched Candles</p>
                          <p className="text-lg font-semibold tabular-nums">
                            {result.dateCoverage.fetchedCandles}
                          </p>
                        </div>
                        <div className="rounded-lg border p-3">
                          <p className="text-xs text-muted-foreground">Warmup Required</p>
                          <p className="text-lg font-semibold tabular-nums text-muted-foreground">
                            {result.dateCoverage.warmupCandles}
                          </p>
                        </div>
                        <div className="rounded-lg border p-3">
                          <p className="text-xs text-muted-foreground">Effective Tested</p>
                          <p className="text-lg font-semibold tabular-nums text-bull">
                            {result.dateCoverage.effectiveTestedCandles}
                          </p>
                        </div>
                        <div className="rounded-lg border p-3">
                          <p className="text-xs text-muted-foreground">Missing in Range</p>
                          <p
                            className={cn(
                              "text-lg font-semibold tabular-nums",
                              result.dateCoverage.missingCandles > 0 ? "text-bear" : "text-bull",
                            )}
                          >
                            {result.dateCoverage.missingCandles}
                          </p>
                        </div>
                        <div className="rounded-lg border p-3">
                          <p className="text-xs text-muted-foreground">Detected Gaps</p>
                          <p
                            className={cn(
                              "text-lg font-semibold tabular-nums",
                              result.dateCoverage.hasGaps ? "text-bear" : "text-bull",
                            )}
                          >
                            {result.dateCoverage.gaps.length}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2 text-xs">
                        <p>
                          <span className="text-muted-foreground">Requested Range: </span>
                          <strong>{result.dateCoverage.requestedFrom}</strong> to{" "}
                          <strong>{result.dateCoverage.requestedTo}</strong>
                        </p>
                        <p>
                          <span className="text-muted-foreground">Actual Candle Span: </span>
                          <strong>{formatTime(result.dateCoverage.actualStart)}</strong> to{" "}
                          <strong>{formatTime(result.dateCoverage.actualEnd)}</strong>
                        </p>
                      </div>

                      {result.dateCoverage.hasGaps && (
                        <div className="space-y-2">
                          <p className="text-xs font-semibold text-bear">
                            Detected Gaps in Candle History:
                          </p>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Gap start</TableHead>
                                <TableHead>Gap end</TableHead>
                                <TableHead className="text-right">Missing candles</TableHead>
                                <TableHead className="text-right">Duration</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {result.dateCoverage.gaps.map((g, i) => (
                                <TableRow key={i}>
                                  <TableCell className="text-xs">{formatTime(g.from)}</TableCell>
                                  <TableCell className="text-xs">{formatTime(g.to)}</TableCell>
                                  <TableCell className="text-right tabular-nums text-bear">
                                    {g.missingCandles}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">
                                    {(g.durationMs / (60 * 1000)).toFixed(0)} min
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
              </Tabs>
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
