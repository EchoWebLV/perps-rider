import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { findSgt, heldMints, sgtOf, SGT_GROUP } from "../src/wallet/sgt.js";

const mintInfo = (meta, group, memberNumber = 42) => ({
  data: {
    parsed: {
      info: {
        extensions: [
          { extension: "metadataPointer", state: { authority: null, metadataAddress: meta } },
          { extension: "tokenGroupMember", state: { group, memberNumber, mint: "x" } },
        ],
      },
    },
  },
});
const tokenAcc = (mint, amount) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount } } } } } });

test("an SGT needs both the metadata pointer and the group", () => {
  assert.deepEqual(sgtOf("M", mintInfo(SGT_GROUP, SGT_GROUP)), { mint: "M", member: 42 });
  assert.equal(sgtOf("M", mintInfo(SGT_GROUP, "other")), null);
  assert.equal(sgtOf("M", mintInfo("other", SGT_GROUP)), null);
  assert.equal(sgtOf("M", { data: { parsed: { info: {} } } }), null);
  assert.equal(sgtOf("M", null), null);
});

test("empty accounts don't count as held", () => {
  assert.deepEqual(heldMints([tokenAcc("A", "1"), tokenAcc("B", "0"), {}]), ["A"]);
});

test("findSgt finds the held SGT", async () => {
  const a = (await Keypair.generate()).publicKey.toBase58();
  const b = (await Keypair.generate()).publicKey.toBase58();
  const conn = {
    getParsedTokenAccountsByOwner: async () => ({ value: [tokenAcc(a, "1"), tokenAcc(b, "1")] }),
    getMultipleParsedAccounts: async (keys) => ({
      value: keys.map((k) => (k.toBase58() === b ? mintInfo(SGT_GROUP, SGT_GROUP, 7) : mintInfo("x", "y"))),
    }),
  };
  assert.deepEqual(await findSgt(conn, (await Keypair.generate()).publicKey.toBase58()), { mint: b, member: 7 });
});

test("findSgt is null without one", async () => {
  const conn = { getParsedTokenAccountsByOwner: async () => ({ value: [] }), getMultipleParsedAccounts: async () => ({ value: [] }) };
  assert.equal(await findSgt(conn, (await Keypair.generate()).publicKey.toBase58()), null);
});
