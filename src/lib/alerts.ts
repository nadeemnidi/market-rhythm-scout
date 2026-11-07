/**
 * Browser alerts for CONFIRMED signals only. A signal is identified by
 * symbol + direction + trigger candle + break level, so re-evaluating the same
 * setup on later scans never re-notifies.
 */
import { useEffect } from "react";
import type { ConfirmedEvaluation } from "@/lib/strategy/confirm";

export const ALERT_TTL_MS = 24 * 60 * 60_000;
const KEY = "cryptobise.confirmed-alerts.v1";

export interface ConfirmedAlertIdentity {
  symbol: string;
  status?: string | null | undefined;
  direction?: string | null | undefined;
  triggerCandleTime?: number | null | undefined;
  breakLevel?: number | null | undefined;
}

/** Shared fail-closed identity gate for local and external-monitor alerts. */
export function confirmedIdentityKey(e: ConfirmedAlertIdentity): string | null {
  if (
    e.status !== "CONFIRMED" ||
    (e.direction !== "LONG" && e.direction !== "SHORT") ||
    typeof e.triggerCandleTime !== "number" ||
    !Number.isFinite(e.triggerCandleTime) ||
    typeof e.breakLevel !== "number" ||
    !Number.isFinite(e.breakLevel) ||
    !e.symbol
  ) {
    return null;
  }
  return `${e.symbol}|${e.direction}|${e.triggerCandleTime}|${e.breakLevel}`;
}

export function confirmedAlertKey(e: ConfirmedEvaluation): string | null {
  return confirmedIdentityKey(e);
}

export function selectNewConfirmed(
  evals: ConfirmedEvaluation[],
  seen: Record<string, number>,
  now = Date.now(),
): { fresh: ConfirmedEvaluation[]; seen: Record<string, number> } {
  const next: Record<string, number> = {};
  for (const [k, t] of Object.entries(seen)) if (now - t < ALERT_TTL_MS) next[k] = t;
  const fresh: ConfirmedEvaluation[] = [];
  for (const e of evals) {
    const k = confirmedAlertKey(e);
    if (!k || next[k] !== undefined) continue;
    next[k] = now;
    fresh.push(e);
  }
  return { fresh, seen: next };
}

function load(): Record<string, number> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

export function useConfirmedAlerts(evals: ConfirmedEvaluation[], enabled: boolean) {
  useEffect(() => {
    if (typeof window === "undefined" || evals.length === 0) return;
    const { fresh, seen } = selectNewConfirmed(evals, load());
    window.localStorage.setItem(KEY, JSON.stringify(seen));
    if (!enabled || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const e of fresh) {
      const l = e.levels;
      new Notification(`CONFIRMED ${e.direction} ${e.symbol} · 15m`, {
        body: l ? `Entry ${l.entry} · SL ${l.stopLoss.toPrecision(6)} · TP1 ${l.takeProfit1.toPrecision(6)} · TP2 ${l.takeProfit2.toPrecision(6)}` : "",
        tag: confirmedAlertKey(e) ?? e.symbol,
      });
    }
  }, [evals, enabled]);
}
