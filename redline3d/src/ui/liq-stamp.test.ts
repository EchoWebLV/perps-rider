import { describe, expect, it } from "vitest";
import { LIQ_EXITS, pickLiqExit, type LiqExit } from "./liq-stamp";

describe("LIQUIDATED stamp exits", () => {
  it("has six different exits", () => {
    expect(LIQ_EXITS).toHaveLength(6);
    expect(new Set(LIQ_EXITS).size).toBe(6);
  });

  it("never picks the same exit twice in a row", () => {
    let last: LiqExit | null = null;
    for (let i = 0; i < 500; i++) {
      const next = pickLiqExit(last);
      expect(next).not.toBe(last);
      last = next;
    }
  });

  it("can reach every exit, from any last one, at both ends of the random range", () => {
    for (const last of [null, ...LIQ_EXITS]) {
      const seen = new Set<LiqExit>();
      for (let i = 0; i < 20; i++) seen.add(pickLiqExit(last, () => i / 20));
      seen.add(pickLiqExit(last, () => 0.999999));
      expect(seen.size).toBe(last ? 5 : 6);
      if (last) expect(seen.has(last)).toBe(false);
    }
  });
});
