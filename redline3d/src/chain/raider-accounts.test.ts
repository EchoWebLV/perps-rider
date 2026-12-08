import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/anchor-accounts.json";
import {
  decodeFeedRegistryData,
  decodeHouseBalanceData,
  decodePlayerBalanceData,
  decodeRollSlotData,
  decodeRoundData,
  ROUND_SIZE,
} from "./raider-accounts";
import raiderIdl from "./idl/raider.json";

// Anchor 1.2.2's decode of each sample (scratch script, web3.js 1.99.0): BN and PublicKey as
// strings, byte arrays as number arrays. The Kit decoders must give the same values.
const decoders: Record<string, (data: Uint8Array) => object | null> = {
  houseBalance: decodeHouseBalanceData,
  playerBalance: decodePlayerBalanceData,
  round: decodeRoundData,
  feedRegistry: decodeFeedRegistryData,
  rollSlot: decodeRollSlotData,
};

const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)!.map((b) => parseInt(b, 16)));

function flat(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Uint8Array) return Array.from(v);
  if (Array.isArray(v)) return v.map(flat);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "discriminator").map(([k, x]) => [k, flat(x)]));
  }
  return v;
}

describe("generated account decoders vs Anchor", () => {
  it.each(fixture.map((s, i) => [`${i} ${s.account}`, s] as const))("%s", (_, sample) => {
    const decoded = decoders[sample.account](fromHex(sample.hex));
    expect(flat(decoded)).toEqual(sample.decoded);
  });

  it("returns null for another account type's bytes, empty data and a short buffer", () => {
    const house = fromHex(fixture.find((s) => s.account === "houseBalance")!.hex);
    const round = fromHex(fixture.find((s) => s.account === "round")!.hex);
    expect(decodeRoundData(house)).toBeNull();
    expect(decodePlayerBalanceData(house)).toBeNull();
    expect(decodeHouseBalanceData(new Uint8Array(0))).toBeNull();
    expect(decodeRoundData(round.subarray(0, round.length - 1))).toBeNull();
  });

  it("ROUND_SIZE is the Round account's on-chain size", () => {
    const round = fromHex(fixture.find((s) => s.account === "round")!.hex);
    expect(ROUND_SIZE).toBe(round.length);
    expect(raiderIdl.accounts.map((a) => a.name)).toContain("Round");
  });
});
