import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram, ComputeBudgetProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { ataOf, cashOutLamports, cashOutTx, fromBase, gasFor, GAS_TARGET, toBase, topUpTx } from "../src/wallet/transfers.js";

const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const BLOCKHASH = "11111111111111111111111111111111";
const phone = (await Keypair.generate()).publicKey;
const game = (await Keypair.generate()).publicKey;
const programs = (tx) => tx.message.compiledInstructions.map((ix) => tx.message.staticAccountKeys[ix.programIdIndex].toBase58());

test("a SOL top-up is one transfer paid by the phone", async () => {
  const tx = await topUpTx({ phone, game, stake: "SOL", amount: 5n, blockhash: BLOCKHASH, priority: 100_000 });
  assert.ok(tx.message.staticAccountKeys[0].equals(phone));
  assert.deepEqual(programs(tx), [ComputeBudgetProgram.programId, ComputeBudgetProgram.programId, SystemProgram.programId].map(String));
});

test("a USDC top-up makes the game's ATA, sends USDC, and gas when asked", async () => {
  const tx = await topUpTx({ phone, game, stake: "USDC", mint: MINT, amount: 1_000_000n, gas: 5, blockhash: BLOCKHASH, priority: 100_000 });
  assert.deepEqual(programs(tx).slice(2), [ASSOCIATED_TOKEN_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS, SystemProgram.programId].map(String));
  const keys = tx.message.staticAccountKeys.map(String);
  assert.ok(keys.includes(await ataOf(MINT, game)));
  assert.ok(keys.includes(await ataOf(MINT, phone)));
  assert.equal(tx.message.header.numRequiredSignatures, 1);
});

test("no gas instruction without gas", async () => {
  const tx = await topUpTx({ phone, game, stake: "USDC", mint: MINT, amount: 1n, blockhash: BLOCKHASH, priority: 1 });
  assert.equal(programs(tx).filter((p) => p === SystemProgram.programId.toBase58()).length, 0);
});

test("a cash-out is paid and signed by the game key only", async () => {
  const tx = await cashOutTx({ phone, game, mint: MINT, usdc: 3n, lamports: 7n, blockhash: BLOCKHASH, priority: 100_000 });
  assert.ok(tx.message.staticAccountKeys[0].equals(game));
  assert.equal(tx.message.header.numRequiredSignatures, 1);
  assert.deepEqual(programs(tx).slice(2), [ASSOCIATED_TOKEN_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS, SystemProgram.programId].map(String));
});

test("a SOL-only cash-out has no token instructions", async () => {
  const tx = await cashOutTx({ phone, game, mint: MINT, usdc: 0n, lamports: 7n, blockhash: BLOCKHASH, priority: 1 });
  assert.deepEqual(programs(tx).slice(2), [SystemProgram.programId.toBase58()]);
});

test("gasFor tops up to the target only when low", () => {
  assert.equal(gasFor(0), GAS_TARGET);
  assert.equal(gasFor(9_000_000), GAS_TARGET - 9_000_000);
  assert.equal(gasFor(10_000_000), 0);
});

test("cashOutLamports leaves exactly the fee and rent", () => {
  assert.equal(cashOutLamports({ balance: 1_000_000, fee: 11_000 }), 989_000n);
  assert.equal(cashOutLamports({ balance: 1_000_000, fee: 11_000, ataRent: 2_039_280 }), 0n);
  assert.equal(cashOutLamports({ balance: 1_000_000n, fee: 11_000n, ataRent: 0n }), 989_000n, "web3.js 3 answers in bigints");
});

test("toBase / fromBase", () => {
  assert.equal(toBase("1.5", 6), 1_500_000n);
  assert.equal(toBase("0,25", 6), 250_000n);
  assert.equal(toBase(".5", 9), 500_000_000n);
  assert.equal(toBase("1.1234567", 6), null);
  assert.equal(toBase("0", 6), null);
  assert.equal(toBase("abc", 6), null);
  assert.equal(fromBase(1_500_000n, 6), "1.5");
  assert.equal(fromBase(1_234_567n, 6, 2), "1.23");
  assert.equal(fromBase(2_000_000n, 6), "2");
});
