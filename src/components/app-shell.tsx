import { Link } from "@tanstack/react-router";
import { Activity, Bell, BarChart3, FlaskConical, History, Radar, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Dashboard", icon: Activity },
  { to: "/scanner", label: "Scanner", icon: Radar },
  { to: "/monitor", label: "Monitor", icon: Bell },
  { to: "/backtest", label: "Backtest", icon: FlaskConical },
  { to: "/history", label: "History", icon: History },
  { to: "/settings", label: "Settings", icon: Settings2 },
] as const;

export function DemoBadge({ isDemo }: { isDemo: boolean }) {
  return isDemo ? (
    <Badge variant="outline" className="border-warning/50 bg-warning/10 text-warning">
      DEMO DATA
    </Badge>
  ) : (
    <Badge variant="outline" className="border-bull/50 bg-bull/10 text-bull">
      LIVE MARKET DATA
    </Badge>
  );
}

export function AppShell({
  children,
  title,
  subtitle,
  right,
}: {
  children: ReactNode;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/70 bg-card/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <Link to="/" className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-md bg-primary/15 text-primary">
                <BarChart3 className="size-4" />
              </span>
              <span className="text-sm font-semibold tracking-tight">
                CryptoBise <span className="text-primary">AI</span>
              </span>
            </Link>
            <div className="flex items-center gap-2">{right}</div>
          </div>
          <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1">
            {NAV.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                activeOptions={{ exact: to === "/" }}
                className="shrink-0 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-[current=page]:bg-primary/15 aria-[current=page]:text-primary"
              >
                <span className="flex items-center gap-1.5">
                  <Icon className="size-3.5" />
                  {label}
                </span>
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
          {subtitle ? (
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {children}
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-10 pt-4 text-xs text-muted-foreground sm:px-6">
        Market analysis tool. Indicator values and signal scores are calculations, not
        predictions or advice. Backtests are simulated historical calculations.
      </footer>
    </div>
  );
}

export function TrendPill({ state, label }: { state: string; label?: string }) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
        state === "bullish" && "bg-bull/15 text-bull",
        state === "bearish" && "bg-bear/15 text-bear",
        state === "neutral" && "bg-muted text-muted-foreground",
      )}
    >
      {label ?? state}
    </span>
  );
}
