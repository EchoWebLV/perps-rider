import { Buffer } from "buffer";
import type { SolanaWalletPort } from "../core/solana-wallet";
import type { GameSession } from "../chain/game-session";
import { ACTIVE_STAKE_CURRENCY, unitsToBase, type StakeCurrency, type StakeCurrencyKey } from "../core/stake-currency";

/**
 * The game's side of the native app bridge (contract: mobile/BRIDGE.md). Inside the Android app
 * the page gets `window.PaperWheelsNative.postMessage(json)` (addWebMessageListener, locked to
 * https://appassets.androidplatform.net) and the app answers through
 * `window.__pwNative.receive(json)`. Outside the app every export here is inert, so the web
 * build behaves exactly as before.
 */

export type HapticKind = "tap" | "light" | "medium" | "heavy" | "success" | "warning" | "error";
export type RaceOutcome = "win" | "loss" | "liquidated" | "bail";
export type NativeOp = "connect" | "reconnect" | "disconnect" | "signMessage" | "signTransaction";

/** game → app */
export type NativeOutbound =
  | { t: "ready" }
  | { t: "req"; id: number; op: NativeOp; data?: string }
  | { t: "open"; screen: "menu" | "wallet" }
  | { t: "haptic"; kind: HapticKind }
  | { t: "race"; state: "start"; asset?: string; lev?: number; stake?: number }
  | { t: "race"; state: "end"; outcome: RaceOutcome; pnl: number; asset?: string }
  | { t: "balance"; amount: number; play: number; currency: StakeCurrencyKey }
  | { t: "back"; handled: boolean }
  | { t: "withdrawn"; id: number; ok: true }
  | { t: "withdrawn"; id: number; ok: false; error: string };

/** app → game */
export type NativeInbound =
  | { t: "res"; id: number; ok: true; value: unknown }
  | { t: "res"; id: number; ok: false; error?: string }
  | { t: "wallet"; address: string | null }
  | { t: "refresh" }
  | { t: "prefs"; sound: boolean }
  | { t: "back" }
  | { t: "show"; screen: NativeScreen }
  | { t: "withdraw"; id: number };

/** The game's own screens the app's menu can open (the ☰ in the app opens the app's menu). */
export type NativeScreen = "worlds" | "history" | "driver-name" | "access-code";
export type NativeEvent = "wallet" | "refresh" | "prefs" | "back" | "show"; // `withdraw` has its own onNativeWithdraw
type InboundOf<T extends NativeEvent> = Extract<NativeInbound, { t: T }>;
/** A `back` listener returns true when it closed something; the others' return is ignored. */
type Listener<T extends NativeEvent> = (msg: InboundOf<T>) => boolean | void;

interface NativeHost { postMessage(json: string): void }
const host = () => (globalThis as { PaperWheelsNative?: NativeHost }).PaperWheelsNative;

export function isNativeShell(): boolean {
  return typeof host()?.postMessage === "function";
}

/** Send one message to the app; a no-op outside the shell. */
export function postNative(msg: NativeOutbound): void {
  const h = host();
  if (typeof h?.postMessage !== "function") return;
  h.postMessage(JSON.stringify(msg));
}

const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let nextId = 1;
const listeners: { [T in NativeEvent]: Listener<T>[] } = { wallet: [], refresh: [], prefs: [], back: [], show: [] };
let installed = false;
// The game key's address as last told by the app (connect / reconnect / a `wallet` message).
let gameKey: string | null = null;

/** Ask the app for something; settles on its `{t:"res"}`. No timeout: a connect or a signature
 *  can sit on a native sheet for as long as the player takes. A page teardown rejects them all. */
