/**
 * Request-weight-aware scheduler for public exchange REST APIs.
 * - Caps concurrency and a per-minute weight budget (kept well under the venue limit).
 * - Reads Binance `X-MBX-USED-WEIGHT-1M` when the header is exposed.
 * - On 429/418 pauses the whole venue (Retry-After or exponential backoff) and
 *   throws, so callers fail closed instead of retrying in a storm.
 */
import { backoffDelay } from "@/lib/monitor/backoff";

export class RateLimitedError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
  ) {
    super(`rate limited (${status || "paused"}), retry in ${Math.round(retryAfterMs / 1000)}s`);
  }
}

export interface SchedulerOptions {
  name: string;
  budgetPerMinute: number;
  maxConcurrent: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface SchedulerStatus {
  name: string;
  usedWeight: number;
  budgetPerMinute: number;
  active: number;
  queued: number;
  pausedUntil: number | null;
  lastError: string | null;
}

export class RequestScheduler {
  private used = 0;
  private windowStart = 0;
  private active = 0;
  private queue: (() => void)[] = [];
  private pausedUntil = 0;
  private strikes = 0;
  private lastError: string | null = null;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly o: SchedulerOptions) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  status(): SchedulerStatus {
    const now = this.now();
    return {
      name: this.o.name,
      usedWeight: this.used,
      budgetPerMinute: this.o.budgetPerMinute,
      active: this.active,
      queued: this.queue.length,
      pausedUntil: this.pausedUntil > now ? this.pausedUntil : null,
      lastError: this.lastError,
    };
  }

  private roll(now: number) {
    if (now - this.windowStart >= 60_000) {
      this.windowStart = now;
      this.used = 0;
    }
  }

  private async acquire() {
    if (this.active < this.o.maxConcurrent) {
      this.active++;
      return;
    }
    await new Promise<void>((r) => this.queue.push(r));
    this.active++;
  }

  private release() {
    this.active--;
    this.queue.shift()?.();
  }

  async fetch(url: string, weight = 1): Promise<Response> {
    await this.acquire();
    try {
      let now = this.now();
      if (now < this.pausedUntil) throw new RateLimitedError(0, this.pausedUntil - now);
      this.roll(now);
      if (this.used + weight > this.o.budgetPerMinute) {
        await this.sleep(Math.max(0, this.windowStart + 60_000 - now));
        now = this.now();
        this.roll(now);
      }
      this.used += weight;
      const res = await (this.o.fetchImpl ?? fetch)(url);
      const hdr = Number(res.headers.get("x-mbx-used-weight-1m"));
      if (Number.isFinite(hdr) && hdr > 0) this.used = Math.max(this.used, hdr);
      if (res.status === 429 || res.status === 418) {
        const ra = Number(res.headers.get("retry-after"));
        const ms =
          Number.isFinite(ra) && ra > 0
            ? ra * 1000
            : backoffDelay(this.strikes, { baseMs: 5_000, maxMs: 10 * 60_000, jitter: 0 });
        this.strikes++;
        this.pausedUntil = this.now() + ms;
        const err = new RateLimitedError(res.status, ms);
        this.lastError = err.message;
        throw err;
      }
      this.strikes = 0;
      return res;
    } catch (e) {
      if (!(e instanceof RateLimitedError)) this.lastError = (e as Error).message;
      throw e;
    } finally {
      this.release();
    }
  }
}

/** Shared per-venue schedulers (browser session scope). Budgets are conservative. */
export const binanceScheduler = new RequestScheduler({ name: "Binance USD-M", budgetPerMinute: 1200, maxConcurrent: 4 });
export const okxScheduler = new RequestScheduler({ name: "OKX", budgetPerMinute: 300, maxConcurrent: 2 });
export const bybitScheduler = new RequestScheduler({ name: "Bybit", budgetPerMinute: 300, maxConcurrent: 2 });
