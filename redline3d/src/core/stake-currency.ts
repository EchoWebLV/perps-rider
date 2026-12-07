import { CLUSTER, type Cluster } from "./cluster";

export type StakeCurrencyKey = "SOL" | "USDC";
export type StakeFundingMode = "native-wrap" | "spl-transfer";

export interface StakeCurrency {
  key: StakeCurrencyKey;
  symbol: string;
  mint: string;
  decimals: number;
  displayUnitDecimals: number;
  fundingMode: StakeFundingMode;
  initialBuyInBase: number;
  /** the bet stepper: units per tap, the smallest bet, the largest bet, and the largest bet
   *  with the Six Wheeler's Heavy Load (all in display units) */
  stepUnits: number;
  minUnits: number;
  maxUnits: number;
  heavyMaxUnits: number;
  /** amounts print as "$1.00" when set, otherwise "0.01 SOL" */
  prefix?: string;
}

export const SOL_CURRENCY: StakeCurrency = Object.freeze({
  key: "SOL",
  symbol: "SOL",
  mint: "So11111111111111111111111111111111111111112",
  decimals: 9,
  displayUnitDecimals: 2,
  fundingMode: "native-wrap",
  initialBuyInBase: 100_000_000,
  stepUnits: 1,
  minUnits: 1,
  maxUnits: 10,
  heavyMaxUnits: 25,
});

/** Circle's USDC mint per cluster (devnet: Circle's faucet mint) */
export const USDC_MINT: Record<Cluster, string> = {
  mainnet: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  devnet: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
};

/** USDC bets: 1 unit = 1 cent, $1 to $5 in $1 steps for every car. The mainnet program still
 *  allows $1–$10 (settle::USDC_MAX_STAKE); the $5 cap is the game's. The first GO moves at least
 *  one bet into play. */
export const usdcCurrency = (cluster: Cluster): StakeCurrency => Object.freeze({
  key: "USDC",
  symbol: "USDC",
  mint: USDC_MINT[cluster],
  decimals: 6,
  displayUnitDecimals: 2,
  fundingMode: "spl-transfer",
  initialBuyInBase: 1_000_000,
  stepUnits: 100,
  minUnits: 100,
  maxUnits: 500,
  heavyMaxUnits: 500,
  prefix: "$",
});

/** VITE_STAKE_CURRENCY picks the stake (SOL | USDC); unset, mainnet plays USDC and devnet SOL. */
export function stakeCurrencyFor(cluster: Cluster, raw?: string): StakeCurrency {
  const key = (raw ?? "").trim().toUpperCase();
  if (key === "USDC") return usdcCurrency(cluster);
  if (key === "SOL") return SOL_CURRENCY;
  return cluster === "mainnet" ? usdcCurrency(cluster) : SOL_CURRENCY;
}

export const ACTIVE_STAKE_CURRENCY: StakeCurrency = stakeCurrencyFor(
  CLUSTER,
  import.meta.env?.VITE_STAKE_CURRENCY as string | undefined,
);

export const basePerDisplayUnit = (currency = ACTIVE_STAKE_CURRENCY): number =>
  10 ** (currency.decimals - currency.displayUnitDecimals);

export const unitsToBase = (units: number, currency = ACTIVE_STAKE_CURRENCY): number =>
  Math.round(units * basePerDisplayUnit(currency));

export const baseToUnits = (base: bigint, currency = ACTIVE_STAKE_CURRENCY): number =>
  Number(base) / basePerDisplayUnit(currency);

export function formatStakeUnits(
  units: number,
  fractionDigits = 3,
  currency = ACTIVE_STAKE_CURRENCY,
): string {
  const n = (units / 10 ** currency.displayUnitDecimals).toFixed(currency.prefix ? 2 : fractionDigits);
  return currency.prefix ? `${currency.prefix}${n}` : `${n} ${currency.symbol}`;
}

/** Snap a bet ceiling (units) DOWN to the stepper's grid, never below the smallest bet. */
export const snapToStep = (units: number, currency = ACTIVE_STAKE_CURRENCY): number =>
  Math.max(currency.minUnits, Math.floor(units / currency.stepUnits) * currency.stepUnits);
