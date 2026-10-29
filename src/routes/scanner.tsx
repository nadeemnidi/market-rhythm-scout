import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AppShell, DemoBadge } from "@/components/app-shell";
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
import { DEMO_SYMBOLS, symbolLabel } from "@/lib/market";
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
  component: Scanner,
});

type DirectionFilter = "ALL" | SignalDirection;

function Scanner() {
  const { settings } = useSettings();
  const symbols = useMemo(() => DEMO_SYMBOLS.map((s) => s.symbol), []);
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
    <AppShell
      title="Signal scanner"
      subtitle="Every symbol scored by the same rules. Filters only hide rows — they never change how scores are calculated."
      right={<DemoBadge isDemo={settings.dataSource === "demo"} />}
    >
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
    </AppShell>
  );
}
