import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { deliverMonitorSignalAlerts, monitorAlertBaseline } from "./alerts";
import type { FuturesSignalCard, MonitorHealth } from "./types";

function base(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Monitor responded ${res.status}`);
  return (await res.json()) as T;
}

export function useMonitorHealth(monitorUrl: string) {
  return useQuery({
    queryKey: ["monitor-health", monitorUrl],
    queryFn: () => getJson<MonitorHealth>(`${base(monitorUrl)}/health`),
    enabled: Boolean(monitorUrl.trim()),
    refetchInterval: 15_000,
    retry: 1,
  });
}

export function useMonitorSignals(monitorUrl: string) {
  return useQuery({
    queryKey: ["monitor-signals", monitorUrl],
    queryFn: () => getJson<{ signals: FuturesSignalCard[] }>(`${base(monitorUrl)}/signals`),
    enabled: Boolean(monitorUrl.trim()),
    refetchInterval: 15_000,
    retry: 1,
  });
}

/**
 * Fires a browser notification for each signal not seen before in this tab.
 * Only works while a tab is open — the worker's Telegram alerts are the 24/7 path.
 */
export function useSignalNotifications(signals: FuturesSignalCard[] | undefined, enabled: boolean) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!signals) return;
    if (seen.current === null) {
      // First load: mark existing signals as seen so we don't spam history.
      seen.current = new Set(signals.map((s) => s.id));
      return;
    }
    for (const s of signals) {
      if (seen.current.has(s.id)) continue;
      seen.current.add(s.id);
      if (enabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(`${s.direction} ${s.symbol} · ${s.timeframe}`, {
          body: `Score ${s.score}/100 · SL ${s.stopLoss.toPrecision(6)} · TP1 ${s.takeProfits[0].toPrecision(6)}`,
          tag: s.id,
        });
      }
    }
  }, [signals, enabled]);
}
