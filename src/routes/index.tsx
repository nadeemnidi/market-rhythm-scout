import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Gauge, TrendingDown, TrendingUp } from "lucide-react";
import { AppShell, DemoBadge, TrendPill } from "@/components/app-shell";
import { DirectionBadge, PriceChart, ScoreMeter } from "@/components/signal-bits";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useScan, type SymbolAnalysis } from "@/lib/analysis";
import { changePct, formatPct, formatPrice } from "@/lib/format";
import { symbolLabel, symbolName } from "@/lib/market";
import { useSettings } from "@/lib/settings-store";
import { marketRegime } from "@/lib/strategy";
import { TIMEFRAME_LABELS, type Timeframe } from "@/lib/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CryptoBise AI — Crypto Trading Signals Dashboard" },
      {
        name: "description",
        content:
          "Multi-timeframe rule-based crypto market analysis dashboard. Calculated indicators, transparent 0-100 signal scores and DEMO-labelled data.",
      },
      { property: "og:title", content: "CryptoBise AI — Crypto Trading Signals Dashboard" },
      {
        property: "og:description",
        content:
          "Multi-timeframe rule-based crypto market analysis with transparent signal scores. DEMO data by default.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Dashboard,
});

const CONFIRMATION_TFS: Timeframe[] = ["4h", "1h", "15m"];

function SymbolCard({ analysis }: { analysis: SymbolAnalysis }) {
  const hourly = analysis.candles["1h"] ?? [];
  const first = hourly[0]?.close ?? 0;
  const last = hourly[hourly.length - 1]?.close ?? 0;
  const pct = changePct(first, last);

  return (
    <Link
      to="/signals/$symbol"
      params={{ symbol: analysis.symbol }}
      className="group block focus:outline-none"
    >
      <Card className="h-full transition-colors group-hover:border-primary/40 group-focus-visible:ring-2 group-focus-visible:ring-ring">
        <CardHeader className="flex-row items-start justify-between gap-2 space-y-0 pb-2">
          <div>
            <CardTitle className="text-base">{symbolName(analysis.symbol)}</CardTitle>
            <p className="text-xs text-muted-foreground">{symbolLabel(analysis.symbol)}</p>
          </div>
          <DirectionBadge direction={analysis.signal.direction} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-end justify-between">
            <span className="text-lg font-semibold tabular-nums">{formatPrice(last)}</span>
            <span
              className={
                pct >= 0
                  ? "flex items-center gap-1 text-xs font-medium text-bull"
                  : "flex items-center gap-1 text-xs font-medium text-bear"
              }
            >
              {pct >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
              {formatPct(pct)}
            </span>
          </div>
          <PriceChart candles={hourly} height={90} />
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Rule score (0-100, not a probability)</span>
            </div>
            <ScoreMeter score={analysis.signal.score} />
          </div>
          <div className="flex items-center justify-between">
            <div className="flex gap-1.5">
              {CONFIRMATION_TFS.map((tf) => (
                <span key={tf} className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  {TIMEFRAME_LABELS[tf]}
                  <TrendPill state={analysis.contexts[tf]?.trend ?? "neutral"} />
                </span>
              ))}
            </div>
            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function Dashboard() {
  const { settings } = useSettings();
  const scan = useScan(settings.watchlist, settings);
  const results = scan.data ?? [];
  const regime = results.length > 0 ? marketRegime(results.map((r) => r.contexts)) : null;
  const isDemo = settings.dataSource === "demo";
  const actionable = results.filter((r) => r.signal.direction !== "WAIT");

  return (
    <AppShell
      title="Market dashboard"
      subtitle="Multi-timeframe rule analysis across your watchlist. The score is a weighted count of passed rules — not a probability, accuracy or prediction."
      right={<DemoBadge isDemo={isDemo} />}
    >
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Gauge className="size-4" /> Market regime
            </CardTitle>
          </CardHeader>
          <CardContent>
            {regime ? (
              <>
                <p className="text-lg font-semibold">{regime.label}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {regime.bullish} bullish · {regime.bearish} bearish · {regime.neutral} neutral
                  (4H/1H trend per symbol)
                </p>
              </>
            ) : (
              <Skeleton className="h-8 w-40" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Watchlist coverage
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold tabular-nums">
              {results.length} / {settings.watchlist.length} symbols
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Refreshes every {settings.scanIntervalSec}s
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Actionable signals
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-lg font-semibold tabular-nums">{actionable.length}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              LONG/SHORT signals passing min score {settings.minScore} and min R:R{" "}
              {settings.minRiskReward}
            </p>
          </CardContent>
        </Card>
      </div>

      {scan.isError ? (
        <Card className="border-destructive/40">
          <CardContent className="py-6 text-sm text-muted-foreground">
            Market data could not be loaded. If you selected the live source, the exchange endpoint
            may be unreachable — switch back to DEMO in Settings.
          </CardContent>
        </Card>
      ) : scan.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {settings.watchlist.map((s) => (
            <Skeleton key={s} className="h-64 w-full" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {results.map((r) => (
            <SymbolCard key={r.symbol} analysis={r} />
          ))}
        </div>
      )}
    </AppShell>
  );
}
