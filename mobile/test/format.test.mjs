import { test } from "node:test";
import assert from "node:assert/strict";
import { short, solText, stakeText } from "../src/ui/format.js";

test("short", () => {
  assert.equal(short("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"), "4zMM…ncDU");
  assert.equal(short(null), "");
});

test("stakeText / solText", () => {
  assert.equal(stakeText(12_345_678n, "USDC"), "$12.34");
  assert.equal(stakeText(0n, "USDC"), "$0");
  assert.equal(stakeText(123_456_789n, "SOL"), "0.1234 SOL");
  assert.equal(stakeText(null, "SOL"), "–");
  assert.equal(solText(20_000_000n), "0.02 SOL");
});
