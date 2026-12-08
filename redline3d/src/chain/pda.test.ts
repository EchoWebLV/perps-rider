import { describe, expect, it } from "vitest";
import { address, getProgramDerivedAddress, type Address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { PublicKey } from "@solana/web3.js";
import { associatedTokenAddress, findPdaWithBump } from "./pda";

// deterministic pseudo-random bytes (xorshift32) so a failure reproduces
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return (n: number) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
    return out;
  };
}

describe("findPdaWithBump", () => {
  it("matches Kit's getProgramDerivedAddress on 400 random seed sets", async () => {
    const bytes = rng(0xc0ffee);
    for (let i = 0; i < 400; i++) {
      const program = new PublicKey(bytes(32));
      const seeds = Array.from({ length: 1 + (i % 4) }, (_, j) => bytes((i * 7 + j * 5) % 33));
      const [kitPda, kitBump] = await getProgramDerivedAddress({ programAddress: program.toBase58(), seeds });
      const [pda, bump] = findPdaWithBump(seeds, program);
      expect([pda.toBase58(), bump]).toEqual([kitPda, kitBump]);
    }
  });

  it("finds low bumps the same way (seeds whose first candidates land on the curve)", async () => {
    // the raider program's real seeds, across many owners: any bump below 255 is exercised here
    const program = new PublicKey("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU");
    const bytes = rng(7);
    let below255 = 0;
    for (let i = 0; i < 200; i++) {
      const owner = bytes(32);
      const seeds = [new TextEncoder().encode("round"), owner];
      const [kitPda, kitBump] = await getProgramDerivedAddress({ programAddress: program.toBase58(), seeds });
      const [pda, bump] = findPdaWithBump(seeds, program);
      if (bump < 255) below255++;
      expect([pda.toBase58(), bump]).toEqual([kitPda, kitBump]);
    }
    expect(below255).toBeGreaterThan(50);
  });

  it("derives associated token accounts like @solana-program/token", async () => {
    const bytes = rng(99);
    const mint = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    for (let i = 0; i < 50; i++) {
      const owner = new PublicKey(bytes(32));
      const [kitAta] = await findAssociatedTokenPda({ owner: owner.toBase58(), mint: mint.toBase58(), tokenProgram: TOKEN_PROGRAM_ADDRESS });
      expect(associatedTokenAddress(mint, owner).toBase58()).toBe(kitAta);
    }
  });

  it("takes string seeds as UTF-8 and an Address program", async () => {
    const program: Address = address("FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv");
    const [kitPda] = await getProgramDerivedAddress({ programAddress: program, seeds: ["feeds"] });
    expect(findPdaWithBump(["feeds"], program)[0].toBase58()).toBe(kitPda);
  });

  it("rejects a seed over 32 bytes", () => {
    expect(() => findPdaWithBump([new Uint8Array(33)], PublicKey.default)).toThrow(/max 32/);
  });
});
