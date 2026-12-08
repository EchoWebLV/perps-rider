// vrf-smoke.mjs — request_roll with the dev wallet, then poll the RollSlot until the
// MagicBlock oracle fulfills. Proves the devnet VRF pipeline end-to-end in isolation.
// Then proves the core security property: a forged fulfillment (dev wallet as the
// "vrf identity") is rejected on-chain by the scoped-identity address constraint.
// Run: node scripts/vrf-smoke.mjs
import anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const idl = JSON.parse(readFileSync(new URL("../target/idl/crate_roll.json", import.meta.url), "utf8"));
const kp = Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(`${homedir()}/.config/solana/lazer-probe.json`, "utf8"))));
// DEVNET_RPC overrides the public endpoint, which rate-limits (429) under load.
const conn = new Connection(process.env.DEVNET_RPC || "https://api.devnet.solana.com", "confirmed");
const wallet = new anchor.Wallet(kp);
const provider = new anchor.AnchorProvider(conn, wallet, { commitment: "confirmed" });
const program = new anchor.Program(idl, provider);

const [rollSlot] = PublicKey.findProgramAddressSync([Buffer.from("roll"), kp.publicKey.toBuffer()], program.programId);
const before = await program.account.rollSlot.fetchNullable(rollSlot);
const expect = (before ? Number(before.nonce) : 0) + 1;

console.log("requesting roll (expect nonce", expect, ")…");
const sig = await program.methods.requestRoll().accounts({ payer: kp.publicKey }).rpc();
console.log("request tx:", sig);

const t0 = Date.now();
for (;;) {
  const s = await program.account.rollSlot.fetch(rollSlot);
  if (s.fulfilled && Number(s.nonce) === expect) {
    console.log(`FULFILLED in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log("randomness:", Buffer.from(s.randomness).toString("hex"));
    break;
  }
  if (Date.now() - t0 > 30_000) { console.error("TIMEOUT: no fulfillment in 30s"); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1000));
}

// A forged fulfillment MUST fail: callback_fulfill_roll requires the SCOPED VRF program identity
// (scoped_vrf_identity(&crate::ID)) as signer; the dev wallet is not it, so this call must be
// rejected by the address constraint. accountsStrict, because the IDL now carries the identity's
// address and plain .accounts() would fill in the real one. Only ConstraintAddress counts as a PASS:
// any other error (a missing signature, an RPC fault) would prove nothing.
try {
  await program.methods.callbackFulfillRoll(Array.from({ length: 32 }, () => 7))
    .accountsStrict({ vrfProgramIdentity: kp.publicKey, rollSlot })
    .rpc();
  console.error("SECURITY FAIL: forged callback was ACCEPTED");
  process.exit(1);
} catch (e) {
  const text = `${e?.message ?? e}\n${(e?.logs ?? e?.transactionLogs ?? []).join("\n")}`;
  if (!/ConstraintAddress|0x7dc|2012/.test(text)) {
    console.error("UNEXPECTED: forged callback failed, but not on the address constraint:\n" + text);
    process.exit(1);
  }
  console.log("forged callback rejected by ConstraintAddress (address constraint holds)");
}
process.exit(0);
