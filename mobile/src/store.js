// The app's state, one zustand store (vanilla, so plain modules read and set it too).
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";

export const store = createStore(() => ({
  /** the phone wallet's address (MWA), base58; null when none is connected */
  phone: null,
  /** the game key's address, base58; null until it's made */
  game: null,
  /** the game key's balances on chain, base units as bigint; null until read */
  gameSol: null,
  gameUsdc: null,
  /** the phone wallet's, the same way */
  phoneSol: null,
  phoneUsdc: null,
  phoneSkr: null,
  /** the game's balance chip: { amount, currency } (BRIDGE.md `balance`) */
  chip: null,
  /** the open sheet: null | "welcome" | "wallet" | "menu" */
  sheet: null,
  /** the game booted (BRIDGE.md `ready`) */
  ready: false,
  /** a round is running */
  racing: false,
  /** the last round's end, for sharing: { outcome, pnl, asset, at } */
  result: null,
  /** the phone wallet's Seeker Genesis Token: { mint, member } | null (sgt.js) */
  sgt: null,
  /** saved settings (prefs.js) */
  prefs: { sound: true, haptics: true, reminder: false, welcomed: false },
}));

export const useApp = (pick) => useStore(store, pick);
export const set = (patch) => store.setState(patch);
