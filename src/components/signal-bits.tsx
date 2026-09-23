import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { formatPrice, formatTime } from "@/lib/format";
import type { Candle, SignalDirection } from "@/lib/types";
import { cn } from "@/lib/utils";

export function DirectionBadge({ direction }: { direction: SignalDirection }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-semibold",
        direction === "LONG" && "border-bull/50 bg-bull/15 text-bull",
        direction === "SHORT" && "border-bear/50 bg-bear/15 text-bear",
        direction === "WAIT" && "border-border bg-muted text-muted-foreground",
      )}
    >
      {direction}
    </Badge>
  );
}

export function ScoreMeter({ score, compact }: { score: number; compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2", compact && "min-w-28")}>
      <Progress
        value={score}
        className="h-1.5 flex-1"
        aria-label={`Signal score ${score} out of 100`}
      />
      <span className="w-10 text-right text-xs font-semibold tabular-nums">{score.toFixed(0)}</span>
    </div>
  );
}

export function PriceChart({ candles, height = 180 }: { candles: Candle[]; height?: number }) {
  const data = candles.slice(-120).map((c) => ({ time: c.time, close: c.close }));
  const up = (data[data.length - 1]?.close ?? 0) >= (data[0]?.close ?? 0);
  const color = up ? "var(--bull)" : "var(--bear)";

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`g-${up ? "up" : "dn"}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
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
            formatter={(v) => [formatPrice(Number(v)), "Close"]}
          />
          <Area
            type="monotone"
            dataKey="close"
            stroke={color}
            strokeWidth={1.8}
            fill={`url(#g-${up ? "up" : "dn"})`}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
