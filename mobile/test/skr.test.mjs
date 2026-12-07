import test from "node:test";
import assert from "node:assert/strict";
import { orderUrl, readOrder, skrOrder } from "../src/wallet/skr.js";

const P = { api: "https://api.jup.ag/swap/v2", skr: "SKR", usdc: "USDC", usdcOut: 10_000_000n };

test("orderUrl asks for exact USDC out, without JupiterZ, to the receiver", () => {
  const u = new URL(orderUrl({ ...P, taker: "PHONE", receiver: "GAME" }));
  assert.equal(u.origin + u.pathname, "https://api.jup.ag/swap/v2/order");
  assert.equal(u.searchParams.get("inputMint"), "SKR");
  assert.equal(u.searchParams.get("outputMint"), "USDC");
  assert.equal(u.searchParams.get("amount"), "10000000");
  assert.equal(u.searchParams.get("swapMode"), "ExactOut");
  assert.equal(u.searchParams.get("excludeRouters"), "jupiterz");
  assert.equal(u.searchParams.get("taker"), "PHONE");
  assert.equal(u.searchParams.get("receiver"), "GAME");
});

test("a quote has no taker or receiver", () => {
  const u = new URL(orderUrl(P));
  assert.equal(u.searchParams.has("taker"), false);
  assert.equal(u.searchParams.has("receiver"), false);
});

test("readOrder returns the amounts and the transaction", () => {
  const o = readOrder({ inAmount: "603021316", outAmount: "10000000", transaction: "AQID", lastValidBlockHeight: "433455679" });
  assert.deepEqual(o, { skrIn: 603021316n, usdcOut: 10000000n, tx: "AQID", lastValidBlockHeight: 433455679 });
});

test("readOrder: a quote needs no transaction, a swap does", () => {
  assert.equal(readOrder({ inAmount: "1", outAmount: "2", transaction: null }, { quote: true }).tx, null);
  assert.throws(() => readOrder({ inAmount: "1", outAmount: "2", transaction: "" }), /No SKR swap/);
});

test("readOrder names a short balance and passes Jupiter's reason on", () => {
  assert.throws(() => readOrder({ error: "Insufficient funds" }), /doesn't have enough/);
  assert.throws(() => readOrder({ error: "Invalid taker" }), /Invalid taker/);
  assert.throws(() => readOrder(null), /SKR price/);
});

test("skrOrder fetches the URL and reads the answer; 429 says wait", async () => {
  let asked = null;
  const ok = await skrOrder(async (url) => {
    asked = url;
    return { status: 200, json: async () => ({ inAmount: "5", outAmount: "6", transaction: null }) };
  }, P);
  assert.match(asked, /\/order\?/);
  assert.equal(ok.skrIn, 5n);
  await assert.rejects(skrOrder(async () => ({ status: 429, json: async () => ({}) }), P), /Wait a moment/);
});
