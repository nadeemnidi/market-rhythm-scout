/**
 * Trusted exchange clock. Candle-close and freshness decisions for confirmation
 * use Binance server time (GET /fapi/v1/time, weight 1), never the raw browser
 * clock. If sync is missing, stale, slow, or the browser clock is skewed beyond
 * MAX_SKEW_MS, the status is not ok and confirmation fails closed (UNCONFIRMED).
 *
 * serverNow = localNow + offset, offset = serverTime - (t0 + t1) / 2.
 * A safety margin of SAFETY_MS + rtt/2 is subtracted before deciding a candle
 * has closed, so a still-forming candle cannot slip through on sync error.
 */
import { binanceScheduler, type RequestScheduler } from "./scheduler";
import { FAPI_BASE } from "./binance-futures";

export const CLOCK_LIMITS = {
  /** Re-sync if the last sync is older than this. */
  resyncMs: 60_000,
  /** Sync older than this is unusable. */
  maxSyncAgeMs: 5 * 60_000,
  /** Round trip above this makes the offset too uncertain. */
  maxRttMs: 2_000,
  /** Browser clock may differ from the exchange by at most this. */
  maxSkewMs: 5_000,
  /** Extra margin before a candle counts as closed. */
  safetyMs: 1_000,
} as const;

export interface ClockSample {
  offsetMs: number;
  rttMs: number;
  /** Local time of the sync. */
  syncedAtLocal: number;
}

export interface ClockStatus {
  ok: boolean;
  /** Server-time estimate minus safety margin; only meaningful when ok. */
  now: number | null;
  detail: string;
  offsetMs: number | null;
  syncedAt: number | null;
}

export function clockStatus(sample: ClockSample | null, localNow: number, err: string | null = null): ClockStatus {
  if (!sample) return { ok: false, now: null, detail: err ?? "exchange time not synced", offsetMs: null, syncedAt: null };
  const base = { offsetMs: sample.offsetMs, syncedAt: sample.syncedAtLocal };
  const age = localNow - sample.syncedAtLocal;
  if (age < 0 || age > CLOCK_LIMITS.maxSyncAgeMs)
    return { ok: false, now: null, detail: `time sync stale (${Math.round(age / 1000)}s old)`, ...base };
  if (!(sample.rttMs >= 0) || sample.rttMs > CLOCK_LIMITS.maxRttMs)
    return { ok: false, now: null, detail: `time sync round trip ${Math.round(sample.rttMs)}ms too slow`, ...base };
  if (!Number.isFinite(sample.offsetMs) || Math.abs(sample.offsetMs) > CLOCK_LIMITS.maxSkewMs)
    return { ok: false, now: null, detail: `browser clock skewed ${Math.round(sample.offsetMs)}ms from exchange`, ...base };
  const now = localNow + sample.offsetMs - CLOCK_LIMITS.safetyMs - sample.rttMs / 2;
  return { ok: true, now, detail: `synced, offset ${Math.round(sample.offsetMs)}ms, rtt ${Math.round(sample.rttMs)}ms`, ...base };
}

export function computeSample(t0: number, serverTime: number, t1: number): ClockSample {
  return { offsetMs: serverTime - (t0 + t1) / 2, rttMs: t1 - t0, syncedAtLocal: t1 };
}

let sample: ClockSample | null = null;
let lastError: string | null = null;

export async function syncExchangeClock(
  scheduler: RequestScheduler = binanceScheduler,
  local: () => number = Date.now,
): Promise<ClockStatus> {
  if (sample && local() - sample.syncedAtLocal < CLOCK_LIMITS.resyncMs) return clockStatus(sample, local());
  try {
    const t0 = local();
    const res = await scheduler.fetch(`${FAPI_BASE}/fapi/v1/time`, 1);
    const t1 = local();
    if (!res.ok) throw new Error(`Binance time failed (${res.status})`);
    const j = (await res.json()) as { serverTime?: unknown };
    const st = Number(j.serverTime);
    if (!Number.isFinite(st) || st <= 0) throw new Error("Binance time response invalid");
    sample = computeSample(t0, st, t1);
    lastError = null;
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    sample = null; // never keep confirming on an old offset after a failed sync
  }
  return clockStatus(sample, local(), lastError);
}

/** For tests only. */
export function __resetClock() {
  sample = null;
  lastError = null;
}
