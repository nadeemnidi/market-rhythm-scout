import { Fragment } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Radio, ServerCrash } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { formatPrice, formatTime } from "@/lib/format";
import { ORDER_FLOW_LIMITATIONS } from "@/lib/monitor/orderflow";
import type { FuturesSignalCard } from "@/lib/monitor/types";
import { useMonitorHealth, useMonitorSignals, useSignalNotifications } from "@/lib/monitor/use-monitor";
import { useSettings } from "@/lib/settings-store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/monitor")({
  head: () => ({
    meta: [
      { title: "External futures monitor — CryptoBise AI" },
      { name: "description", content: "Optional external monitor status and signal cards; no always-on worker is bundled." },
      { property: "og:title", content: "External futures monitor — CryptoBise AI" },
      { property: "og:description", content: "Display self-reported health and signal cards from a separately operated monitor." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MonitorPage,
});

function ago(ts: number | null | undefined): string {
  if (!ts) return "never";
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

function MonitorPage() {
  const { settings, hydrated } = useSettings();
  const url = settings.monitorUrl;
  const health = useMonitorHealth(url);
  const signals = useMonitorSignals(url);
  useSignalNotifications(signals.data?.signals, settings.browserNotifications);

  const h = health.data;
  const state = !url ? "unconfigured" : health.isError ? "unreachable" : !h ? "loading" : h.status;

  return (
    <AppShell
      title="24/7 futures monitor"
      subtitle="Binance USD-M USDT perpetuals, public market data only. No orders are placed. This page only displays what the always-on monitor reports — closing this tab does not stop monitoring, and the monitor does not run inside this website."
      right={
        <Badge variant="outline" className={cn(
          state === "ok" && "border-bull/50 bg-bull/10 text-bull",
          (state === "degraded" || state === "unreachable") && "border-bear/50 bg-bear/10 text-bear",
          (state === "unconfigured" || state === "loading" || state === "starting") && "border-warning/50 bg-warning/10 text-warning",
        )}>
          MONITOR: {state.toUpperCase()}
        </Badge>
      }
    >
      {hydrated && !url ? (
        <Card className="p-5">
          <div className="flex items-start gap-3">
            <ServerCrash className="mt-0.5 size-5 text-warning" />
            <div className="text-sm">
              <p className="font-medium">No monitor connected</p>
              <p className="mt-1 text-muted-foreground">
                The 24/7 monitor is a separate always-on server (VPS) you deploy from the <code>worker/</code> folder.
                Once it is running, paste its address in{" "}
                <Link to="/settings" className="text-primary underline">Settings</Link>.
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {url ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Stream" value={h ? (h.connected ? "Connected" : "Disconnected") : health.isError ? "Unreachable" : "…"} />
          <Stat label="Last market event" value={ago(h?.lastEventAt)} />
          <Stat label="Last signal" value={ago(h?.lastSignalAt)} />
          <Stat label="Reconnects" value={h ? String(h.reconnects) : "…"} />
          <Stat label="Symbols" value={h ? h.symbols.join(", ") : "…"} wide />
          <Stat label="Telegram" value={h ? (h.telegramConfigured ? "Configured on server" : "Not configured") : "…"} />
          <Stat label="Cooldown" value={h ? `${h.cooldownMinutes} min per symbol/side` : "…"} />
        </div>
      ) : null}
      {health.isError ? (
        <p className="mt-3 text-sm text-bear">Could not reach {url}/health: {(health.error as Error).message}</p>
      ) : null}

      <div className="mt-4 flex items-start gap-2 rounded-md border border-border/70 bg-card/50 p-3 text-xs text-muted-foreground">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
        {ORDER_FLOW_LIMITATIONS}
      </div>

      <h2 className="mb-3 mt-6 flex items-center gap-2 text-sm font-semibold"><Radio className="size-4 text-primary" /> Recent signals</h2>
      {url && signals.data?.signals.length === 0 ? (
        <p className="text-sm text-muted-foreground">No signals yet. Signals only appear when every rule threshold is met.</p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        {signals.data?.signals.map((s) => <SignalCardView key={s.id} s={s} />)}
      </div>
    </AppShell>
  );
}

function Stat({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <Card className={cn("p-3", wide && "sm:col-span-2")}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 truncate text-sm font-medium">{value}</div>
    </Card>
  );
}

function SignalCardView({ s }: { s: FuturesSignalCard }) {
  const long = s.direction === "LONG";
  return (
    <Card className={cn("p-4", long ? "border-bull/40" : "border-bear/40")}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={cn("rounded px-2 py-0.5 text-xs font-bold", long ? "bg-bull/15 text-bull" : "bg-bear/15 text-bear")}>{s.direction}</span>
          <span className="font-semibold">{s.symbol}</span>
          <span className="text-xs text-muted-foreground">{s.timeframe} · perp</span>
        </div>
        <span className="text-xs text-muted-foreground">Score {s.score}/100</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs font-mono">
        <dt className="text-muted-foreground">Entry zone</dt><dd>{formatPrice(s.entryZone[0])} – {formatPrice(s.entryZone[1])}</dd>
        <dt className="text-muted-foreground">Invalidation / SL</dt><dd className="text-bear">{formatPrice(s.stopLoss)}</dd>
        {s.takeProfits.map((tp, i) => (
          <Fragment key={i}><dt className="text-muted-foreground">TP{i + 1}</dt><dd className="text-bull">{formatPrice(tp)}</dd></Fragment>
        ))}
        <dt className="text-muted-foreground">Order-flow proxy</dt>
        <dd>{s.orderFlow ? `${s.orderFlow.bias} (${((s.orderFlow.deltaRatio ?? 0) * 100).toFixed(1)}%)` : "unavailable"}</dd>
      </dl>
      {s.warnings.length ? <p className="mt-2 text-[11px] text-warning">{s.warnings.join(" · ")}</p> : null}
      <p className="mt-2 text-[11px] text-muted-foreground">{formatTime(s.createdAt)}</p>
    </Card>
  );
}
