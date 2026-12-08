// PaperWheels mainnet setup: deploy the raider program (or upgrade it when the live code isn't
// raider.so), bind the three Pyth Lazer feeds, open the USDC house pot and fund it. Dry run by default (reads only, prints the plan and
// what it costs); `--confirm` sends. Every step is skipped when it is already done, so a
// re-run after a failure picks up where it stopped.
//
//   vault run -- npx tsx scripts/mainnet-setup.ts            # dry run
//   vault run -- npx tsx scripts/mainnet-setup.ts --confirm  # deploy + init + fund
//
// Env: BASE_RPC (else HELIUS_RPC_URL_5 from the vault), RAIDER_DIR (default ../onchain/raider),
// AUTHORITY_KEYPAIR (default
// ~/.config/solana/paperwheels-mainnet.json — the deployer, upgrade authority and pot
// authority), HOUSE_FUND_USD (the pot's target: only the gap to it is sent, so a re-run never
// funds twice; 0 sends nothing; default: all USDC in the authority wallet). The program keypair
// is needed only for the first deploy; an upgrade signs with the upgrade authority alone.
import { Buffer } from "node:buffer";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import type { Instruction } from "@solana/kit";
import { associatedTokenAddress, findPda } from "../src/chain/pda";
import { raiderIxs } from "../src/chain/raider-ixs";
import { decodeFeedRegistryData, decodeHouseBalanceData, type FeedRegistry } from "../src/chain/raider-accounts";

const CONFIRM = process.argv.includes("--confirm");
const HERE = dirname(fileURLToPath(import.meta.url));
const RAIDER = process.env.RAIDER_DIR || join(HERE, "../../onchain/raider"); // the Anchor workspace: .mainnet/ and target/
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
const SEAT_USD = 365.625; // one player's till: 3 rounds × the game's $5 max bet × 24.375 (seatBaseFor in src/chain/game-session.ts)

const die = (msg: string): never => { console.error(`\n✗ ${msg}`); process.exit(1); };
// RPC errors can hold bigints (web3.js 3); print them as numbers
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x));
const RPC = process.env.BASE_RPC || process.env.HELIUS_RPC_URL_5 || die("no RPC — run under `vault run --` (HELIUS_RPC_URL_5) or set BASE_RPC");
const authPath = process.env.AUTHORITY_KEYPAIR || `${process.env.HOME}/.config/solana/paperwheels-mainnet.json`;
if (!existsSync(authPath)) die(`authority keypair not found: ${authPath}`);
if (!existsSync(PROGRAM_SO)) die(`program binary not found: ${PROGRAM_SO} — run \`cargo build-sbf --features mainnet --sbf-out-dir ../../target/deploy-mainnet\` in onchain/raider/programs/raider`);

const loadKp = (p: string) => Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(p, "utf8"))));
const authority = await loadKp(authPath);
const hasProgramKeypair = existsSync(PROGRAM_KEYPAIR);
const programId = hasProgramKeypair ? (await loadKp(PROGRAM_KEYPAIR)).publicKey : new PublicKey(EXPECTED_PROGRAM_ID);
if (programId.toBase58() !== EXPECTED_PROGRAM_ID) die(`program keypair is ${programId.toBase58()}, client expects ${EXPECTED_PROGRAM_ID}`);
const so = readFileSync(PROGRAM_SO);
if (!so.includes(Buffer.from(programId.toBytes()))) die("raider.so was not built with --features mainnet (its declare_id isn't the mainnet program id)");

const conn = new Connection(RPC, { commitment: "confirmed" });
const ix = raiderIxs(programId);
const programData = findPda([programId], LOADER);
const registry = findPda(["feeds"], programId);
const house = findPda(["house2", USDC], programId);
const vaultAuthority = findPda(["vault", USDC], programId);
const vaultToken = associatedTokenAddress(USDC, vaultAuthority);
const authUsdc = associatedTokenAddress(USDC, authority.publicKey);

