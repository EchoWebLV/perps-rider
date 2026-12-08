import { describe, it, expect } from "vitest";
import nacl from "tweetnacl";
import { PublicKey, Transaction } from "@solana/web3.js";
import fixture from "./__fixtures__/spl-wsol-ixs.json";
import { buildWrapIxs, buildUnwrapIxs, wsolAta } from "./wsol";

// __fixtures__/spl-wsol-ixs.json: what @solana/spl-token 0.4.15 (web3.js 1.99.0) built for the
// same owner. Instructions go through Transaction.add, the way chain-round sends them.
const owner = new PublicKey(nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7)).publicKey);
// Kit's token client (0.18) also passes the Rent sysvar to SyncNative, an optional account the
// token program does not read; otherwise the instruction is spl-token's
const syncNative = {
  ...fixture.syncNative,
  keys: [...fixture.syncNative.keys, { pubkey: "SysvarRent111111111111111111111111111111111", isSigner: false, isWritable: false }],
};
const legacy = (ixs: Parameters<Transaction["add"]>) => new Transaction().add(...ixs).instructions.map((ix) => ({
  programId: ix.programId.toBase58(),
  keys: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
  data: Buffer.from(ix.data).toString("hex"),
}));

describe("wsol wrap/unwrap", () => {
  it("derives the same wSOL ATA as spl-token", () => {
    expect(owner.toBase58()).toBe(fixture.owner);
    expect(wsolAta(owner).toBase58()).toBe(fixture.ata);
  });

  it("wrap creates the ATA when missing, funds it, syncs native", () => {
    const [create, transfer, sync] = legacy(buildWrapIxs({ owner, lamports: 50_000_000n, ataExists: false }));
    // the same accounts and roles; the ATA program reads spl-token's empty data and Kit's [0] as Create
    expect({ ...create, data: undefined }).toEqual({ ...fixture.createAta, data: undefined });
    expect(fixture.createAta.data).toBe("");
    expect(create.data).toBe("00");
    expect(transfer).toEqual(fixture.transfer);
    expect(sync).toEqual(syncNative);
  });

  it("wrap skips ATA creation when it already exists", () => {
    expect(legacy(buildWrapIxs({ owner, lamports: 50_000_000n, ataExists: true }))).toEqual([fixture.transfer, syncNative]);
  });

  it("unwrap closes the wSOL ATA back to the owner, as spl-token did", () => {
    expect(legacy(buildUnwrapIxs({ owner }))).toEqual([fixture.close]);
  });
});
