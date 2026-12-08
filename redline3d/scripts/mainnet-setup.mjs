// PaperWheels mainnet setup: deploy the raider program, bind the three Pyth Lazer feeds,
// open the USDC house pot and fund it. Dry run by default (reads only, prints the plan and
// what it costs); `--confirm` sends. Every step is skipped when it is already done, so a
// re-run after a failure picks up where it stopped.
//
//   vault run -- node scripts/mainnet-setup.mjs            # dry run
//   vault run -- node scripts/mainnet-setup.mjs --confirm  # deploy + init + fund
//
// Env: BASE_RPC (else ALCHEMY_RPC_URL from the vault), AUTHORITY_KEYPAIR (default
// ~/.config/solana/paperwheels-mainnet.json — the deployer, upgrade authority and pot
// authority), HOUSE_FUND_USD (the pot's target: only the gap to it is sent, so a re-run never
// funds twice; default: all USDC in the authority wallet).
import anchor from "@anchor-lang/core";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import idlJson from "../src/chain/idl/raider.json" with { type: "json" };

const CONFIRM = process.argv.includes("--confirm");
const HERE = dirname(fileURLToPath(import.meta.url));
const RAIDER = join(HERE, "../../onchain/raider");
const PROGRAM_KEYPAIR = join(RAIDER, ".mainnet/raider-program.json");
const PROGRAM_SO = join(RAIDER, "target/deploy-mainnet/raider.so"); // `cargo build-sbf --features mainnet`
const EXPECTED_PROGRAM_ID = "Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU"; // redline3d/src/chain/config.ts
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
// asset id convention 0=BTC, 1=ETH, 2=SOL — the same accounts serve devnet and mainnet ER
const FEEDS = [
  { asset: 0, name: "BTC", feed: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr", feedId: "59642ec3906a38d1267d4aafac36a5e2a47e6d38ed7e5b5843dd287e5e21ab65" },
  { asset: 1, name: "ETH", feed: "5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG", feedId: "492876f163efc513083c19ff18162b4539280e6df23b732ee7055fa5530f7db1" },
  { asset: 2, name: "SOL", feed: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu", feedId: "c6ad3e841d9c0f248adff90cf776f839fd59f1cbd8ffbc8f9402883ea16e8420" },
];
const MAX_PAYOUT_PER_PLAYER_USD = 731.25; // a session till: 3 rounds × $10 × 24.375 (2.5% edge)

const die = (msg) => { console.error(`\n✗ ${msg}`); process.exit(1); };
const RPC = process.env.BASE_RPC || process.env.ALCHEMY_RPC_URL;
if (!RPC) die("no RPC — run under `vault run --` (ALCHEMY_RPC_URL) or set BASE_RPC");
const authPath = process.env.AUTHORITY_KEYPAIR || `${process.env.HOME}/.config/solana/paperwheels-mainnet.json`;
if (!existsSync(authPath)) die(`authority keypair not found: ${authPath}`);
if (!existsSync(PROGRAM_KEYPAIR)) die(`program keypair not found: ${PROGRAM_KEYPAIR}`);
if (!existsSync(PROGRAM_SO)) die(`program binary not found: ${PROGRAM_SO} — run \`cargo build-sbf --features mainnet --sbf-out-dir ../../target/deploy-mainnet\` in onchain/raider/programs/raider`);

const loadKp = (p) => Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(p, "utf8"))));
const authority = loadKp(authPath);
const programId = loadKp(PROGRAM_KEYPAIR).publicKey;
if (programId.toBase58() !== EXPECTED_PROGRAM_ID) die(`program keypair is ${programId.toBase58()}, client expects ${EXPECTED_PROGRAM_ID}`);
const so = readFileSync(PROGRAM_SO);
if (!so.includes(programId.toBuffer())) die("raider.so was not built with --features mainnet (its declare_id isn't the mainnet program id)");

const conn = new Connection(RPC, { commitment: "confirmed" });
const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(authority), { commitment: "confirmed" });
const program = new anchor.Program({ ...idlJson, address: programId.toBase58() }, provider);
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const programData = PublicKey.findProgramAddressSync([programId.toBuffer()], LOADER)[0];
const registry = pda(Buffer.from("feeds"));
const house = pda(Buffer.from("house2"), USDC.toBuffer());
const vaultAuthority = pda(Buffer.from("vault"), USDC.toBuffer());
const vaultToken = getAssociatedTokenAddressSync(USDC, vaultAuthority, true);
const authUsdc = getAssociatedTokenAddressSync(USDC, authority.publicKey);