/** The account's decoded data; null when it doesn't exist. Dies when it isn't a `name` of this program. */
async function fetchAs<T>(pk: PublicKey, decode: (d: Uint8Array) => T | null, name: string): Promise<T | null> {
  const info = await conn.getAccountInfo(pk);
  if (!info || info.data.length === 0) return null;
  if (!info.owner.equals(programId)) die(`${name} ${pk.toBase58()} is owned by ${info.owner.toBase58()}, not ${programId.toBase58()}`);
  return decode(info.data) ?? die(`${pk.toBase58()} is not a ${name}`);
}
const fetchRegistry = () => fetchAs(registry, decodeFeedRegistryData, "FeedRegistry");
const fetchPot = () => fetchAs(house, decodeHouseBalanceData, "HouseBalance");
const feedOk = (reg: FeedRegistry | null, f: (typeof FEEDS)[number]) => {
  const e = reg?.feeds?.[f.asset];
  return !!e && e.enabled && e.feed === f.feed && Buffer.from(e.feedId).toString("hex") === f.feedId;
};

// ---- read the chain ----------------------------------------------------------
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) die("RPC is not Solana mainnet");
const sol = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(4);
const lamports = Number(await conn.getBalance(authority.publicKey));
const usdcBal = await conn.getTokenAccountBalance(authUsdc).then((r) => BigInt(r.value.amount)).catch(() => 0n);
const programInfo = await conn.getAccountInfo(programId);
const deployed = !!programInfo?.executable;
if (!deployed && !hasProgramKeypair) die(`program keypair not found: ${PROGRAM_KEYPAIR} (the first deploy needs it)`);
let upgradeAuthority: PublicKey | null = null;
// ProgramData: u32 tag(3) · u64 slot · Option<Pubkey> (1 byte tag + 32) · the code, zero-padded
// to the account's size. The live code is raider.so when its bytes match and the rest is zeros.
const isLive = (pd: { data: Uint8Array } | null) => {
  const code = pd ? Buffer.from(pd.data.subarray(45)) : Buffer.alloc(0);
  return code.length >= so.length && code.subarray(0, so.length).equals(so) && code.subarray(so.length).every((b) => b === 0);
};
let pdLamports = 0;
let needsUpgrade = false;
if (deployed) {
  const pd = await conn.getAccountInfo(programData);
  if (pd && pd.data[12] === 1) upgradeAuthority = new PublicKey(pd.data.subarray(13, 45));
  pdLamports = Number(pd?.lamports ?? 0);
  needsUpgrade = !isLive(pd);
}
const reg = deployed ? await fetchRegistry() : null;
const pot = deployed ? await fetchPot() : null;
const feedsToSet = FEEDS.filter((f) => !feedOk(reg, f));
// HOUSE_FUND_USD is the pot's target balance: send only what it is short of (re-runs top up, never double)
const fundBase = process.env.HOUSE_FUND_USD
  ? (() => { const target = BigInt(Math.round(Number(process.env.HOUSE_FUND_USD) * 1e6)); const have = pot ? pot.balance : 0n; return target > have ? target - have : 0n; })()
  : usdcBal;

// what a fresh deploy locks up: ProgramData (45-byte header + .so) and the 36-byte program
// account stay as rent; the write buffer (37 + .so) is refunded when the deploy finishes
const rent = async (n: number) => Number(await conn.getMinimumBalanceForRentExemption(n));
const deployRent = deployed ? 0 : (await rent(45 + so.length)) + (await rent(36));
const deployPeak = deployed ? 0 : deployRent + (await rent(37 + so.length));
// an upgrade writes raider.so to a buffer (refunded when it finishes) and, when raider.so is
// bigger than the live ProgramData holds, extends it (that rent stays)
const extendRent = needsUpgrade ? Math.max(0, (await rent(45 + so.length)) - pdLamports) : 0;
const upgradePeak = needsUpgrade ? (await rent(37 + so.length)) + extendRent : 0;
const TX_HEADROOM = 0.05 * LAMPORTS_PER_SOL; // deploy write txs + init/fund fees + the pot's ATA/PDA rent
const solNeeded = deployPeak + upgradePeak + TX_HEADROOM;

