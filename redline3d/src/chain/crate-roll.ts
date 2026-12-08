// crate-roll.ts — client for the crate_roll VRF consumer program: send request_roll with the
// session wallet, then poll the RollSlot PDA until MagicBlock's oracle fulfills OUR nonce.
// Pure orchestration is factored behind CrateRollIo so the poll/nonce/timeout logic is unit-testable;
// makeCrateRollIo binds the real program through the generated Kit client (raider-ixs.ts).
import { Connection, Transaction } from "@solana/web3.js";
import { CHAIN } from "./config";
import type { TxWallet } from "./tx-wallet";
import { bytesToDraws } from "../core/vrf-draws";
import { findPda } from "./pda";
import { crateRollIxs } from "./raider-ixs";
import { decodeRollSlotData } from "./raider-accounts";

export interface RollSlotState { nonce: number; fulfilled: boolean; randomness: Uint8Array; }
export interface CrateRollIo {
  /** current on-chain slot state, or null if the PDA doesn't exist yet */
  fetchSlot(): Promise<RollSlotState | null>;
  /** send + confirm the request_roll tx (signed by the session wallet) */
  request(): Promise<void>;
  sleep(ms: number): Promise<void>;
  now?(): number;
}

export function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One VRF request; returns the fulfilled 32-byte randomness. */
export function requestCrateRandomness(io: CrateRollIo, opts: { timeoutMs?: number; pollMs?: number } = {}) {
  const timeoutMs = opts.timeoutMs ?? 10_000, pollMs = opts.pollMs ?? 500;
  const now = io.now ?? Date.now;
  return async (): Promise<Uint8Array> => {
    const before = await io.fetchSlot();
    const expect = (before?.nonce ?? 0) + 1;
    await io.request();
    const t0 = now();
    for (;;) {
      const s = await io.fetchSlot();
      if (s && s.fulfilled && s.nonce === expect) return s.randomness;
      if (now() - t0 > timeoutMs) throw new Error("vrf_timeout");
      await io.sleep(pollMs);
    }
  };
}

/** Returns a draws(n) function: one VRF request per call, resolved to n uniform [0,1) draws. */
export function createCrateRollDraws(io: CrateRollIo, opts: { timeoutMs?: number; pollMs?: number } = {}) {
  const roll = requestCrateRandomness(io, opts);
  return async (n: number): Promise<number[]> => bytesToDraws(await roll(), n);
}

/** VRF request that also returns the raw bytes (for the server-verified open). */
export function createCrateRoll(io: CrateRollIo, opts: { timeoutMs?: number; pollMs?: number } = {}) {
  const roll = requestCrateRandomness(io, opts);
  return async (n = 4): Promise<{ draws: number[]; bytesHex: string }> => {
    const bytes = await roll();
    return { draws: bytesToDraws(bytes, n), bytesHex: bytesToHex(bytes) };
  };
}

/** Real io against devnet via the session wallet. */
export function makeCrateRollIo(wallet: TxWallet): CrateRollIo {
  const conn = new Connection(CHAIN.BASE_RPC, { commitment: "confirmed" });
  const rollSlot = findPda(["roll", wallet.publicKey], CHAIN.CRATE_ROLL_PROGRAM_ID);
  const ixs = crateRollIxs(CHAIN.CRATE_ROLL_PROGRAM_ID);
  return {
    async fetchSlot() {
      const info = await conn.getAccountInfo(rollSlot);
      if (!info || info.data.length === 0) return null;
      const s = decodeRollSlotData(info.data);
      if (!s) throw new Error(`RollSlot ${rollSlot.toBase58()}: account data is not a RollSlot`);
      return { nonce: Number(s.nonce), fulfilled: s.fulfilled, randomness: new Uint8Array(s.randomness) };
    },
    // what Anchor's .rpc() did: preflight at "confirmed", then confirm by blockhash expiry
    async request() {
      const [ix, latest] = await Promise.all([ixs.requestRoll(wallet.publicKey), conn.getLatestBlockhash("confirmed")]);
      const tx = new Transaction({ feePayer: wallet.publicKey, ...latest }).add(ix);
      const signed = await wallet.signTransaction(tx);
      const signature = await conn.sendRawTransaction(await signed.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
      const { value } = await conn.confirmTransaction({ signature, ...latest }, "confirmed");
      if (value.err) throw new Error(`request_roll ${signature} failed: ${JSON.stringify(value.err, (_k, v) => typeof v === "bigint" ? Number(v) : v)}`);
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}
