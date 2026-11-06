import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatPrice, formatTime } from "@/lib/format";
import type { FeedState } from "@/lib/market/candles";
import type { ProviderStatus } from "@/lib/providers";
import type { Check, ConfirmedEvaluation } from "@/lib/strategy/confirm";
import { cn } from "@/lib/utils";

export function ConfirmedStatusBadge({ e }: { e: ConfirmedEvaluation }) {
  const label = e.status === "CONFIRMED" ? `CONFIRMED ${e.direction}` : e.status === "NO_TRADE" ? "NO TRADE" : "UNCONFIRMED";
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-semibold whitespace-nowrap",
        e.status === "CONFIRMED" && e.direction === "LONG" && "border-bull/50 bg-bull/15 text-bull",
        e.status === "CONFIRMED" && e.direction === "SHORT" && "border-bear/50 bg-bear/15 text-bear",
        e.status === "NO_TRADE" && "border-border bg-muted text-muted-foreground",
        e.status === "UNCONFIRMED" && "border-warning/50 bg-warning/10 text-warning",
      )}
    >
      {label}
    </Badge>
  );
}

export function FeedBadge({ state }: { state: FeedState | ProviderStatus }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "text-[10px] font-semibold",
        (state === "LIVE" || state === "PUBLIC") && "border-bull/50 text-bull",
        state === "STALE" && "border-warning/50 text-warning",
        (state === "UNAVAILABLE" || state === "NOT_CONNECTED") && "border-bear/50 text-bear",
        (state === "DEMO" || state === "DISABLED" || state === "NOT_VERIFIED") && "border-border text-muted-foreground",
      )}
    >
      {state.replace("_", " ")}
    </Badge>
  );
}

function CheckIcon({ c }: { c: Check }) {
  if (c.pass) return <CheckCircle2 className="h-4 w-4 shrink-0 text-bull" aria-label="passed" />;
  if (c.kind === "data") return <CircleDashed className="h-4 w-4 shrink-0 text-warning" aria-label="data missing" />;
  return <XCircle className="h-4 w-4 shrink-0 text-bear" aria-label="failed" />;
}

const GROUPS: Check["group"][] = ["data", "structure", "context", "derivatives", "venue", "risk"];

export function EvidenceList({ e }: { e: ConfirmedEvaluation }) {
  return (
    <div className="space-y-4">
      {GROUPS.map((g) => {
        const items = e.checks.filter((c) => c.group === g);
        if (items.length === 0) return null;
        return (
          <div key={g}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</h3>
            <ul className="space-y-1.5">
              {items.map((c) => (
                <li key={c.id} className="flex items-start gap-2 text-sm">
                  <CheckIcon c={c} />
                  <div className="min-w-0">
                    <div>{c.label}</div>
                    <div className="text-xs text-muted-foreground break-words">
                      {c.detail}
                      {c.observedAt ? ` · source time ${formatTime(c.observedAt)}` : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmedLevelsGrid({ e }: { e: ConfirmedEvaluation }) {
  const l = e.levels;
  if (!l || e.status !== "CONFIRMED") {
    return <p className="text-sm text-muted-foreground">No levels — levels are shown only for confirmed signals.</p>;
  }
  const rows: [string, string][] = [
    ["Entry zone", `${formatPrice(l.entryZone[0])} – ${formatPrice(l.entryZone[1])}`],
    ["Invalidation / SL", formatPrice(l.stopLoss)],
    ["TP1", formatPrice(l.takeProfit1)],
    ["TP2", formatPrice(l.takeProfit2)],
    ["Risk : reward (TP2)", `1 : ${l.riskReward}`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right font-medium tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
