export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 3 : 6;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function formatTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function changePct(first: number, last: number): number {
  if (!first) return 0;
  return ((last - first) / first) * 100;
}

export function humanReason(reason: string): string {
  const [key, value] = reason.split(":");
  const map: Record<string, string> = {
    data_unavailable: "Market data unavailable for this symbol",
    no_entry_trigger: "No entry trigger fired on the trigger timeframe",
    aligned_long_setup: "Bullish conditions aligned with a trigger",
    aligned_short_setup: "Bearish conditions aligned with a trigger",
  };
  if (key && map[key]) return map[key];
  if (key === "score_below_minimum") return `Signal score below the configured minimum (${value ?? ""})`;
  if (key === "risk_reward_below_minimum") return `Reward:risk below the configured minimum (${value ?? ""})`;
  if (key === "blocked_by_data_quality") return `Blocked by data-quality check: ${value ?? ""}`;
  if (key === "rule_passed") return `Rule passed: ${value ?? ""}`;
  if (key === "rule_failed") return `Rule failed: ${value ?? ""}`;
  if (key === "rule_partial") return `Rule partially met: ${value ?? ""}`;
  return reason;
}

export function humanWarning(warning: string): string {
  if (warning.startsWith("insufficient_candles")) return "Not enough candle history for reliable calculations";
  if (warning.startsWith("volatility_too_low")) return "Volatility too low (ATR below threshold) — setups are unreliable";
  if (warning.startsWith("volatility_too_high")) return "Volatility too high (ATR above threshold) — risk of erratic moves";
  if (warning.startsWith("indicators_incomplete")) return "Some indicators could not be calculated from the available data";
  return warning;
}
