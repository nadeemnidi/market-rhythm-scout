import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, BookmarkCheck, BookmarkPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppShell, DemoBadge, TrendPill } from "@/components/app-shell";
import { DirectionBadge, PriceChart, ScoreMeter } from "@/components/signal-bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSymbolAnalysis } from "@/lib/analysis";
import { ConfirmedLevelsGrid, ConfirmedStatusBadge, EvidenceList } from "@/components/confirmed-bits";
import { useConfirmedSymbol } from "@/lib/confirmed-scan";
import { formatNumber, formatPct, formatPrice, formatTime, humanReason, humanWarning } from "@/lib/format";
import { symbolLabel, symbolName } from "@/lib/market";
import { useHistory, useSettings } from "@/lib/settings-store";
import { TIMEFRAME_LABELS, type TimeframeContext } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/signals/$symbol")({
  head: () => ({
    meta: [
      { title: "Signal detail — CryptoBise AI" },
      {
        name: "description",
        content:
          "Full rule breakdown, indicator snapshot, market structure and ATR-based levels for a single symbol.",
      },
      { property: "og:title", content: "Signal detail — CryptoBise AI" },
      {
        property: "og:description",
        content: "Transparent rule-by-rule signal breakdown with ATR stops and R-multiple targets.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SignalDetail,
});

function LevelRow({ label, value, tone }: { label: string; value: number | null; tone?: "bull" | "bear" }) {
  return (
    <div className="flex items-center justify-between border-b border-border/60 py-2 last:border-0">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-sm font-semibold tabular-nums",
          tone === "bull" && "text-bull",
          tone === "bear" && "text-bear",
        )}
      >
        {formatPrice(value)}
      </span>
    </div>
  );
}

