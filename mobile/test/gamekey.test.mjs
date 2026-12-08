import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { gameKeys, keyName, keySigner } from "../src/wallet/gamekey.js";

const memStore = () => {
  const m = new Map();
  return {
    m,
    getItemAsync: async (k) => m.get(k) ?? null,
    setItemAsync: async (k, v) => void m.set(k, v),
    deleteItemAsync: async (k) => void m.delete(k),
  };
};
const BLOCKHASH = "11111111111111111111111111111111";

test("create makes one key and keeps it", async () => {
  const s = memStore();
  const keys = gameKeys(s, "devnet");
  assert.equal(await keys.load(), null);
  const a = await keys.create();
  const b = await gameKeys(s, "devnet").create();
  assert.equal(a.publicKey.toBase58(), b.publicKey.toBase58());
  assert.ok(s.m.has(keyName("devnet")));
  assert.equal(await gameKeys(s, "mainnet").load(), null, "a cluster's key is its own");
});

test("a broken saved value reads as none", async () => {
  const s = memStore();
  s.m.set(keyName("devnet"), "bm90IGEga2V5");
  assert.equal(await gameKeys(s, "devnet").load(), null);
});

test("forget deletes the key", async () => {
  const s = memStore();
  const keys = gameKeys(s, "devnet");
  await keys.create();
  await keys.forget();
  assert.equal(keys.get(), null);
  assert.equal(s.m.size, 0);
});

test("signMessage is a bare ed25519 signature", () => {
  const kp = Keypair.generate();
  const msg = new TextEncoder().encode("Perps Rider wallet binding: 123");
  const sig = Buffer.from(keySigner(kp).signMessage(Buffer.from(msg).toString("base64")), "base64");
  assert.equal(sig.length, 64);
  assert.ok(ed25519.verify(sig, msg, kp.publicKey.toBytes()));
});

test("signTransaction signs a legacy tx and keeps it legacy", () => {
  const kp = Keypair.generate();
  const tx = new Transaction({ feePayer: kp.publicKey, recentBlockhash: BLOCKHASH }).add(
    SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }),
  );
  const raw = tx.serialize({ requireAllSignatures: false }).toString("base64");
  const out = Transaction.from(Buffer.from(keySigner(kp).signTransaction(raw), "base64"));
  assert.ok(out.verifySignatures());
});

test("signTransaction signs a v0 tx next to another signer", () => {
  const kp = Keypair.generate();
  const payer = Keypair.generate();
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: BLOCKHASH,
    instructions: [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: payer.publicKey, lamports: 1 })],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign([payer]);
  const out = VersionedTransaction.deserialize(Buffer.from(keySigner(kp).signTransaction(Buffer.from(tx.serialize()).toString("base64")), "base64"));
  const bytes = out.message.serialize();
  out.message.staticAccountKeys.slice(0, 2).forEach((k, i) => assert.ok(ed25519.verify(out.signatures[i], bytes, k.toBytes())));
});

test("signTransaction refuses a tx the key isn't in", () => {
  const kp = Keypair.generate();
  const other = Keypair.generate();
  const tx = new Transaction({ feePayer: other.publicKey, recentBlockhash: BLOCKHASH }).add(
    SystemProgram.transfer({ fromPubkey: other.publicKey, toPubkey: new PublicKey(kp.publicKey), lamports: 1 }),
  );
  const raw = tx.serialize({ requireAllSignatures: false }).toString("base64");
  assert.throws(() => keySigner(kp).signTransaction(raw), /doesn't need the game key/);
});
