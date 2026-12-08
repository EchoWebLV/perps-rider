// The web3.js 3 port must put the same bytes on chain as the web3.js 1 code did. v1-bytes.json
// holds what web3.js 1.99.0 + spl-token 0.4.15 (commit 0e2128b) made from fixed keys and a fixed
// blockhash: every builder's message, the ATAs, the game key's signatures, and a whole cash-out
// and top-up as sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { ataOf, cashOutTx, topUpTx } from "../src/wallet/transfers.js";
import { gameKeys, keyName, keySigner } from "../src/wallet/gamekey.js";
import { cashOut, topUp } from "../src/wallet/flows.js";
import { store } from "../src/store.js";
import { CLUSTER, STAKE } from "../src/config.js";

const V1 = JSON.parse(readFileSync(new URL("./v1-bytes.json", import.meta.url), "utf8"));
const b64 = (u8) => Buffer.from(u8).toString("base64");
const key = async (name) => (await Keypair.fromSeed(new Uint8Array(32).fill(V1.seeds[name]))).publicKey;
const phone = await key("phone");
const game = await key("game");
const BH = V1.blockhash;
const P = 100_000;
const DEV_USDC = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const MAIN_USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const memStore = (m = new Map()) => ({
  getItemAsync: async (k) => m.get(k) ?? null,
  setItemAsync: async (k, v) => void m.set(k, v),
  deleteItemAsync: async (k) => void m.delete(k),
});

test("the fixed keys are the ones the bytes were made with", () => {
  assert.equal(phone.toBase58(), V1.addresses.phone);
  assert.equal(game.toBase58(), V1.addresses.game);
});

test("every builder's message is byte for byte the v1 one", async () => {
  const built = {
    topUpSol: topUpTx({ phone, game, stake: "SOL", amount: 50_000_000n, blockhash: BH, priority: P }),
    topUpSolNumberAmount: topUpTx({ phone, game, stake: "SOL", amount: 123_456, blockhash: BH, priority: 1 }),
    topUpUsdcGas: topUpTx({ phone, game, stake: "USDC", mint: DEV_USDC, amount: 5_000_000n, gas: 15_000_000, blockhash: BH, priority: P }),
    topUpUsdcNoGas: topUpTx({ phone, game, stake: "USDC", mint: DEV_USDC, amount: 1n, blockhash: BH, priority: 1 }),
    topUpUsdcMainnet: topUpTx({ phone, game, stake: "USDC", mint: MAIN_USDC, amount: 25_000_000n, gas: 1, blockhash: BH, priority: P }),
    cashOutBoth: cashOutTx({ phone, game, mint: DEV_USDC, usdc: 3_000_000n, lamports: 12_345_678n, blockhash: BH, priority: P }),
    cashOutSolOnly: cashOutTx({ phone, game, mint: DEV_USDC, usdc: 0n, lamports: 7n, blockhash: BH, priority: 1 }),
    cashOutUsdcOnly: cashOutTx({ phone, game, mint: MAIN_USDC, usdc: 5n, lamports: 0n, blockhash: BH, priority: P }),
    cashOutDefaults: cashOutTx({ phone, game, mint: MAIN_USDC, blockhash: BH, priority: P }),
  };
  assert.deepEqual(Object.keys(built).sort(), Object.keys(V1.transfers).sort());
  for (const [name, txp] of Object.entries(built)) {
    assert.equal(b64((await txp).message.serialize()), V1.transfers[name], name);
  }
});

test("ATAs are the v1 ones, off-curve owners included", async () => {
  for (const [mint, owner, ata] of V1.atas) assert.equal(await ataOf(new PublicKey(mint), new PublicKey(owner)), ata, `${owner} / ${mint}`);
});

test("the game key signs messages and transactions exactly as v1 did", async () => {
  const kp = await gameKeys(memStore(new Map([[keyName("devnet"), V1.gameSecretB64]])), "devnet").load();
  const signer = keySigner(kp);
  assert.equal(signer.address, V1.signerAddress);
  for (const [name, msg] of Object.entries(V1.messages)) assert.equal(signer.signMessage(msg), V1.signMessage[name], name);
  for (const [name, tx] of Object.entries(V1.gameTxs)) {
    const want = V1.signTransaction[name];
    if (want.ok) assert.equal(await signer.signTransaction(tx), want.ok, name);
    else await assert.rejects(signer.signTransaction(tx), { message: want.error }, name);
  }
});

// The RPC as web3.js 3 answers: lamports, rent, fees and block heights are bigints.
const fakeConn = () => {
  const sent = [];
  const fees = [];
  return {
    sent,
    fees,
    getLatestBlockhash: async () => ({ blockhash: BH, lastValidBlockHeight: 1000n }),
    getBalance: async () => 30_000_000n,
    getAccountInfo: async () => null,
    getMinimumBalanceForRentExemption: async () => 2_039_280n,
    getFeeForMessage: async (m) => (fees.push(b64(m.serialize())), { context: { slot: 1n }, value: 15_000n }),
    sendRawTransaction: async (raw, opts) => (sent.push([b64(raw), opts]), "sig"),
    confirmTransaction: async () => ({ context: { slot: 1n }, value: { err: null } }),
  };
};
const v1Profile = CLUSTER === "devnet" && STAKE === "SOL";
const skip = v1Profile ? false : "the flow bytes were recorded for the default build (devnet, SOL stake)";

test("a whole cash-out sends the v1 bytes, signed by the game key", { skip }, async () => {
  const kp = await gameKeys(memStore(new Map([[keyName("devnet"), V1.gameSecretB64]])), "devnet").load();
  store.setState({ gameUsdc: BigInt(V1.cashOut.gameUsdc) });
  const conn = fakeConn();
  assert.equal(await cashOut(conn, kp, phone.toBase58()), "sig");
  assert.deepEqual(conn.fees, [V1.cashOut.feeMessage]);
  assert.equal(conn.sent.length, 1);
  assert.equal(conn.sent[0][0], V1.cashOut.sent);
  assert.equal(conn.sent[0][1].maxRetries, 3n);
});

test("a whole top-up hands the wallet the v1 transaction", { skip }, async () => {
  store.setState({ gameSol: BigInt(V1.topUp.gameSol) });
  const conn = fakeConn();
  const asked = [];
  const wallet = { publicKey: phone, connection: conn, signAndSend: async (tx, latest) => (asked.push([b64(tx.message.serialize()), latest]), "phoneSig") };
  assert.equal(await topUp(wallet, game.toBase58(), 5_000_000n), "phoneSig");
  assert.deepEqual(asked, [[V1.topUp.message, { blockhash: BH, lastValidBlockHeight: 1000n }]]);
});
