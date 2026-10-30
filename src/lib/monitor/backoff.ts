/** Exponential reconnect backoff with jitter + heartbeat staleness check. */
export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  /** 0..1 fraction of the delay randomised. */
  jitter?: number;
  random?: () => number;
}

export function backoffDelay(attempt: number, opts: BackoffOptions = {}): number {
  const { baseMs = 1000, maxMs = 60_000, jitter = 0.2, random = Math.random } = opts;
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  const spread = raw * jitter;
  return Math.max(0, Math.round(raw - spread + random() * spread * 2));
}

export class ReconnectPolicy {
  attempt = 0;
  totalReconnects = 0;
  constructor(private opts: BackoffOptions = {}) {}

  /** Delay before the next connection attempt; increments the attempt counter. */
  next(): number {
    const d = backoffDelay(this.attempt, this.opts);
    this.attempt++;
    this.totalReconnects++;
    return d;
  }

  /** Call when a connection has been open and healthy. */
  reset(): void {
    this.attempt = 0;
  }
}

/** True when no message has arrived within `timeoutMs` — the socket is considered dead. */
export function isStale(lastMessageAt: number | null, now: number, timeoutMs: number): boolean {
  if (lastMessageAt === null) return false;
  return now - lastMessageAt > timeoutMs;
}