export function nativeRequest<T = unknown>(op: NativeOp, data?: string): Promise<T> {
  if (!isNativeShell()) return Promise.reject(new Error("native_shell_missing"));
  installNativeBridge(); // the answer arrives through __pwNative.receive
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    try {
      postNative(data === undefined ? { t: "req", id, op } : { t: "req", id, op, data });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** Subscribe to an app message; returns the unsubscribe. */
export function onNative<T extends NativeEvent>(type: T, fn: Listener<T>): () => void {
  const list = listeners[type] as Listener<T>[];
  list.push(fn);
  return () => {
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
}

/** Calls `type`'s listeners in the order they came; true once one handled it. `back` stops there,
 *  so one press closes one thing: an open overlay (registered first) before the game's own back. */
function notify<T extends NativeEvent>(type: T, msg: InboundOf<T>): boolean {
  let any = false;
  for (const fn of (listeners[type] as Listener<T>[]).slice()) {
    let handled = false;
    try { handled = fn(msg) === true; } catch (error) { console.error(`[native] ${type} listener failed`, error); }
    if (handled && type === "back") return true;
    any ||= handled;
  }
  return any;
}

function receive(json: string): void {
  let msg: NativeInbound;
  try { msg = (typeof json === "string" ? JSON.parse(json) : json) as NativeInbound; } catch { return; }
  if (!msg || typeof msg !== "object") return;
  switch (msg.t) {
    case "res": {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.value);
      else p.reject(new Error(msg.error || "native_request_failed"));
      return;
    }
    case "wallet": {
      const address = msg.address || null;
      if (address === gameKey) return; // the app re-announcing the key we already have
      gameKey = address;
      notify("wallet", { t: "wallet", address });
      return;
    }
    case "back":
      postNative({ t: "back", handled: notify("back", msg) });
      return;
    case "withdraw":
      void answerWithdraw(msg.id);
      return;
    case "refresh":
    case "prefs":
    case "show":
      notify(msg.t, msg);
      return;
  }
}

let withdrawRun: (() => Promise<void>) | null = null;
let withdrawing: Promise<void> | null = null;

/** Who runs the app's `{t:"withdraw"}` (the game's own cash-out); the last one set wins. */
export function onNativeWithdraw(run: () => Promise<void>): void {
  withdrawRun = run;
}

async function answerWithdraw(id: number): Promise<void> {
  try {
    if (!withdrawRun) throw new Error("withdraw_unavailable");
    // one cash-out at a time: a second ask while one is in flight waits on that same one
    withdrawing ??= withdrawRun().finally(() => { withdrawing = null; });
    await withdrawing;
    postNative({ t: "withdrawn", id, ok: true });
  } catch (error) {
    postNative({ t: "withdrawn", id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

/** The wallet panel's Cash out, for the app's wallet sheet: undelegate the ER session if one is
 *  live, then withdraw the play balance to the game key. Never while a round holds the stake. */
export async function nativeCashOut(game: {
  /** a round is live, opening or settling */
  racing(): boolean;
  signedIn(): boolean;
  session: Pick<GameSession, "balance" | "delegated" | "endSession" | "withdraw">;
  /** re-render the chip once the money moved */
  synced(): void;
}): Promise<void> {
  if (game.racing()) throw new Error("Finish the race first");
  if (!game.signedIn() || game.session.balance() <= 0n) return; // nothing at the table: no tx
  if (game.session.delegated()) await game.session.endSession();
  await game.session.withdraw();
  game.synced();
}

/** Expose `window.__pwNative`, wire Android back to the game's overlays, and tell the app the
 *  game is listening. Idempotent; a no-op outside the shell. */
export function installNativeBridge(): void {
  if (installed || !isNativeShell()) return;
  installed = true;
  (globalThis as { __pwNative?: { receive(json: string): void } }).__pwNative = { receive };
  // a navigation away will never deliver the answers — free whoever is awaiting them
  globalThis.addEventListener?.("pagehide", () => {
    const error = new Error("native_page_hidden");
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  });
  onNative("back", () => dismissTopOverlay());
  postNative({ t: "ready" });
}

/** Android back → Escape: every game overlay that can be closed (menu/garage, wallet, upgrades,
 *  crates, how-to, trade history) already closes on Escape. Whether one did is read off the DOM:
 *  closing always hides or removes something, and the dispatch runs synchronously, so the
 *  records taken right after it are exactly the Escape's own changes. */
export function dismissTopOverlay(doc: Document = document): boolean {
  const seen = new MutationObserver(() => {});
  seen.observe(doc.documentElement, { subtree: true, childList: true, attributes: true });
  doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  const changed = seen.takeRecords().length > 0;
  seen.disconnect();
  return changed;
}

/** The game key, held by the app: connect/sign go over the bridge, so race moves never open the
 *  phone wallet. "web-standard" like the other in-page signers (dev keypair, Privy): the page
 *  needs no user gesture to sign, unlike the mobile-wallet-adapter intent flow. */
export function createNativeWalletPort(): SolanaWalletPort {
  return {
    kind: "web-standard",
    async connect() {
      const value = await nativeRequest<{ address?: string } | null>("connect");
      if (!value?.address) throw new Error("native_connect_failed");
      gameKey = value.address;
      return { address: value.address, label: "PaperWheels" };
    },
    async reconnect() {
      const value = await nativeRequest<{ address?: string } | null>("reconnect");
      gameKey = value?.address || null;
      return gameKey ? { address: gameKey } : null;
    },
    async disconnect() {
      await nativeRequest("disconnect");
      gameKey = null;
    },
    currentAddress() {
      return gameKey;
    },
    async signMessage(message: Uint8Array) {
      const signature = await nativeRequest<string>("signMessage", Buffer.from(message).toString("base64"));
      if (typeof signature !== "string") throw new Error("native_sign_message_failed");
      return new Uint8Array(Buffer.from(signature, "base64"));
    },
    async signTransaction(txBase64: string) {
      const signed = await nativeRequest<string>("signTransaction", txBase64);
      if (typeof signed !== "string") throw new Error("native_sign_transaction_failed");
      return signed;
    },
  };
}

export function nativeHaptic(kind: HapticKind): void {
  postNative({ t: "haptic", kind });
}

/** One buzz for both builds: the app's haptic in the shell, the page's vibrate pattern elsewhere. */
export function buzz(kind: HapticKind, pattern: VibratePattern): void {
  if (isNativeShell()) nativeHaptic(kind);
  else globalThis.navigator?.vibrate?.(pattern);
}

let lastBalance = "";
/** The chip's balance and its at-table (play) part, both in display units (cents / centi-SOL) as
 *  main.ts holds them; posted in stake units (USDC dollars or SOL), only when either changes. */
export function nativeBalance(units: number, playUnits: number, currency: StakeCurrency = ACTIVE_STAKE_CURRENCY): void {
  if (!isNativeShell()) return;
  const whole = (u: number) => unitsToBase(u, currency) / 10 ** currency.decimals;
  const amount = whole(units), play = whole(playUnits);
  const key = `${amount} ${play} ${currency.key}`;
  if (key === lastBalance) return;
  lastBalance = key;
  postNative({ t: "balance", amount, play, currency: currency.key });
}

/** On-chain outcome (0 cashout · 1 cap · 2 liq · 3 time) → the app's word. A cash-out is the
 *  player's BAIL (or an auto-exit); cap and time ran the round out, so the pnl's sign decides. */
export function raceOutcome(outcome: number, pnl: number): RaceOutcome {
  if (outcome === 2) return "liquidated";
  if (outcome === 0) return "bail";
  return pnl > 0 ? "win" : "loss";
}

// the open round's stake, kept for the pnl at settle (SettledInfo carries only the payout)
let raceOpen: { asset: string; stakeBase: number } | null = null;

export function nativeRaceStart(
  race: { asset: string; lev: number; stakeBase: number },
  currency: StakeCurrency = ACTIVE_STAKE_CURRENCY,
): void {
  if (!isNativeShell()) return;
  raceOpen = { asset: race.asset, stakeBase: race.stakeBase };
  postNative({ t: "race", state: "start", asset: race.asset, lev: race.lev, stake: race.stakeBase / 10 ** currency.decimals });
}

/** pnl = payout − stake in stake units (USDC dollars or SOL). A round this page didn't open (a
 *  restored one) has no known stake, so it posts no end — every end pairs with a start. */
export function nativeRaceEnd(
  settled: { outcome: number; payout: bigint },
  currency: StakeCurrency = ACTIVE_STAKE_CURRENCY,
): void {
  if (!isNativeShell() || !raceOpen) return;
  const { asset, stakeBase } = raceOpen;
  raceOpen = null;
  const pnl = (Number(settled.payout) - stakeBase) / 10 ** currency.decimals;
  postNative({ t: "race", state: "end", outcome: raceOutcome(settled.outcome, pnl), pnl, asset });
}