console.log(`PaperWheels mainnet setup — ${CONFIRM ? "CONFIRM (sending)" : "dry run (nothing is sent)"}`);
console.log(`  program      ${programId.toBase58()}  ${deployed ? (needsUpgrade ? "deployed, live code is not raider.so" : "deployed, live code is raider.so") : "not deployed"}${upgradeAuthority ? ` · upgrade authority ${upgradeAuthority.toBase58()}` : ""}`);
console.log(`  authority    ${authority.publicKey.toBase58()}  ${sol(lamports)} SOL · $${(Number(usdcBal) / 1e6).toFixed(2)} USDC`);
console.log(`  feed registry ${registry.toBase58()}  ${reg ? `exists, ${3 - feedsToSet.length}/3 feeds set` : "missing"}`);
console.log(`  USDC pot     ${house.toBase58()}  ${pot ? `balance $${(Number(pot.balance) / 1e6).toFixed(2)} · locked $${(Number(pot.locked) / 1e6).toFixed(2)}` : "missing"}`);
if (deployed && upgradeAuthority && !upgradeAuthority.equals(authority.publicKey))
  die(`the program's upgrade authority is ${upgradeAuthority.toBase58()}, not this authority — init_house/init_feed_registry would fail`);
if (reg && reg.authority !== authority.publicKey.toBase58()) die(`feed registry authority is ${reg.authority}, not this authority`);

const steps: string[] = [];
if (!deployed) steps.push(`deploy raider.so (${(so.length / 1024).toFixed(0)} KB): ${sol(deployRent)} SOL stays as rent, ${sol(deployPeak)} SOL needed during the deploy`);
if (needsUpgrade) steps.push(`upgrade to raider.so (${(so.length / 1024).toFixed(0)} KB): ${sol(upgradePeak)} SOL needed during the upgrade, ${sol(extendRent)} SOL of it stays as rent`);
if (!reg) steps.push("init_feed_registry");
for (const f of feedsToSet) steps.push(`set_feed ${f.name} → ${f.feed}`);
if (!pot) steps.push("init_house (USDC pot + vault)");
if (fundBase > 0n) steps.push(`fund_house $${(Number(fundBase) / 1e6).toFixed(2)} USDC — covers ${Math.floor((Number(fundBase) + Number(pot?.balance ?? 0n)) / 1e6 / SEAT_USD)} seats (players at once) with what the pot holds`);
console.log(`\nSteps:\n${steps.length ? steps.map((s, i) => `  ${i + 1}. ${s}`).join("\n") : "  nothing to do"}`);

const short: string[] = [];
if (lamports < solNeeded) short.push(`send ${sol(solNeeded - lamports)} more SOL to ${authority.publicKey.toBase58()} (needs ~${sol(solNeeded)})`);
if (fundBase > usdcBal) short.push(`send $${(Number(fundBase - usdcBal) / 1e6).toFixed(2)} more USDC to ${authority.publicKey.toBase58()}`);
if (fundBase === 0n && !pot) short.push(`no USDC to fund the pot — send USDC to ${authority.publicKey.toBase58()} (each $${SEAT_USD} seats one more player at once)`);
if (short.length) console.log(`\nBefore --confirm:\n${short.map((s) => `  • ${s}`).join("\n")}`);
if (!CONFIRM) { console.log("\nDry run only. Re-run with --confirm to send."); process.exit(0); }
if (lamports < solNeeded) die("not enough SOL — see above");
if (fundBase > usdcBal) die("not enough USDC — see above");