// ---- read the chain ----------------------------------------------------------
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) die("RPC is not Solana mainnet");
const sol = (lamports) => (lamports / LAMPORTS_PER_SOL).toFixed(4);
const lamports = await conn.getBalance(authority.publicKey);
const usdcBal = await conn.getTokenAccountBalance(authUsdc).then((r) => BigInt(r.value.amount)).catch(() => 0n);
const programInfo = await conn.getAccountInfo(programId);
const deployed = !!programInfo?.executable;
let upgradeAuthority = null;
if (deployed) {
  const pd = await conn.getAccountInfo(programData);
  // ProgramData: u32 tag(3) · u64 slot · Option<Pubkey> (1 byte tag + 32)
  if (pd && pd.data[12] === 1) upgradeAuthority = new PublicKey(pd.data.subarray(13, 45));
}
const reg = deployed ? await program.account.feedRegistry.fetchNullable(registry) : null;
const pot = deployed ? await program.account.houseBalance.fetchNullable(house) : null;
const feedsToSet = FEEDS.filter((f) => {
  const e = reg?.feeds?.[f.asset];
  return !(e && e.enabled && e.feed.toBase58() === f.feed && Buffer.from(e.feedId).toString("hex") === f.feedId);
});
// HOUSE_FUND_USD is the pot's target balance: send only what it is short of (re-runs top up, never double)
const fundBase = process.env.HOUSE_FUND_USD
  ? (() => { const target = BigInt(Math.round(Number(process.env.HOUSE_FUND_USD) * 1e6)); const have = pot ? BigInt(pot.balance.toString()) : 0n; return target > have ? target - have : 0n; })()
  : usdcBal;

// what a fresh deploy locks up: ProgramData (45-byte header + .so) and the 36-byte program
// account stay as rent; the write buffer (37 + .so) is refunded when the deploy finishes
const rent = (n) => conn.getMinimumBalanceForRentExemption(n);
const deployRent = deployed ? 0 : (await rent(45 + so.length)) + (await rent(36));
const deployPeak = deployed ? 0 : deployRent + (await rent(37 + so.length));
const TX_HEADROOM = 0.05 * LAMPORTS_PER_SOL; // deploy write txs + init/fund fees + the pot's ATA/PDA rent
const solNeeded = deployPeak + TX_HEADROOM;

console.log(`PaperWheels mainnet setup — ${CONFIRM ? "CONFIRM (sending)" : "dry run (nothing is sent)"}`);
console.log(`  program      ${programId.toBase58()}  ${deployed ? "deployed" : "not deployed"}${upgradeAuthority ? ` · upgrade authority ${upgradeAuthority.toBase58()}` : ""}`);
console.log(`  authority    ${authority.publicKey.toBase58()}  ${sol(lamports)} SOL · $${(Number(usdcBal) / 1e6).toFixed(2)} USDC`);
console.log(`  feed registry ${registry.toBase58()}  ${reg ? `exists, ${3 - feedsToSet.length}/3 feeds set` : "missing"}`);
console.log(`  USDC pot     ${house.toBase58()}  ${pot ? `balance $${(Number(pot.balance) / 1e6).toFixed(2)} · locked $${(Number(pot.locked) / 1e6).toFixed(2)}` : "missing"}`);
if (deployed && upgradeAuthority && !upgradeAuthority.equals(authority.publicKey))
  die(`the program's upgrade authority is ${upgradeAuthority.toBase58()}, not this authority — init_house/init_feed_registry would fail`);
if (reg && !reg.authority.equals(authority.publicKey)) die(`feed registry authority is ${reg.authority.toBase58()}, not this authority`);

const steps = [];
if (!deployed) steps.push(`deploy raider.so (${(so.length / 1024).toFixed(0)} KB): ${sol(deployRent)} SOL stays as rent, ${sol(deployPeak)} SOL needed during the deploy`);
if (!reg) steps.push("init_feed_registry");
for (const f of feedsToSet) steps.push(`set_feed ${f.name} → ${f.feed}`);
if (!pot) steps.push("init_house (USDC pot + vault)");
if (fundBase > 0n) steps.push(`fund_house $${(Number(fundBase) / 1e6).toFixed(2)} USDC — covers ${Math.floor(Number(fundBase) / 1e6 / MAX_PAYOUT_PER_PLAYER_USD)} players at the $10 max bet at once`);
console.log(`\nSteps:\n${steps.length ? steps.map((s, i) => `  ${i + 1}. ${s}`).join("\n") : "  nothing to do"}`);

