// The app's game key and its RPC connection, one of each.
import * as SecureStore from "expo-secure-store";
import { Connection } from "@solana/web3.js";
import { CLUSTER, RPC } from "../config";
import { set } from "../store";
import { gameKeys } from "./gamekey";

export const keys = gameKeys(SecureStore, CLUSTER);
export const conn = new Connection(RPC, "confirmed");
/** Mainnet, whatever the game's cluster: Seeker Genesis Tokens live there (sgt.js). */
export const mainnetConn = CLUSTER === "mainnet" ? conn : new Connection("https://api.mainnet-beta.solana.com", "confirmed");

/** Loads the saved game key into the store; null when there is none yet. */
export async function loadGameKey() {
  const kp = await keys.load().catch(() => null);
  set({ game: kp?.publicKey.toBase58() ?? null });
  return kp;
}

/** The game key, made now if there is none. */
export async function ensureGameKey() {
  const kp = await keys.create();
  set({ game: kp.publicKey.toBase58() });
  return kp;
}
