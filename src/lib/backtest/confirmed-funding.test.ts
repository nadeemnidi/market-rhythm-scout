import { describe, expect, it } from "vitest";
import { calculateFundingCashflows } from "./confirmed-replay";

describe("calculateFundingCashflows", () => {
  const common = {
    quantity: 2,
    entryTime: 1_000,
    exitCandleTime: 5_000,
  };

  it("charges a long when funding is positive", () => {
    expect(calculateFundingCashflows({
      ...common,
      direction: "LONG",
      fundingEvents: [{ time: 2_000, rate: 0.001, markPrice: 100 }],
    })).toBeCloseTo(-0.2);
  });

  it("credits a long when funding is negative", () => {
    expect(calculateFundingCashflows({
      ...common,
      direction: "LONG",
      fundingEvents: [{ time: 2_000, rate: -0.001, markPrice: 100 }],
    })).toBeCloseTo(0.2);
  });

  it("credits a short when funding is positive", () => {
    expect(calculateFundingCashflows({
      ...common,
      direction: "SHORT",
      fundingEvents: [{ time: 2_000, rate: 0.001, markPrice: 100 }],
    })).toBeCloseTo(0.2);
  });

  it("ignores settlements outside the certain holding window and invalid mark prices", () => {
    expect(calculateFundingCashflows({
      ...common,
      direction: "LONG",
      fundingEvents: [
        { time: 1_000, rate: 0.001, markPrice: 100 },
        { time: 5_000, rate: 0.001, markPrice: 100 },
        { time: 3_000, rate: 0.001, markPrice: 0 },
        { time: 4_000, rate: 0.001, markPrice: 100 },
      ],
    })).toBeCloseTo(-0.2);
  });
});