// ---- send ----------------------------------------------------------------------
// A read after a send must not end the run on a network blip ("fetch failed", a 429): the send
// already happened, so look again a few times before giving up.
async function readAgain<T>(label: string, read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (e) {
      if (attempt >= 6) return die(`${label}: ${(e as Error).message} — re-run (without --confirm first) to see where it stands`);
      console.log(`… ${label} failed (${(e as Error).message}), looking again`);
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
}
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
  const info = await readAgain("reading the deployed program", () => conn.getAccountInfo(programId));
  if (!info?.executable) die("deploy reported success but the program isn't executable yet — re-run in a moment");
  console.log(`✓ deployed ${programId.toBase58()}`);
}
if (needsUpgrade) {
  console.log("\n→ upgrading (solana program deploy)…");
  const r = spawnSync("solana", [
    "program", "deploy", PROGRAM_SO,
    "--program-id", programId.toBase58(),
    "--keypair", authPath,
    "--upgrade-authority", authPath,
    "--url", RPC,
    "--with-compute-unit-price", "100000",
    "--max-sign-attempts", "50",
    "--use-rpc",
  ], { stdio: "inherit" });
  if (r.status !== 0) die("upgrade failed — re-run with --confirm to resume (an interrupted upgrade leaves a buffer: `solana program show --buffers` / `solana program close --buffers` returns its SOL)");
  if (!isLive(await readAgain("reading the upgraded program", () => conn.getAccountInfo(programData)))) die("upgrade reported success but the live code isn't raider.so yet — re-run in a moment");
  console.log(`✓ upgraded ${programId.toBase58()} to raider.so`);
}
// Each step pays a priority fee and waits for its blockhash to run out (not a fixed 30 s) before
// calling it failed. A step whose blockhash expired unconfirmed can never land, so only then is it
// re-signed on a fresh blockhash — fund_house can't go out twice.
const PRIORITY = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 });
const send = async (label: string, ixP: Promise<Instruction>, { admin = false } = {}) => {
  const built = await ixP;
  // init_feed_registry / init_house check the caller is the upgrade authority through the
  // program and its ProgramData account; the builder fills both in, so make sure they're ours
  const has = (pk: PublicKey) => built.accounts?.some((m) => m.address === pk.toBase58());
  if (admin && !(has(programId) && has(programData))) die(`${label}: the instruction doesn't carry ${programId.toBase58()} and its ProgramData ${programData.toBase58()}`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: authority.publicKey, blockhash, lastValidBlockHeight }).add(PRIORITY, built);
    await tx.sign(authority);
    const sig = await conn.sendRawTransaction(await tx.serialize());
    try {
      const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (r.value.err) die(`${label} failed on chain: ${json(r.value.err)} (${sig})`);
      console.log(`✓ ${label}  ${sig}`);
      return;
    } catch (e) {
      const st = (await readAgain(`${label} status`, () => conn.getSignatureStatuses([sig], { searchTransactionHistory: true }))).value[0];
      if (st && !st.err) { console.log(`✓ ${label}  ${sig}`); return; }
      if (st?.err) die(`${label} failed on chain: ${json(st.err)} (${sig})`);
      console.log(`… ${label} didn't land (attempt ${attempt}: ${(e as Error).message}) — retrying on a fresh blockhash`);
    }
  }
  die(`${label} didn't land after 3 tries — re-run with --confirm to resume`);
};
if (!(await fetchRegistry())) {
  await send("init_feed_registry", ix.initFeedRegistry({ authority: authority.publicKey, registry }), { admin: true });
}
for (const f of feedsToSet) {
  await send(`set_feed ${f.name}`, ix.setFeed({ authority: authority.publicKey, registry }, { asset: f.asset, feed: new PublicKey(f.feed), feedId: Buffer.from(f.feedId, "hex"), enabled: true }));
}
if (!(await fetchPot())) {
  await send("init_house", ix.initHouse({ authority: authority.publicKey, mint: USDC, house, vaultAuthority, vaultToken }), { admin: true });
}
if (fundBase > 0n) {
  await send(`fund_house $${(Number(fundBase) / 1e6).toFixed(2)}`, ix.fundHouse({ funder: authority.publicKey, mint: USDC, house, funderToken: authUsdc, vaultAuthority, vaultToken }, fundBase));
}

// ---- verify ----------------------------------------------------------------------
const regAfter = await fetchRegistry();
for (const f of FEEDS) if (!feedOk(regAfter, f)) die(`feed ${f.name} did not stick`);
const potAfter = (await fetchPot()) ?? die("the USDC pot is missing after init_house");
console.log(`\n✓ PaperWheels is set up on mainnet: program ${programId.toBase58()}, 3 feeds bound, USDC pot $${(Number(potAfter.balance) / 1e6).toFixed(2)} (locked $${(Number(potAfter.locked) / 1e6).toFixed(2)})`);
