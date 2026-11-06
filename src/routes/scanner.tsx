import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { ConfirmedStatusBadge, FeedBadge } from "@/components/confirmed-bits";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfirmedAlerts } from "@/lib/alerts";
import { useConfirmedScanner } from "@/lib/confirmed-scan";
import { formatTime } from "@/lib/format";
import type { ConfirmedStatus } from "@/lib/strategy/confirm";
import { DirectionBadge, ScoreMeter } from "@/components/signal-bits";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useScan } from "@/lib/analysis";
import { formatPrice } from "@/lib/format";
import { symbolLabel } from "@/lib/market";
import { useSettings } from "@/lib/settings-store";
import { TIMEFRAME_LABELS, type SignalDirection } from "@/lib/types";

export const Route = createFileRoute("/scanner")({
  head: () => ({
    meta: [
      { title: "Scanner — CryptoBise AI" },
      {
        name: "description",
        content:
          "Scan the full symbol universe with rule-based signal scores, direction filters and trigger conditions.",
      },
      { property: "og:title", content: "Scanner — CryptoBise AI" },
      {
        property: "og:description",
        content: "Rule-based crypto signal scanner with direction, score and trigger filters.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ScannerPage,
});

type DirectionFilter = "ALL" | SignalDirection;

function LegacyScanner() {
  const { settings } = useSettings();
  const symbols = settings.watchlist;
  const scan = useScan(symbols, settings);

  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState<DirectionFilter>("ALL");
  const [minScore, setMinScore] = useState(0);
  const [triggerOnly, setTriggerOnly] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    return (scan.data ?? [])
      .filter((r) => (q ? r.symbol.toUpperCase().includes(q) : true))
      .filter((r) => (direction === "ALL" ? true : r.signal.direction === direction))
      .filter((r) => r.signal.score >= minScore)
      .filter((r) => {
        if (!triggerOnly) return true;
        return !r.signal.reasons.includes("no_entry_trigger");
      })
      .sort((a, b) => b.signal.score - a.signal.score);
  }, [scan.data, query, direction, minScore, triggerOnly]);

  return (
    <>
      <p className="mb-4 text-xs text-muted-foreground">
        Legacy weighted rule score for your watchlist ({settings.dataSource === "demo" ? "DEMO data" : "live data"}, closed candles only). This score is NOT a confirmation and NOT a probability — only the Confirmed tab can produce a tradeable signal.
      </p>
      <Card className="mb-6">
        <CardContent className="grid gap-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="scanner-search">Symbol</Label>
            <Input
              id="scanner-search"
              placeholder="e.g. BTC"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Direction</Label>
            <Select value={direction} onValueChange={(v) => setDirection(v as DirectionFilter)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All directions</SelectItem>
                <SelectItem value="LONG">LONG only</SelectItem>
                <SelectItem value="SHORT">SHORT only</SelectItem>
                <SelectItem value="WAIT">WAIT only</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Minimum score: {minScore}</Label>
            <Slider
              value={[minScore]}
              onValueChange={([v]) => setMinScore(v ?? 0)}
              min={0}
              max={100}
              step={5}
              className="py-3"
            />
          </div>
          <div className="flex items-end justify-between gap-3 pb-1">
            <Label htmlFor="trigger-only" className="leading-snug">
              Entry trigger fired only
            </Label>
            <Switch id="trigger-only" checked={triggerOnly} onCheckedChange={setTriggerOnly} />
          </div>
        </CardContent>
      </Card>

      {scan.isError ? (
        <Card className="border-destructive/40">
          <CardContent className="py-6 text-sm text-muted-foreground">
            Market data could not be loaded. If you selected the live source, the exchange endpoint
            may be unreachable — switch back to DEMO in Settings.
          </CardContent>
        </Card>
      ) : scan.isLoading ? (
        <div className="space-y-2">
          {symbols.map((s) => (
            <Skeleton key={s} className="h-12 w-full" />
          ))}
        </div>
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Symbol</TableHead>
                <TableHead className="text-right">Last price</TableHead>
                <TableHead>Direction</TableHead>
                <TableHead className="min-w-36">Rule score</TableHead>
                <TableHead className="text-right">Long</TableHead>
                <TableHead className="text-right">Short</TableHead>
                <TableHead>Trigger TF</TableHead>
                <TableHead className="text-right">Warnings</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No symbols match the current filters.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => {
                  const close = r.signal.levels?.entry ?? r.contexts["1h"]?.snapshot.close ?? null;
                  return (
                    <TableRow key={r.symbol}>
                      <TableCell>
                        <Link
                          to="/signals/$symbol"
                          params={{ symbol: r.symbol }}
                          className="font-medium text-foreground hover:text-primary"
                        >
                          {symbolLabel(r.symbol)}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPrice(close)}
                      </TableCell>
                      <TableCell>
                        <DirectionBadge direction={r.signal.direction} />
                      </TableCell>
                      <TableCell>
                        <ScoreMeter score={r.signal.score} compact />
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-bull">
                        {r.signal.longScore.toFixed(0)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-bear">
                        {r.signal.shortScore.toFixed(0)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {TIMEFRAME_LABELS[r.signal.triggerTimeframe]}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.signal.warnings.length > 0 ? (
                          <span className="text-warning">{r.signal.warnings.length}</span>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      )}
    </>
  );
}

function ScannerPage() {
  return (
    <AppShell
      title="Signal scanner"
      subtitle="Confirmed-only scan of every Binance USD-M USDT perpetual. Missing or stale data fails closed to UNCONFIRMED / NO TRADE. No orders are ever placed."
    >
      <Tabs defaultValue="confirmed">
        <TabsList className="mb-4">
          <TabsTrigger value="confirmed">Confirmed (all perpetuals)</TabsTrigger>
          <TabsTrigger value="legacy">Rule score (watchlist)</TabsTrigger>
        </TabsList>
        <TabsContent value="confirmed">
          <ConfirmedScanner />
        </TabsContent>
        <TabsContent value="legacy">
          <LegacyScanner />
        </TabsContent>
      </Tabs>
    </AppShell>
  );
}

type StatusFilter = "ALL" | ConfirmedStatus;

function ConfirmedScanner() {
  const { settings } = useSettings();
  const scan = useConfirmedScanner(settings);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const evals = useMemo(() => Object.values(scan.results), [scan.results]);
  useConfirmedAlerts(evals, settings.browserNotifications);

  const order: Record<ConfirmedStatus, number> = { CONFIRMED: 0, UNCONFIRMED: 1, NO_TRADE: 2 };
  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    return evals
      .filter((e) => (q ? e.symbol.includes(q) : true))
      .filter((e) => (status === "ALL" ? true : e.status === status))
      .sort((a, b) => order[a.status] - order[b.status] || a.symbol.localeCompare(b.symbol));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evals, query, status]);

  const total = scan.universe.data?.symbols.length ?? 0;
  const confirmed = evals.filter((e) => e.status === "CONFIRMED").length;
  const binance = scan.schedulers[0];

  return (
    <>
      <Card className="mb-4">
        <CardContent className="grid gap-3 py-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="text-xs text-muted-foreground">Universe (TRADING · USDT · PERPETUAL)</div>
            <div className="font-semibold tabular-nums">
              {scan.universe.isError ? <span className="text-bear">unavailable</span> : scan.universe.isLoading ? "loading…" : `${total} contracts`}
            </div>
            {scan.universe.data ? <div className="text-xs text-muted-foreground">listing fetched {formatTime(scan.universe.data.fetchedAt)}</div> : null}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Coverage this session</div>
            <div className="font-semibold tabular-nums">{evals.length} / {total} evaluated</div>
            <div className="text-xs text-muted-foreground">{settings.scanBatchSize} per batch · every {Math.max(30, settings.scanIntervalSec)}s{scan.running ? " · scanning…" : ""}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Confirmed now</div>
            <div className="font-semibold tabular-nums">{confirmed}</div>
            <div className="text-xs text-muted-foreground">last batch {scan.lastBatchAt ? formatTime(scan.lastBatchAt) : "—"}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Request budget</div>
            {scan.schedulers.map((s) => (
              <div key={s.name} className="text-xs tabular-nums">
                {s.name}: {s.usedWeight}/{s.budgetPerMinute}
                {s.pausedUntil ? <span className="text-bear"> · paused until {formatTime(s.pausedUntil)}</span> : null}
              </div>
            ))}
            {!binance ? <div className="text-xs text-muted-foreground">…</div> : null}
          </div>
        </CardContent>
      </Card>

      {scan.universe.isError ? (
        <Card className="mb-4 border-destructive/40">
          <CardContent className="py-4 text-sm text-muted-foreground">
            Binance exchangeInfo could not be loaded ({(scan.universe.error as Error).message}). No signals can be confirmed. Binance may block this region.
          </CardContent>
        </Card>
      ) : null}
      {(scan.venueErrors.okx || scan.venueErrors.bybit || scan.venueErrors.premium) ? (
        <Card className="mb-4 border-warning/40">
          <CardContent className="space-y-1 py-3 text-xs text-muted-foreground">
            {scan.venueErrors.premium ? <div>Binance mark/funding: <span className="text-warning">{scan.venueErrors.premium}</span></div> : null}
            {scan.venueErrors.okx ? <div>OKX: <span className="text-warning">{scan.venueErrors.okx}</span></div> : null}
            {scan.venueErrors.bybit ? <div>Bybit: <span className="text-warning">{scan.venueErrors.bybit}</span></div> : null}
            <div>Affected setups stay UNCONFIRMED.</div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="mb-4">
        <CardContent className="grid gap-4 py-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="confirmed-search">Symbol</Label>
            <Input id="confirmed-search" placeholder="e.g. BTC" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All</SelectItem>
                <SelectItem value="CONFIRMED">Confirmed only</SelectItem>
                <SelectItem value="UNCONFIRMED">Unconfirmed (data missing)</SelectItem>
                <SelectItem value="NO_TRADE">No trade</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button variant="outline" size="sm" disabled={scan.running || !scan.universe.data} onClick={() => void scan.runBatch()}>
              Scan next batch now
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Symbol</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Setup stage (15m)</TableHead>
              <TableHead className="text-right">Last closed 15m</TableHead>
              <TableHead>Binance feeds</TableHead>
              <TableHead>Venues</TableHead>
              <TableHead className="text-right">Evaluated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  {evals.length === 0 ? "First batch is loading…" : "No symbols match the current filters."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((e) => {
                const feeds = e.checks.filter((c) => c.group === "data");
                const venues = e.checks.filter((c) => c.id === "venue_okx" || c.id === "venue_bybit");
                return (
                  <TableRow key={e.symbol}>
                    <TableCell>
                      <Link to="/signals/$symbol" params={{ symbol: e.symbol }} className="font-medium hover:text-primary">
                        {e.symbol}
                      </Link>
                    </TableCell>
                    <TableCell><ConfirmedStatusBadge e={e} /></TableCell>
                    <TableCell className="text-xs text-muted-foreground">{e.side ? `${e.side} · ` : ""}{e.stage}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatPrice(e.lastClose)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {feeds.map((c) => (
                          <span key={c.id} title={c.detail}>
                            <FeedBadge state={(c.detail.split(":")[0] as "LIVE") ?? "UNAVAILABLE"} />
                          </span>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {venues.length === 0 ? <span className="text-muted-foreground">not needed</span> : venues.map((v) => (
                        <div key={v.id} className={v.pass ? "text-bull" : "text-warning"} title={v.detail}>
                          {v.id.replace("venue_", "").toUpperCase()} {v.pass ? "✓" : "✗"}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">{formatTime(e.evaluatedAt)}</TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
