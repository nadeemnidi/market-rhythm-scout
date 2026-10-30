import type { FuturesSignalCard } from "./types";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function fmtPrice(v: number): string {
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : 6;
  return v.toFixed(digits);
}

/** Telegram HTML message (parse_mode=HTML). Kept under Telegram's 4096-char limit. */
export function formatTelegramSignal(c: FuturesSignalCard): string {
  const arrow = c.direction === "LONG" ? "🟢 LONG" : "🔴 SHORT";
  const of = c.orderFlow;
  const ofLine = of
    ? `Order-flow proxy (${Math.round(of.windowMs / 60000)}m aggTrade): ${of.bias} · delta ${(of.deltaRatio ?? 0 * 100).toFixed ? ((of.deltaRatio ?? 0) * 100).toFixed(1) : "0"}%`
    : "Order-flow proxy: unavailable";
  const lines = [
    `<b>${arrow} ${escapeHtml(c.symbol)}</b> · ${escapeHtml(c.timeframe)} · Binance USD-M perp`,
    `Rule score: <b>${c.score}/100</b> (not a probability)`,
    ``,
    `Entry zone: <code>${fmtPrice(c.entryZone[0])} – ${fmtPrice(c.entryZone[1])}</code>`,
    `Invalidation / SL: <code>${fmtPrice(c.stopLoss)}</code>`,
    `TP1: <code>${fmtPrice(c.takeProfits[0])}</code>  TP2: <code>${fmtPrice(c.takeProfits[1])}</code>  TP3: <code>${fmtPrice(c.takeProfits[2])}</code>`,
    `R:R to TP2: ${c.riskReward.toFixed(2)}`,
    escapeHtml(ofLine),
  ];
  if (c.warnings.length) lines.push(`⚠️ ${escapeHtml(c.warnings.slice(0, 5).join(", "))}`);
  lines.push(``, `<i>Analysis only, not financial advice. No orders are placed.</i>`);
  const text = lines.join("\n");
  return text.length > 4000 ? text.slice(0, 3997) + "..." : text;
}
