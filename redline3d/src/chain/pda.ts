// Synchronous program-derived addresses. web3.js 3 and Kit only derive PDAs asynchronously
// (SubtleCrypto sha256); the game derives them inside frame code and constructors, so this
// mirrors Kit's getProgramDerivedAddress step for step with a sync sha256: bumps 255 down to 1,
// sha256(seeds ‖ bump ‖ program ‖ "ProgramDerivedAddress"), first result off the curve wins.
// The curve check is Kit's own (isOffCurveAddress). pda.test.ts compares it with Kit.
import { sha256 } from "@noble/hashes/sha2.js";
import { getAddressDecoder, getAddressEncoder, isOffCurveAddress, type Address } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";

const MARKER = new TextEncoder().encode("ProgramDerivedAddress");
const MAX_SEEDS = 16;
const MAX_SEED_LENGTH = 32;
const addressEncoder = getAddressEncoder();
const addressDecoder = getAddressDecoder();

export type Seed = Uint8Array | string | PublicKey;

const seedBytes = (s: Seed): Uint8Array =>
  typeof s === "string" ? new TextEncoder().encode(s) : s instanceof PublicKey ? s.toBytes() : s;

/** [pda, bump] for `seeds` under `program`. String seeds are UTF-8 text (as in Kit). */
export function findPdaWithBump(seeds: Seed[], program: PublicKey | Address): [PublicKey, number] {
  if (seeds.length > MAX_SEEDS - 1) throw new Error(`pda: at most ${MAX_SEEDS - 1} seeds plus the bump`);
  const parts = seeds.map(seedBytes);
  parts.forEach((p, i) => {
    if (p.length > MAX_SEED_LENGTH) throw new Error(`pda: seed ${i} is ${p.length} bytes, max ${MAX_SEED_LENGTH}`);
  });
  const programBytes = program instanceof PublicKey ? program.toBytes() : new Uint8Array(addressEncoder.encode(program));
  const head = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(head + 1 + 32 + MARKER.length);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  const bumpAt = at;
  buf.set(programBytes, bumpAt + 1);
  buf.set(MARKER, bumpAt + 33);
  for (let bump = 255; bump > 0; bump--) {
    buf[bumpAt] = bump;
    const candidate = addressDecoder.decode(sha256(buf));
    if (isOffCurveAddress(candidate)) return [new PublicKey(candidate), bump];
  }
  throw new Error("pda: no viable bump seed");
}

export const findPda = (seeds: Seed[], program: PublicKey | Address): PublicKey => findPdaWithBump(seeds, program)[0];

export const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/** The associated token account of `owner` for `mint` (owner may be a PDA). */
export function associatedTokenAddress(mint: PublicKey, owner: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM): PublicKey {
  return findPda([owner, tokenProgram, mint], ASSOCIATED_TOKEN_PROGRAM);
}
