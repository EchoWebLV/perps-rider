import { Connection, PublicKey } from "@solana/web3.js";
import type { PresenceHighway, PresencePlayer } from "../core/presence";
import { CHAIN } from "./config";
import { findPda } from "./pda";
import { decodeRoundData } from "./raider-accounts";

export interface HighwayRoundRecord {
  owner: string;
  feed: string;
  status: number;
  deadlineTs: number;
  dir: number;
  lev: number;
}

export type HighwayRoundReader = (roundPda: string) => Promise<HighwayRoundRecord | null>;

export function selectRemoteHighwayPlayers(
  players: PresencePlayer[],
  ownWallet: string,
  asset: PresenceHighway["asset"],
): PresencePlayer[] {
  return players.filter((player) =>
    player.highway?.asset === asset && player.highway.wallet !== ownWallet,
  );
}

export function deriveHighwayRoundPda(wallet: string): string | null {
  try {
    return findPda(["round", new PublicKey(wallet)], CHAIN.PROGRAM_ID).toBase58();
  } catch {
    return null;
  }
}

export async function verifyHighwayPresence(
  advertised: PresenceHighway,
  readRound: HighwayRoundReader,
): Promise<PresenceHighway | null> {
  const expectedRound = deriveHighwayRoundPda(advertised.wallet);
  if (expectedRound === null || expectedRound !== advertised.roundPda) return null;

  let round: HighwayRoundRecord | null;
  try {
    round = await readRound(advertised.roundPda);
  } catch {
    return null;
  }
  if (round === null) return null;
  if (round.owner !== advertised.wallet) return null;
  if (round.feed !== CHAIN.FEEDS[advertised.asset].toBase58()) return null;
  if (round.status !== 1 || round.deadlineTs >= 0) return null;
  if (round.dir !== advertised.dir || round.lev !== advertised.lev) return null;
  return advertised;
}

export function createHighwayRoundReader(
  connection = new Connection(CHAIN.ER_RPC, { commitment: "confirmed" }),
): HighwayRoundReader {
  return async (roundPda) => {
    let key: PublicKey;
    try { key = new PublicKey(roundPda); } catch { return null; }
    const account = await connection.getAccountInfo(key, "confirmed");
    if (!account || !account.owner.equals(CHAIN.PROGRAM_ID)) return null;
    // Anchor's coder threw on bytes that aren't a Round; the reader's caller treats a throw as "not verified"
    const decoded = decodeRoundData(account.data);
    if (!decoded) throw new Error(`Round ${roundPda}: account data is not a Round`);
    return {
      owner: decoded.owner,
      feed: decoded.feed,
      status: Number(decoded.status),
      deadlineTs: Number(decoded.deadlineTs),
      dir: Number(decoded.dir),
      lev: Number(decoded.lev),
    };
  };
}
