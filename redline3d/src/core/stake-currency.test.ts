import { describe, expect, it } from "vitest";
import {
  ACTIVE_STAKE_CURRENCY,
  SOL_CURRENCY,
  baseToUnits,
  formatStakeUnits,
  snapToStep,
  stakeCurrencyFor,
  unitsToBase,
  usdcCurrency,
} from "./stake-currency";
import { clusterFrom } from "./cluster";

describe("active stake currency", () => {
  it("defines SOL without coupling consumers to nine decimals", () => {
    expect(ACTIVE_STAKE_CURRENCY).toMatchObject({
      key: "SOL",
      symbol: "SOL",
      mint: "So11111111111111111111111111111111111111112",
      decimals: 9,
      displayUnitDecimals: 2,
      fundingMode: "native-wrap",
    });
  });

  it("converts centi-SOL display units and base units exactly", () => {
    expect(unitsToBase(1)).toBe(10_000_000);
    expect(baseToUnits(25_000_000n)).toBe(2.5);
    expect(formatStakeUnits(2.5, 3)).toBe("0.025 SOL");
  });
});

describe("cluster + currency selection", () => {
  it("is devnet unless the build says mainnet", () => {
    expect(clusterFrom(undefined)).toBe("devnet");
    expect(clusterFrom("")).toBe("devnet");
    expect(clusterFrom("devnet")).toBe("devnet");
    expect(clusterFrom("mainnet")).toBe("mainnet");
    expect(clusterFrom("mainnet-beta")).toBe("mainnet");
    expect(clusterFrom(" Mainnet ")).toBe("mainnet");
  });

  it("plays USDC on mainnet and SOL on devnet by default; the env can override", () => {
    expect(stakeCurrencyFor("mainnet").key).toBe("USDC");
    expect(stakeCurrencyFor("mainnet").mint).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(stakeCurrencyFor("devnet").key).toBe("SOL");
    expect(stakeCurrencyFor("devnet", "usdc").mint).toBe("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    expect(stakeCurrencyFor("mainnet", "SOL")).toBe(SOL_CURRENCY);
  });
});

describe("USDC bets", () => {
  const usdc = usdcCurrency("mainnet");
  it("are $1 to $5 in $1 steps, for every car", () => {
    expect([usdc.minUnits, usdc.stepUnits, usdc.maxUnits, usdc.heavyMaxUnits]).toEqual([100, 100, 500, 500]);
    expect(unitsToBase(usdc.minUnits, usdc)).toBe(1_000_000);
    expect(unitsToBase(usdc.maxUnits, usdc)).toBe(5_000_000);
  });

  it("print as dollars", () => {
    expect(formatStakeUnits(100, 3, usdc)).toBe("$1.00");
    expect(formatStakeUnits(2376, 3, usdc)).toBe("$23.76");
    expect(baseToUnits(237_500_000n, usdc)).toBe(23_750);
  });

  it("snap a table limit down to whole dollars, never under $1", () => {
    expect(snapToStep(537, usdc)).toBe(500);
    expect(snapToStep(99, usdc)).toBe(100);
    expect(snapToStep(7, SOL_CURRENCY)).toBe(7);
  });
});
