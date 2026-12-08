import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { followBalances, tokenAmount } from "../src/wallet/balances.js";
import { ataOf } from "../src/wallet/transfers.js";

const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const tokenData = (amount) => {
  const b = Buffer.alloc(165);
  b.writeBigUInt64LE(amount, 64);
  return b;
};
const fakeConn = () => {
  const subs = new Map();
  let next = 0;
  return {
    subs,
    removed: [],
    getBalance: async () => 5n, // web3.js 3 answers in bigints
    getAccountInfo: async () => ({ data: tokenData(7n) }),
    onAccountChange(key, cb) {
      subs.set(++next, { key, cb });
      return next;
    },
    async removeAccountChangeListener(id) {
      this.removed.push(id);
    },
  };
};
// The ATA is derived asynchronously (crypto.subtle) before its read and subscription start.
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

test("tokenAmount reads the u64 at 64, 0 when gone", () => {
  assert.equal(tokenAmount(tokenData(123n)), 123n);
  assert.equal(tokenAmount(null), 0n);
  assert.equal(tokenAmount(Buffer.alloc(10)), 0n);
});

test("reads once, then follows pushes, then stops", async () => {
  const conn = fakeConn();
  const got = [];
  const owner = (await Keypair.generate()).publicKey;
  const stop = followBalances(conn, owner, MINT, (p) => got.push(p));
  await settle();
  assert.deepEqual(got, [{ sol: 5n }, { usdc: 7n }]);
  const [sol, ata] = [...conn.subs.values()];
  assert.ok(sol.key.equals(owner));
  assert.equal(ata.key.toBase58(), await ataOf(MINT, owner));
  sol.cb({ lamports: 9 });
  ata.cb({ data: tokenData(11n) });
  assert.deepEqual(got.slice(2), [{ sol: 9n }, { usdc: 11n }]);
  stop();
  sol.cb({ lamports: 1 });
  assert.equal(got.length, 4);
  assert.deepEqual(conn.removed, [1, 2]);
});

test("without a mint only SOL is followed", async () => {
  const conn = fakeConn();
  followBalances(conn, (await Keypair.generate()).publicKey, null, () => {});
  await settle();
  assert.equal(conn.subs.size, 1);
});

test("stopped before the ATA is known, it never subscribes to it", async () => {
  const conn = fakeConn();
  const got = [];
  followBalances(conn, (await Keypair.generate()).publicKey, MINT, (p) => got.push(p))();
  await settle();
  assert.equal(conn.subs.size, 1, "only the SOL subscription, made at once");
  assert.deepEqual(conn.removed, [1]);
  assert.deepEqual(got, []);
});
