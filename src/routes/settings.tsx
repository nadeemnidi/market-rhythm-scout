import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppShell, DemoBadge } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useMonitorHealth } from "@/lib/monitor/use-monitor";
import { useSettings } from "@/lib/settings-store";
import { FeedBadge } from "@/components/confirmed-bits";
import { PROVIDERS } from "@/lib/providers";
import type { DataSourceId } from "@/lib/types";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — CryptoBise AI" },
      { name: "description", content: "Data source, signal thresholds, monitor connection, browser notifications and Telegram status." },
      { property: "og:title", content: "Settings — CryptoBise AI" },
      { property: "og:description", content: "Configure data source, thresholds, monitor and alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

function NumberField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Input type="number" step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function SettingsPage() {
  const { settings, update, reset } = useSettings();
  const [url, setUrl] = useState(settings.monitorUrl);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  useEffect(() => setUrl(settings.monitorUrl), [settings.monitorUrl]);
  useEffect(() => {
    setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);
  const health = useMonitorHealth(settings.monitorUrl);

  async function requestPermission() {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setPerm(p);
    if (p === "granted") {
      update({ browserNotifications: true });
      new Notification("Notification permission test", { body: "Test only — not a market signal." });
    } else toast.error("Notifications were not allowed by the browser.");
  }

  return (
    <AppShell title="Settings" subtitle="Stored in this browser only." right={<DemoBadge isDemo={settings.dataSource === "demo"} />}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold">Data source (in-app analysis)</h2>
          <Select value={settings.dataSource} onValueChange={(v) => update({ dataSource: v as DataSourceId })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="demo">DEMO (synthetic, seeded)</SelectItem>
              <SelectItem value="binance">Binance spot (public)</SelectItem>
              <SelectItem value="binance-futures">Binance USD-M perpetuals (public)</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">Live sources fetch on refresh while a page is open. Binance may block some regions; errors are shown instead of fake prices.</p>
          <div className="grid grid-cols-2 gap-3">
            <NumberField label="Min score (0-100)" value={settings.minScore} onChange={(v) => update({ minScore: v })} />
            <NumberField label="Min R:R" step={0.1} value={settings.minRiskReward} onChange={(v) => update({ minRiskReward: v })} />
            <NumberField label="ATR stop multiple" step={0.1} value={settings.atrStopMultiple} onChange={(v) => update({ atrStopMultiple: v })} />
            <NumberField label="Refresh (sec)" value={settings.scanIntervalSec} onChange={(v) => update({ scanIntervalSec: Math.max(15, v) })} />
            <NumberField label="Risk per trade %" step={0.1} value={settings.riskPerTradePct} onChange={(v) => update({ riskPerTradePct: v })} />
            <NumberField label="Account size" value={settings.accountSize} onChange={(v) => update({ accountSize: v })} />
          </div>
          <Button variant="outline" size="sm" onClick={reset}>Reset to defaults</Button>
        </Card>

        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold">External monitor connection (not included)</h2>
          <p className="text-xs text-muted-foreground">
            No always-on worker or scheduler is bundled. Optionally enter a separately operated HTTPS service that exposes <code>/health</code> and <code>/signals</code>.
          </p>
          <div className="flex gap-2">
            <Input placeholder="https://monitor.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button onClick={() => { update({ monitorUrl: url.trim() }); toast.success("Monitor address saved"); }}>Save</Button>
          </div>
          <p className="text-xs">
            Status:{" "}
            {!settings.monitorUrl ? <span className="text-warning">not configured</span>
              : health.isError ? <span className="text-bear">unreachable ({(health.error as Error).message})</span>
              : health.data ? <span className="text-bull">{health.data.status}, stream {health.data.connected ? "connected" : "disconnected"}</span>
              : "checking…"}
          </p>

          <h2 className="pt-2 text-sm font-semibold">Browser notifications</h2>
          <p className="text-xs text-muted-foreground">Market alerts fire only for newly CONFIRMED signals while a supported Scanner or Monitor tab is open. Scanner duplicates are suppressed for 24h; the permission test is not a market alert. Permission: <b>{perm}</b></p>
          <div className="flex items-center gap-3">
            {perm !== "granted" ? (
              <Button size="sm" variant="outline" disabled={perm === "unsupported" || perm === "denied"} onClick={requestPermission}>
                Allow notifications
              </Button>
            ) : null}
            <div className="flex items-center gap-2">
              <Switch id="bn" checked={settings.browserNotifications && perm === "granted"} disabled={perm !== "granted"} onCheckedChange={(v) => update({ browserNotifications: v })} />
              <Label htmlFor="bn" className="text-xs">Notify on new signals</Label>
            </div>
          </div>
          {perm === "denied" ? <p className="text-xs text-bear">Blocked in browser settings — re-enable notifications for this site there.</p> : null}

          <h2 className="pt-2 text-sm font-semibold">Telegram alerts</h2>
          <p className="text-xs">
            Status: <span className="font-semibold text-bear">NOT CONNECTED</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Needs a secure server-side sender and bot credentials. Bot tokens are never entered or stored in this browser.
          </p>
        </Card>
        <Card className="space-y-3 p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold">Data sources &amp; integrations</h2>
          <ul className="space-y-2">
            {PROVIDERS.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{p.name} <span className="text-muted-foreground">· {p.role}</span></div>
                  <div className="text-muted-foreground">{p.detail}</div>
                </div>
                <FeedBadge state={p.status} />
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-3 pt-2 sm:max-w-sm">
            <NumberField label="Confirmed scan batch size" value={settings.scanBatchSize} onChange={(v) => update({ scanBatchSize: Math.min(100, Math.max(5, Math.round(v))) })} />
          </div>
        </Card>
      </div>
    </AppShell>
  );
}
