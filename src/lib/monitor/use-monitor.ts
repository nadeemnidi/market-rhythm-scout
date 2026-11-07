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
 * Fires only for newly arriving, explicitly CONFIRMED external signals with a
 * complete trigger identity. Existing history is baselined on the first load.
 * Delivery still requires permission and a supported open browser context.
 */
export function useSignalNotifications(signals: FuturesSignalCard[] | undefined, enabled: boolean) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!signals) return;
    if (seen.current === null) {
      seen.current = monitorAlertBaseline(signals);
      return;
    }
    const result = deliverMonitorSignalAlerts(signals, seen.current, {
      enabled,
      permission: typeof Notification === "undefined" ? "unsupported" : Notification.permission,
      notify: (notification) => {
        new Notification(notification.title, { body: notification.body, tag: notification.tag });
      },
    });
    seen.current = result.seen;
  }, [signals, enabled]);
}
