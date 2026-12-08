// Operator setup for the gated devnet suites (*.devnet.test.ts): a funder keypair, a fresh test
// mint, token accounts, a funded house. Test-only (node:fs); the game never imports it.
// Replaces the Anchor provider / spl-token helpers those suites used before web3.js 3.
import { readFileSync } from "node:fs";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createNoopSigner, type Instruction } from "@solana/kit";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { CHAIN } from "./config";
import { associatedTokenAddress, findPda } from "./pda";
import { raiderIxs } from "./raider-ixs";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const signer = (k: PublicKey) => createNoopSigner(k.toBase58());

export const devnetConn = () => new Connection(process.env.BASE_RPC || "https://api.devnet.solana.com", { commitment: "confirmed" });

/** The operator wallet: ANCHOR_WALLET, else ~/.config/solana/lazer-probe.json (solana-keygen JSON). */
export async function loadFunder(): Promise<Keypair> {
  const path = process.env.ANCHOR_WALLET || `${process.env.HOME}/.config/solana/lazer-probe.json`;
  return Keypair.fromSecretKey(new Uint8Array(JSON.parse(readFileSync(path, "utf8"))));
}

/** Sign with `signers` (the first pays), send without preflight, poll until confirmed. Throws the tx error. */
export async function sendIxs(conn: Connection, ixs: Array<Instruction | TransactionInstruction>, signers: Keypair[]): Promise<string> {
  const tx = new Transaction({ feePayer: signers[0].publicKey, ...(await conn.getLatestBlockhash("confirmed")) }).add(...ixs);
  await tx.sign(...signers);
  const sig = await conn.sendRawTransaction(await tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 60; i++) {
    // a failed status read (a public-RPC 429) says nothing about the tx: look again
    const status = await conn.getSignatureStatuses([sig]).then((r) => r.value[0], () => null);
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
      if (status.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(status.err, (_k, v) => (typeof v === "bigint" ? Number(v) : v))}`);
      return sig;
    }
    await sleep(1000);
  }
  throw new Error(`tx ${sig} not confirmed within 60s`);
}

export async function transferSol(conn: Connection, from: Keypair, to: PublicKey, lamports: number | bigint): Promise<void> {
  await sendIxs(conn, [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports })], [from]);
}

/** A fresh SPL mint with `authority` as mint authority and no freeze authority. */
export async function createTestMint(conn: Connection, authority: Keypair, decimals: number): Promise<PublicKey> {
  const mint = await Keypair.generate();
  const space = getMintSize();
  const lamports = await conn.getMinimumBalanceForRentExemption(space);
  await sendIxs(conn, [
    SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: mint.publicKey, lamports, space, programId: new PublicKey(TOKEN_PROGRAM_ADDRESS) }),
    getInitializeMint2Instruction({ mint: mint.publicKey, decimals, mintAuthority: authority.publicKey, freezeAuthority: null }),
  ], [authority, mint]);
  return mint.publicKey;
}

/** The owner's associated token account for `mint`, created (idempotently) by `payer`. */
export async function ensureAta(conn: Connection, payer: Keypair, mint: PublicKey, owner: PublicKey): Promise<PublicKey> {
  const ata = associatedTokenAddress(mint, owner);
  await sendIxs(conn, [getCreateAssociatedTokenIdempotentInstruction({ payer: signer(payer.publicKey), ata, owner, mint })], [payer]);
  return ata;
}

export async function mintTo(conn: Connection, authority: Keypair, mint: PublicKey, token: PublicKey, amount: number | bigint): Promise<void> {
  await sendIxs(conn, [getMintToInstruction({ mint, token, mintAuthority: signer(authority.publicKey), amount: BigInt(amount) })], [authority]);
}

/** init_house + fund_house for `mint` under the build's raider program; returns the pot PDAs. */
export async function initFundedHouse(conn: Connection, funder: Keypair, mint: PublicKey, amount: number | bigint) {
  const ix = raiderIxs(CHAIN.PROGRAM_ID);
  const house = findPda(["house2", mint], CHAIN.PROGRAM_ID);
  const vaultAuthority = findPda(["vault", mint], CHAIN.PROGRAM_ID);
  const vaultToken = associatedTokenAddress(mint, vaultAuthority);
  await sendIxs(conn, [await ix.initHouse({ authority: funder.publicKey, mint, house, vaultAuthority, vaultToken })], [funder]);
  const funderToken = await ensureAta(conn, funder, mint, funder.publicKey);
  await mintTo(conn, funder, mint, funderToken, amount);
  await sendIxs(conn, [await ix.fundHouse({ funder: funder.publicKey, mint, house, funderToken, vaultAuthority, vaultToken }, amount)], [funder]);
  return { house, vaultAuthority, vaultToken };
}

/** A fresh player keypair holding `sol` lamports and `tokens` of `mint`. */
export async function fundedPlayer(conn: Connection, funder: Keypair, mint: PublicKey | null, lamports: number, tokens = 0): Promise<Keypair> {
  const player = await Keypair.generate();
  await transferSol(conn, funder, player.publicKey, lamports);
  if (mint && tokens > 0) {
    const ata = await ensureAta(conn, funder, mint, player.publicKey);
    await mintTo(conn, funder, mint, ata, tokens);
  }
  return player;
}