const short = [];
if (lamports < solNeeded) short.push(`send ${sol(solNeeded - lamports)} more SOL to ${authority.publicKey.toBase58()} (needs ~${sol(solNeeded)})`);
if (fundBase > usdcBal) short.push(`send $${(Number(fundBase - usdcBal) / 1e6).toFixed(2)} more USDC to ${authority.publicKey.toBase58()}`);
if (fundBase === 0n && !pot) short.push(`no USDC to fund the pot — send USDC to ${authority.publicKey.toBase58()} (each $${MAX_PAYOUT_PER_PLAYER_USD} lets one more player bet $10 at once)`);
if (short.length) console.log(`\nBefore --confirm:\n${short.map((s) => `  • ${s}`).join("\n")}`);
if (!CONFIRM) { console.log("\nDry run only. Re-run with --confirm to send."); process.exit(0); }
if (lamports < solNeeded) die("not enough SOL — see above");
if (fundBase > usdcBal) die("not enough USDC — see above");

// ---- send ----------------------------------------------------------------------
if (!deployed) {
  console.log("\n→ deploying (solana program deploy)…");
  const r = spawnSync("solana", [
    "program", "deploy", PROGRAM_SO,
    "--program-id", PROGRAM_KEYPAIR,
    "--keypair", authPath,
    "--upgrade-authority", authPath,
    "--url", RPC,
    "--with-compute-unit-price", "100000",
    "--max-sign-attempts", "50",
    "--use-rpc",
  ], { stdio: "inherit" });
  if (r.status !== 0) die("deploy failed — re-run with --confirm to resume (an interrupted deploy leaves a buffer: `solana program show --buffers` / `solana program close --buffers` returns its SOL)");
  const info = await conn.getAccountInfo(programId);
  if (!info?.executable) die("deploy reported success but the program isn't executable yet — re-run in a moment");
  console.log(`✓ deployed ${programId.toBase58()}`);
}
// Each step pays a priority fee and waits for its blockhash to run out (not a fixed 30 s) before
// calling it failed. A step whose blockhash expired unconfirmed can never land, so only then is it
// re-signed on a fresh blockhash — fund_house can't go out twice.
const PRIORITY = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 });
const send = async (label, builder) => {
  const tx = await builder.preInstructions([PRIORITY]).transaction();
  tx.feePayer = authority.publicKey;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(authority);
    const sig = await conn.sendRawTransaction(tx.serialize());
    try {
      const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (r.value.err) die(`${label} failed on chain: ${JSON.stringify(r.value.err)} (${sig})`);
      console.log(`✓ ${label}  ${sig}`);
      return;
    } catch (e) {
      const st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
      if (st && !st.err) { console.log(`✓ ${label}  ${sig}`); return; }
      if (st?.err) die(`${label} failed on chain: ${JSON.stringify(st.err)} (${sig})`);
      console.log(`… ${label} didn't land (attempt ${attempt}: ${e.message}) — retrying on a fresh blockhash`);
    }
  }
  die(`${label} didn't land after 3 tries — re-run with --confirm to resume`);
};
if (!(await program.account.feedRegistry.fetchNullable(registry))) {
  await send("init_feed_registry", program.methods.initFeedRegistry().accountsStrict({
    authority: authority.publicKey, registry, systemProgram: SystemProgram.programId, program: programId, programData,
  }));
}
for (const f of feedsToSet) {
  await send(`set_feed ${f.name}`, program.methods
    .setFeed(f.asset, new PublicKey(f.feed), Array.from(Buffer.from(f.feedId, "hex")), true)
    .accountsStrict({ authority: authority.publicKey, registry }));
}
if (!(await program.account.houseBalance.fetchNullable(house))) {
  await send("init_house", program.methods.initHouse().accountsStrict({
    authority: authority.publicKey, mint: USDC, house, vaultAuthority, vaultToken,
    tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    program: programId, programData,
  }));
}
if (fundBase > 0n) {
  await send(`fund_house $${(Number(fundBase) / 1e6).toFixed(2)}`, program.methods.fundHouse(new anchor.BN(fundBase.toString())).accountsStrict({
    funder: authority.publicKey, mint: USDC, house, funderToken: authUsdc, vaultAuthority, vaultToken, tokenProgram: TOKEN_PROGRAM_ID,
  }));
}

// ---- verify ----------------------------------------------------------------------
const regAfter = await program.account.feedRegistry.fetch(registry);
for (const f of FEEDS) {
  const e = regAfter.feeds[f.asset];
  if (!(e.enabled && e.feed.toBase58() === f.feed && Buffer.from(e.feedId).toString("hex") === f.feedId)) die(`feed ${f.name} did not stick`);
}
const potAfter = await program.account.houseBalance.fetch(house);
console.log(`\n✓ PaperWheels is set up on mainnet: program ${programId.toBase58()}, 3 feeds bound, USDC pot $${(Number(potAfter.balance) / 1e6).toFixed(2)} (locked $${(Number(potAfter.locked) / 1e6).toFixed(2)})`);
