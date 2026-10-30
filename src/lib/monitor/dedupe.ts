/**
 * Signal de-duplication / cooldown.
 * A signal for the same symbol + direction + timeframe is suppressed while the
 * cooldown is active. A direction flip (LONG → SHORT) is allowed immediately
 * because it is materially new information.
 */
export interface DedupeKeyInput {
  symbol: string;
  direction: "LONG" | "SHORT";
  timeframe: string;
}

export class SignalDeduper {
  private last = new Map<string, number>();

  constructor(readonly cooldownMs = 30 * 60_000) {}

  static key(s: DedupeKeyInput): string {
    return `${s.symbol}|${s.timeframe}|${s.direction}`;
  }

  /** Returns true and records the emission if allowed; false if suppressed. */
  shouldEmit(s: DedupeKeyInput, now = Date.now()): boolean {
    const k = SignalDeduper.key(s);
    const prev = this.last.get(k);
    if (prev !== undefined && now - prev < this.cooldownMs) return false;
    this.last.set(k, now);
    // Clear the opposite side so a later flip back is also treated as new.
    const opposite = SignalDeduper.key({ ...s, direction: s.direction === "LONG" ? "SHORT" : "LONG" });
    this.last.delete(opposite);
    return true;
  }

  remainingMs(s: DedupeKeyInput, now = Date.now()): number {
    const prev = this.last.get(SignalDeduper.key(s));
    return prev === undefined ? 0 : Math.max(0, this.cooldownMs - (now - prev));
  }
}
