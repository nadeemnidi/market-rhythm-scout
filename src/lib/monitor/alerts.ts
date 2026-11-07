import { confirmedIdentityKey } from "@/lib/alerts";
import type { FuturesSignalCard } from "./types";

export interface MonitorNotification {
  title: string;
  body: string;
  tag: string;
}

/**
 * External monitor cards are untrusted input for alerting purposes. Legacy
 * directional cards and cards without an explicit CONFIRMED status never get
 * an alert identity, even when they contain prices or a candle close time.
 */
export function monitorConfirmedAlertKey(signal: FuturesSignalCard): string | null {
  const identity = confirmedIdentityKey(signal);
  return identity ? `${signal.timeframe}|${identity}` : null;
}

export function monitorAlertBaseline(signals: FuturesSignalCard[]): Set<string> {
  return new Set(signals.map(monitorConfirmedAlertKey).filter((key): key is string => key !== null));
}

export function selectNewMonitorConfirmed(
  signals: FuturesSignalCard[],
  seen: ReadonlySet<string>,
): { fresh: FuturesSignalCard[]; seen: Set<string> } {
  const next = new Set(seen);
  const fresh: FuturesSignalCard[] = [];
  for (const signal of signals) {
    const key = monitorConfirmedAlertKey(signal);
    if (!key || next.has(key)) continue;
    next.add(key);
    fresh.push(signal);
  }
  return { fresh, seen: next };
}

function price(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toPrecision(6) : "unavailable";
}

export function monitorNotification(signal: FuturesSignalCard): MonitorNotification | null {
  const key = monitorConfirmedAlertKey(signal);
  if (!key) return null;
  return {
    title: `CONFIRMED ${signal.direction} ${signal.symbol} · ${signal.timeframe}`,
    body: `Break ${price(signal.breakLevel ?? undefined)} · SL ${price(signal.stopLoss)} · TP1 ${price(signal.takeProfits?.[0])}`,
    tag: key,
  };
}

/**
 * Pure delivery boundary used by the legacy Monitor hook. Passing a denied
 * permission or disabled setting suppresses delivery without weakening the
 * CONFIRMED-only selection or its dedupe set.
 */
export function deliverMonitorSignalAlerts(
  signals: FuturesSignalCard[],
  seen: ReadonlySet<string>,
  options: {
    enabled: boolean;
    permission: NotificationPermission | "unsupported";
    notify: (notification: MonitorNotification) => void;
  },
): { fresh: FuturesSignalCard[]; seen: Set<string> } {
  const selected = selectNewMonitorConfirmed(signals, seen);
  if (options.enabled && options.permission === "granted") {
    for (const signal of selected.fresh) {
      const notification = monitorNotification(signal);
      if (notification) options.notify(notification);
    }
  }
  return selected;
}