function TimeframeCard({ ctx }: { ctx: TimeframeContext }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-sm">
          {TIMEFRAME_LABELS[ctx.timeframe]}
          <TrendPill state={ctx.trend} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5 text-xs">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Momentum</span>
          <TrendPill state={ctx.momentum} />
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Structure</span>
          <span className="font-medium">
            {ctx.structure.lastLabel} · {ctx.structure.bias}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Breakout</span>
          <span className="font-medium">{ctx.breakout}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">RSI14</span>
          <span className="tabular-nums">{formatNumber(ctx.snapshot.rsi14, 1)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">ATR%</span>
          <span className="tabular-nums">{formatNumber(ctx.snapshot.atrPct, 2)}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Volume ratio</span>
          <span className={cn("tabular-nums", ctx.volumeSpike && "font-semibold text-warning")}>
            {ctx.snapshot.volumeRatio !== null ? `${ctx.snapshot.volumeRatio.toFixed(2)}x` : "—"}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Nearest S / R</span>
          <span className="tabular-nums">
            {formatPrice(ctx.levels.nearestSupport)} / {formatPrice(ctx.levels.nearestResistance)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function SignalDetail() {
  const { symbol } = Route.useParams();
  const { settings } = useSettings();
  const analysis = useSymbolAnalysis(symbol, settings);
  const { add } = useHistory();
  const [saved, setSaved] = useState(false);

  if (analysis.isLoading) {
    return (
      <AppShell title={symbolLabel(symbol)} right={<DemoBadge isDemo={settings.dataSource === "demo"} />}>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-96 lg:col-span-2" />
          <Skeleton className="h-96" />
        </div>
      </AppShell>
    );
  }

  if (analysis.isError || !analysis.data) {
    return (
      <AppShell title={symbolLabel(symbol)} right={<DemoBadge isDemo={settings.dataSource === "demo"} />}>
        <Card className="border-destructive/40">
          <CardContent className="py-6 text-sm text-muted-foreground">
            Market data for {symbolLabel(symbol)} could not be loaded. If you selected the live
            source, the exchange endpoint may be unreachable — switch back to DEMO in Settings.
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const { signal, contexts, candles } = analysis.data;
  const snapshot = contexts[signal.triggerTimeframe]?.snapshot;
  const levels = signal.levels;
  const positionSize =
    levels && levels.riskPerUnit > 0
      ? (settings.accountSize * (settings.riskPerTradePct / 100)) / levels.riskPerUnit
      : null;

  const handleSave = () => {
    const rec = add(signal);
    if (rec) {
      setSaved(true);
      toast.success("Signal stored in history", {
        description: `${signal.direction} ${symbolLabel(symbol)} at ${formatPrice(levels?.entry)}`,
      });
    } else {
      toast.info("Only LONG/SHORT signals with levels can be stored.");
    }
  };

  return (
    <AppShell
      title={`${symbolName(symbol)} (${symbolLabel(symbol)})`}
      subtitle={`Signal calculated ${formatTime(signal.createdAt)} on the ${TIMEFRAME_LABELS[signal.triggerTimeframe]} trigger timeframe.`}
      right={<DemoBadge isDemo={signal.isDemoData} />}
    >
      <ConfirmedPanel symbol={symbol} />
      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="flex items-center gap-3">
              <DirectionBadge direction={signal.direction} />
              <span className="text-2xl font-semibold tabular-nums">
                {formatPrice(snapshot?.close)}
              </span>
            </div>
            <div className="w-40">
              <ScoreMeter score={signal.score} />
            </div>
          </CardHeader>
          <CardContent>
            <PriceChart candles={candles["1h"] ?? []} height={300} />
            <p className="mt-2 text-[11px] text-muted-foreground">
              1H closes, last 120 bars. Score {signal.score.toFixed(1)}/100 is a weighted count of
              passed rules — not a probability or accuracy figure.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Trade levels (ATR-based)</CardTitle>
            {signal.direction !== "WAIT" && (
              <Button size="sm" variant="outline" onClick={handleSave} disabled={saved}>
                {saved ? (
                  <BookmarkCheck className="size-4" />
                ) : (
                  <BookmarkPlus className="size-4" />
                )}
                {saved ? "Stored" : "Store signal"}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {levels ? (
              <>
                <LevelRow label="Entry (last close)" value={levels.entry} />
                <LevelRow label="Stop loss" value={levels.stopLoss} tone="bear" />
                <LevelRow label="Take profit 1" value={levels.takeProfit1} tone="bull" />
                <LevelRow label="Take profit 2" value={levels.takeProfit2} tone="bull" />
                <LevelRow label="Take profit 3" value={levels.takeProfit3} tone="bull" />
                <LevelRow label="Reward:risk (to TP2)" value={levels.riskReward} />
                <div className="mt-3 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
                  Position size at {settings.riskPerTradePct}% risk of{" "}
                  {formatNumber(settings.accountSize, 0)} account:{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {positionSize !== null ? formatNumber(positionSize, 4) : "—"}
                  </span>{" "}
                  units (maths only — not advice).
                </div>
              </>
            ) : (
              <p className="py-4 text-sm text-muted-foreground">
                No directional signal: the engine is in WAIT, so no entry, stop or targets are
                published.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Rule breakdown</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {signal.rules.map((rule) => (
              <div key={rule.id} className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span>{rule.label}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    weight {rule.weight} · {rule.score === 1 ? "met" : rule.score === 0.5 ? "partial" : "not met"}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full",
                      rule.score === 1 ? "bg-bull" : rule.score === 0.5 ? "bg-warning" : "bg-bear/70",
                    )}
                    style={{ width: `${rule.score * 100}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">{rule.detail}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Reasons</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                {signal.reasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
                    {humanReason(r)}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          {signal.warnings.length > 0 && (
            <Card className="border-warning/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm text-warning">
                  <AlertTriangle className="size-4" /> Data-quality warnings
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {signal.warnings.map((w) => (
                    <li key={w}>{humanWarning(w)}</li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Indicator snapshot ({TIMEFRAME_LABELS[signal.triggerTimeframe]})</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-muted-foreground">EMA20</span><span className="tabular-nums">{formatPrice(snapshot?.ema20)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">EMA50</span><span className="tabular-nums">{formatPrice(snapshot?.ema50)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">EMA200</span><span className="tabular-nums">{formatPrice(snapshot?.ema200)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">RSI14</span><span className="tabular-nums">{formatNumber(snapshot?.rsi14, 1)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">MACD hist</span><span className="tabular-nums">{formatNumber(snapshot?.macdHistogram, 4)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">ATR14</span><span className="tabular-nums">{formatPrice(snapshot?.atr14)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">BB width</span><span className="tabular-nums">{snapshot?.bbWidthPct != null ? formatPct(snapshot.bbWidthPct).replace("+", "") : "—"}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Vol / SMA20</span><span className="tabular-nums">{snapshot?.volumeRatio != null ? `${snapshot.volumeRatio.toFixed(2)}x` : "—"}</span></div>
            </CardContent>
          </Card>
        </div>
      </div>

      <h2 className="mb-3 text-sm font-semibold">Multi-timeframe confirmation</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {TIMEFRAMES.map((tf) => {
          const ctx = contexts[tf];
          return ctx ? <TimeframeCard key={tf} ctx={ctx} /> : null;
        })}
      </div>
    </AppShell>
  );
}

function ConfirmedPanel({ symbol }: { symbol: string }) {
  const { settings } = useSettings();
  const q = useConfirmedSymbol(symbol, settings);
  return (
    <Card className="mb-6">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">Confirmed-signal check (Binance USD-M, closed candles)</CardTitle>
        {q.data ? <ConfirmedStatusBadge e={q.data} /> : null}
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : q.isError || !q.data ? (
          <p className="text-sm text-muted-foreground">
            UNCONFIRMED — live data unavailable: {(q.error as Error | null)?.message ?? "unknown error"}.
          </p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2"><EvidenceList e={q.data} /></div>
            <div className="space-y-3">
              <ConfirmedLevelsGrid e={q.data} />
              <p className="text-xs text-muted-foreground">
                Evaluated {formatTime(q.data.evaluatedAt)}. Rules-based checklist — not a probability or guarantee. No orders are placed.
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
