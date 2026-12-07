import { test } from "node:test";
import assert from "node:assert/strict";
import { money, shareText } from "../src/native/share.js";

test("money", () => {
  assert.equal(money(4.2, "USDC"), "+$4.20");
  assert.equal(money(-1, "USDC"), "-$1.00");
  assert.equal(money(0.05, "SOL"), "+0.050 SOL");
  assert.equal(money(0, "SOL"), "0.000 SOL");
});

test("shareText", () => {
  assert.match(shareText({ outcome: "win", pnl: 4.2, asset: "SOL" }, "USDC"), /\+\$4\.20 on SOL/);
  assert.match(shareText({ outcome: "liquidated", pnl: -1, asset: null }, "USDC"), /^Got liquidated in/);
  assert.match(shareText({ outcome: "loss", pnl: -1, asset: "BTC" }, "USDC"), /-\$1\.00/);
});
