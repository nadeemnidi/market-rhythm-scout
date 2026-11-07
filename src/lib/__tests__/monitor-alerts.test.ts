import { describe, expect, it, vi } from "vitest";
import {
  deliverMonitorSignalAlerts,
  monitorAlertBaseline,
  monitorConfirmedAlertKey,
} from "@/lib/monitor/alerts";
import type { FuturesSignalCard } from "@/lib/monitor/types";

function card(overrides: Partial<FuturesSignalCard> = {}): FuturesSignalCard {
  return {
    id: "remote-1",
    status: "CONFIRMED",
    symbol: "BTCUSDT",
    direction: "LONG",
    timeframe: "15m",
    triggerCandleTime: 1_700_000_000_000,
    breakLevel: 40_100,
    score: 80,
    entryZone: [40_090, 40_110],
    entry: 40_100,
    stopLoss: 39_900,
    takeProfits: [40_300, 40_500, 40_700],
    riskReward: 2,
    reasons: [],
    warnings: [],
    orderFlow: null,
    orderFlowAgrees: null,
    createdAt: 1_700_000_100_000,
    candleCloseTime: 1_700_000_899_999,
    source: "binance-usdm-public",
    ...overrides,
  };
}

const granted = { enabled: true, permission: "granted" as const };

describe("legacy Monitor alert safety", () => {
  it.each([undefined, "LONG", "SHORT", "WAIT", "UNCONFIRMED", "NO_TRADE"])(
    "never notifies for legacy or non-confirmed status %s",
    (status) => {
      const notify = vi.fn();
      const result = deliverMonitorSignalAlerts([card({ status })], new Set(), { ...granted, notify });
      expect(result.fresh).toHaveLength(0);
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it.each([
    { triggerCandleTime: null },
    { triggerCandleTime: Number.NaN },
    { breakLevel: null },
    { breakLevel: Number.NaN },
  ])("rejects a CONFIRMED card with missing/invalid trigger fields: %o", (overrides) => {
    const notify = vi.fn();
    const result = deliverMonitorSignalAlerts([card(overrides)], new Set(), { ...granted, notify });
    expect(result.fresh).toHaveLength(0);
    expect(monitorConfirmedAlertKey(card(overrides))).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("notifies once for a valid CONFIRMED setup and dedupes unchanged remote ids", () => {
    const notify = vi.fn();
    const first = deliverMonitorSignalAlerts([card()], new Set(), { ...granted, notify });
    expect(first.fresh).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toMatchObject({
      title: "CONFIRMED LONG BTCUSDT · 15m",
      tag: "15m|BTCUSDT|LONG|1700000000000|40100",
    });

    const second = deliverMonitorSignalAlerts(
      [card({ id: "a-different-remote-id", createdAt: 1_700_000_200_000 })],
      first.seen,
      { ...granted, notify },
    );
    expect(second.fresh).toHaveLength(0);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("does not notify when permission is denied or alerts are disabled", () => {
    const deniedNotify = vi.fn();
    deliverMonitorSignalAlerts([card()], new Set(), {
      enabled: true,
      permission: "denied",
      notify: deniedNotify,
    });
    expect(deniedNotify).not.toHaveBeenCalled();

    const disabledNotify = vi.fn();
    deliverMonitorSignalAlerts([card()], new Set(), {
      enabled: false,
      permission: "granted",
      notify: disabledNotify,
    });
    expect(disabledNotify).not.toHaveBeenCalled();
  });

  it("suppresses existing confirmed history on the first Monitor load", () => {
    const existing = card();
    const seen = monitorAlertBaseline([existing, card({ id: "legacy", status: "LONG" })]);
    const notify = vi.fn();
    const result = deliverMonitorSignalAlerts([existing], seen, { ...granted, notify });
    expect(result.fresh).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
  });
});
