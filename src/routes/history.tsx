import { createFileRoute, Link } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { AppShell, DemoBadge } from "@/components/app-shell";
import { DirectionBadge } from "@/components/signal-bits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { formatPrice, formatTime } from "@/lib/format";
import { symbolLabel } from "@/lib/market";
import { useHistory, useSettings } from "@/lib/settings-store";
import { TIMEFRAME_LABELS, type SignalOutcome } from "@/lib/types";

export const Route = createFileRoute("/history")({
  head: () => ({
    meta: [
      { title: "Signal history — CryptoBise AI" },
      {
        name: "description",
        content: "Locally stored signals with manually tracked outcomes. Stored in your browser only.",
      },
      { property: "og:title", content: "Signal history — CryptoBise AI" },
      {
        property: "og:description",
        content: "Locally stored signals with manually tracked outcomes.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HistoryPage,
});

const OUTCOMES: { value: SignalOutcome; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "tp1", label: "Hit TP1" },
  { value: "tp2", label: "Hit TP2" },
  { value: "tp3", label: "Hit TP3" },
  { value: "stopped", label: "Stopped" },
  { value: "cancelled", label: "Cancelled" },
];

function HistoryPage() {
  const { settings } = useSettings();
  const { history, setOutcome, remove, clear } = useHistory();

  return (
    <AppShell
      title="Signal history"
      subtitle="Signals you stored from the detail page, kept in your browser's local storage. Outcomes are tracked manually — this is a journal, not verified performance."
      right={
        <div className="flex items-center gap-2">
          <DemoBadge isDemo={settings.dataSource === "demo"} />
          {history.length > 0 && (
            <Button variant="outline" size="sm" onClick={clear}>
              <Trash2 className="size-4" /> Clear all
            </Button>
          )}
        </div>
      }
    >
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Stored</TableHead>
              <TableHead>Symbol</TableHead>
              <TableHead>Side</TableHead>
              <TableHead className="text-right">Score</TableHead>
              <TableHead className="text-right">Entry</TableHead>
              <TableHead className="text-right">Stop</TableHead>
              <TableHead className="text-right">TP2</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  Nothing stored yet. Open a signal from the dashboard and press “Store signal”.
                </TableCell>
              </TableRow>
            ) : (
              history.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatTime(s.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Link
                      to="/signals/$symbol"
                      params={{ symbol: s.symbol }}
                      className="font-medium hover:text-primary"
                    >
                      {symbolLabel(s.symbol)}
                    </Link>
                    <span className="ml-1 text-xs text-muted-foreground">
                      {TIMEFRAME_LABELS[s.timeframe]}
                    </span>
                    {s.isDemoData && (
                      <span className="ml-1 rounded bg-warning/10 px-1 text-[10px] font-semibold text-warning">
                        DEMO
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <DirectionBadge direction={s.direction} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{s.score.toFixed(0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatPrice(s.levels.entry)}</TableCell>
                  <TableCell className="text-right tabular-nums text-bear">
                    {formatPrice(s.levels.stopLoss)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-bull">
                    {formatPrice(s.levels.takeProfit2)}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={s.outcome}
                      onValueChange={(v) => setOutcome(s.id, v as SignalOutcome)}
                    >
                      <SelectTrigger className="h-8 w-28">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {OUTCOMES.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" onClick={() => remove(s.id)}>
                      <Trash2 className="size-4 text-muted-foreground" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
    </AppShell>
  );
}
