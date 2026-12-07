import * as anchor from "@coral-xyz/anchor";
import { Connection, PublicKey, Transaction, ComputeBudgetProgram, SystemProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { CHAIN, deriveFeedRegistry } from "./config";
import { wsolAta, buildWrapIxs, buildUnwrapIxs } from "./wsol";
import { watchAccounts } from "../core/account-watch";
import { awaitFill, checkFill, hasPosition, isLive, isPending, PENDING_TIMEOUT_SLOTS, STATUS_PENDING_ACTION, STATUS_PENDING_OPEN, type FillWaitDeps } from "./fill-wait";
import idlJson from "./idl/raider.json";
import { idlForProgram } from "./idl-for-program";
import type { Raider } from "./idl/raider";
import type { AnchorWalletLike } from "./anchor-wallet";

const { BN } = anchor;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Confirm gaps: an ER slot is 50 ms, an L1 slot ~400 ms. Past CONFIRM_FAST_MS a tx that hasn't
 *  landed is a slow one, so the poll drops to once a second until the timeout. */
export const ER_CONFIRM_GAP_MS = 50;
export const L1_CONFIRM_GAP_MS = 250;
const CONFIRM_FAST_MS = 3_000;
const ER_SLOT_MS = 50;

/** Poll getSignatureStatuses until the tx is confirmed (or finalized) and return the slot it
 *  landed in. Throws the tx's own error if it landed and failed, or after `timeoutMs` if it
 *  never confirmed. */
export async function confirmSignature(
  conn: Pick<Connection, "getSignatureStatuses">,
  sig: string,
  opts: { gapMs: number; timeoutMs?: number },
): Promise<number> {
  const start = Date.now();
  const timeoutMs = opts.timeoutMs ?? 60_000;
  for (;;) {
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      if (st.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
      return st.slot;
    }
    const age = Date.now() - start;
    if (age >= timeoutMs) throw new Error(`tx ${sig} not confirmed within ${Math.round(timeoutMs / 1000)}s`);
    await sleep(age < CONFIRM_FAST_MS ? opts.gapMs : 1000);
  }
}

/** The feed every settle path must pass (it must equal the feed `open` recorded on the round).
 *  `open` sets it; otherwise it is read from the round once, then served from memory. */
export function createFeedCache(read: () => Promise<PublicKey>) {
  let cached: PublicKey | null = null;
  return {
    async get(): Promise<PublicKey> { return (cached ??= await read()); },
    set(feed: PublicKey) { cached = feed; },
    clear() { cached = null; },
  };
}

/** Wait for every key to be owned by `target` (delegate → delegation program, undelegate /
 *  release → raider). One getMultipleAccountsInfo per look; a missing account isn't there yet. */
export async function waitForOwners(
  conn: Pick<Connection, "getMultipleAccountsInfo">,
  keys: PublicKey[],
  target: PublicKey,
  label: string,
  opts: { gapMs: number; timeoutMs: number },
): Promise<void> {
  const start = Date.now();
  for (;;) {
    const infos = await conn.getMultipleAccountsInfo(keys);
    if (infos.every((info) => info && info.owner.equals(target))) return;
    if (Date.now() - start >= opts.timeoutMs) break;
    await sleep(opts.gapMs);
  }
  throw new Error(`${label}: PDAs did not reach owner ${target.toBase58()} in time`);
}

export interface RaiderPdas { player: PublicKey; master: PublicKey; till: PublicKey; round: PublicKey; vaultAuthority: PublicKey; vaultToken: PublicKey; }

/** Derive the raider PDAs + the vault ATA for an owner+mint (matches lib.rs seeds).
 *  `master` = singleton bankroll `[house, mint]`; `till` = per-session `[house, mint, owner]`. */
export function deriveRaiderPdas(programId: PublicKey, owner: PublicKey, mint: PublicKey): RaiderPdas {
  const [player] = PublicKey.findProgramAddressSync([Buffer.from("player"), owner.toBuffer(), mint.toBuffer()], programId);
  // "house2": seed v2 — the legacy [b"house", wSOL] master pot is stuck delegated on devnet
  // (pre-upgrade session, no ix can undelegate a house account), so v2 re-homes the bankroll.
  const [master] = PublicKey.findProgramAddressSync([Buffer.from("house2"), mint.toBuffer()], programId);
  const [till] = PublicKey.findProgramAddressSync([Buffer.from("house2"), mint.toBuffer(), owner.toBuffer()], programId);
  const [round] = PublicKey.findProgramAddressSync([Buffer.from("round"), owner.toBuffer()], programId);
  const [vaultAuthority] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint.toBuffer()], programId);
  const vaultToken = getAssociatedTokenAddressSync(mint, vaultAuthority, true);
  return { player, master, till, round, vaultAuthority, vaultToken };
}

/** Mirror settle::EDGE_FP / CAP_FP: the house keeps 2.5% of every payout, a round pays at most 25×.
 *  PAYOUT_KEEP_FP = 1e6 − EDGE_FP. Change both together with the program (settle.rs). */
export const PAYOUT_KEEP_FP = 975_000n;
export const CAP_FP = 25_000_000n;
/** The worst-case payout per unit staked: 25 × 0.975 = 24.375. */
export const MAX_PAYOUT_X = Number(CAP_FP * PAYOUT_KEEP_FP) / 1e12;

/** Mirror settle::max_payout — floor(stake × 24.375). The per-session slice carved off the
 *  master pot equals this for the player's bet. */
export function maxPayoutBase(stake: number): number {
  return Number((BigInt(stake) * CAP_FP * PAYOUT_KEEP_FP) / 1_000_000n / 1_000_000n);
}

/** On-chain Lazer raw mantissa + |expo| → human float (same scale as the client feed). */
export function rawToHuman(raw: number | bigint, expo: number): number {
  return Number(raw) * Math.pow(10, -Math.abs(expo));
}

export type AssetSym = "BTC" | "ETH" | "SOL";

/** `snap` / `slot`: the round as the fill left it (status 1, or 2 if it settled straight away). */
export interface OpenedRound { entryRaw: bigint; entryExpo: number; entryHuman: number; entryTs?: number; deadlineTs: number; feed: string; snap?: RoundSnap; slot?: number; }
export interface SettledRound { outcome: number; outcomeName: string; payout: bigint; exitRaw: bigint; exitHuman: number; balance: bigint; entryTs?: number; entryRaw?: bigint; deadlineTs: number; }
const OUTCOME = ["cashout", "cap", "liq", "time"];

/** A delegate attempt that can't proceed because the shared house is held (foreign or torn). */
export class DelegateBusyError extends Error {
  readonly code = "delegate_busy" as const;
  constructor(message: string) { super(message); this.name = "DelegateBusyError"; }
}

/** Session start rejected: the master pot can't cover this bet's slice (bankroll fully in play). */
export class BankrollFullError extends Error {
  readonly code = "bankroll_full" as const;
  constructor(message: string) { super(message); this.name = "BankrollFullError"; }
}

/** Session start rejected: every seat at the table is taken (the pot can't carve one more
 *  seat-sized till). The player waits in line; the pot's websocket push says when one frees. */
export class TablesFullError extends Error {
  readonly code = "tables_full" as const;
  constructor(message: string) { super(message); this.name = "TablesFullError"; }
}

/** Session start rejected: the player's wallet can't fund the buy-in / fees (fresh Privy wallet). */
export class WalletUnfundedError extends Error {
  readonly code = "wallet_unfunded" as const;
  constructor(message: string) { super(message); this.name = "WalletUnfundedError"; }
}

export type DelegateState = "reuse" | "fresh" | "busy";

/**
 * Classify the three delegated raider PDAs' on-chain owners before delegating (player/till/round):
 *  - all delegated  → "reuse" (our own stale-but-live session; skip the delegate tx)
 *  - none delegated → "fresh" (normal delegate; nulls = not-yet-created PDAs count as not-delegated)
 *  - anything else  → "busy"  (torn mid-delegation only — the per-session till can never be foreign-held)
 */
export function classifyDelegateState(owners: {
  player: PublicKey | null; till: PublicKey | null; round: PublicKey | null;
}): DelegateState {
  const del = (o: PublicKey | null) => !!o && o.equals(CHAIN.DELEGATION_PROGRAM);
  const p = del(owners.player), t = del(owners.till), r = del(owners.round);
  if (p && t && r) return "reuse";
  if (!p && !t && !r) return "fresh";
  return "busy";
}

/** Mirror house::IDLE_RELEASE_SECS: how long a seat sits with no open round before anyone
 *  may hand it back (`release_idle` on the ER, then the permissionless `sweep_till`). */
export const IDLE_RELEASE_SECS = 180;

/** When (unix secs) a client in line may free another wallet's seat. Mirrors house::seat_idle,
 *  plus the seat's start: the Round has no seat-start time, so a session delegated moments ago
 *  passes the on-chain check too — an honest client also waits the window from the delegation.
 *  A live round (open or pending) can't be released; look again a window after its deadline
 *  (Highway and pending rounds have none, so a window from now). */
export function seatReleaseAt(r: { status: number; entryTs: number; exitTs: number; deadlineTs: number }, seatStart: number, now: number): number {
  const last = isLive(r.status) ? Math.max(r.deadlineTs, now) : Math.max(r.entryTs, r.exitTs);
  return Math.max(last, seatStart) + IDLE_RELEASE_SECS;
}

/** The delegation program's record for a delegated account (seeds `["delegation", account]`). */
export function delegationRecordPda(account: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("delegation"), account.toBuffer()], CHAIN.DELEGATION_PROGRAM)[0];
}

/** DelegationRecord's `delegation_slot` (the L1 slot the delegation landed): an 8-byte
 *  discriminator, authority (32), owner (32), then the slot as a little-endian u64. */
export function delegationSlotOf(data: Uint8Array): number | null {
  if (data.length < 80) return null;
  return Number(Buffer.from(data.buffer, data.byteOffset, data.length).readBigUInt64LE(72));
}

/** Another wallet's hold on a seat for this mint. `delegated`: its session is live on the ER
 *  (freed by `release_idle`, then a sweep). Otherwise it already came home to L1 but its till
 *  was never swept back into the pot (the tab closed mid cash-out) — a sweep alone frees it.
 *  `releaseAt` = unix secs when a client in line may free it. */
export interface SeatHolder { owner: PublicKey; delegated: boolean; releaseAt: number; }

export interface RoundSnap {
  status: number; outcome: number; outcomeName: string;
  payout: bigint; banked: bigint; dir: number; lev: number;
  stake?: bigint; feed?: string;
  entryRaw: bigint; entryExpo: number; entryHuman: number; entryTs: number;
  /** exit_ts: the request slot while a request is pending (status 3 / 4), the exit time once settled */
  exitRaw: bigint; exitHuman: number; exitTs: number; deadlineTs: number;
}

export const HIGHWAY_DURATION_SENTINEL = -1;

/** RaiderError::StalePrice (#6000): the ER's feed was more than a second (20 slots) old when
 *  the tx ran (an open, a force close). The feed is re-posted every slot, so a moment later the
 *  same tx goes through. */
export function isStalePrice(e: unknown): boolean {
  return /\bStalePrice\b|"Custom":\s*6000\b/.test(String((e as Error | null)?.message ?? ""));
}

export function isHighwayRound(round: Pick<RoundSnap, "status" | "deadlineTs">): boolean {
  return hasPosition(round.status) && round.deadlineTs < 0;
}

/** A round's stable on-chain identity: owner + deadline_ts. `deadline_ts` is written once, at
 *  the open's fill, and NEVER rewritten (flip/lever re-anchor `entry_raw`/`entry_expo`, so entry
 *  fields MUST NOT be part of the identity — keying on them made every post-flip settle look like
 *  a stale corpse and rounds never closed). It is 0 while the open waits for its fill. Per-owner
 *  rounds are strictly serial (one Round PDA, each open gated on the prior settle + confirmed
 *  txs), so consecutive rounds can never share a deadline second in practice. */
export function roundKey(r: { deadlineTs: number }, owner: string): string {
  return `${owner}:${r.deadlineTs}`;
}

/** Result of a mid-round flip/lever: either re-anchored (still open) or settled (terminal-first hit). */
export type ActionResult =
  | { settled: false; banked: bigint; dir: number; lev: number; entryHuman: number }
  | ({ settled: true } & SettledRound);

/** Map an anchor-decoded Round account into a typed, BN-free snapshot. */
export function roundToSnap(r: {
  status: number; outcome: number; payout: { toString(): string }; banked: { toString(): string };
  stake?: { toString(): string }; feed?: { toBase58(): string };
  dir: number; lev: number; entryRaw: { toString(): string }; entryExpo: number; entryTs?: number;
  exitRaw: { toString(): string }; exitTs?: number | { toString(): string }; deadlineTs: number;
}): RoundSnap {
  const entryExpo = Number(r.entryExpo);
  const entryRaw = BigInt(r.entryRaw.toString());
  const exitRaw = BigInt(r.exitRaw.toString());
  return {
    status: Number(r.status), outcome: Number(r.outcome), outcomeName: OUTCOME[Number(r.outcome)] ?? "?",
    payout: BigInt(r.payout.toString()), banked: BigInt(r.banked.toString()),
    stake: r.stake ? BigInt(r.stake.toString()) : undefined,
    feed: r.feed?.toBase58(),
    dir: Number(r.dir), lev: Number(r.lev),
    entryRaw, entryExpo, entryHuman: rawToHuman(entryRaw, entryExpo), entryTs: Number(r.entryTs ?? 0),
    exitRaw, exitHuman: rawToHuman(exitRaw, entryExpo), exitTs: Number(r.exitTs?.toString() ?? 0), deadlineTs: Number(r.deadlineTs),
  };
}

/** A settled round (status 2) as the settle record main.ts finalizes. deadlineTs is the settle's
 *  identity (owner + deadline_ts — see roundKey); entryTs/entryRaw ride along as display and
 *  diagnostic fields (they re-anchor on flip/lever, so they must NOT key it). */
export function settledOf(snap: RoundSnap, balance: bigint): SettledRound {
  return { outcome: snap.outcome, outcomeName: snap.outcomeName, payout: snap.payout, exitRaw: snap.exitRaw, exitHuman: snap.exitHuman, balance, entryTs: snap.entryTs, entryRaw: snap.entryRaw, deadlineTs: snap.deadlineTs };
}

/** Shape a flip/lever outcome: settled payload when the action hit a terminal (status 2), else the re-anchored round. */
export function actionResultFromSnap(snap: RoundSnap, balance: bigint): ActionResult {
  if (snap.status === 2) return { settled: true, ...settledOf(snap, balance) };
  return { settled: false, banked: snap.banked, dir: snap.dir, lev: snap.lev, entryHuman: snap.entryHuman };
}

// --- push decoders: the bytes an accountSubscribe push carries → the values the game shows.
// Program.coder knows the accounts by their camelCased IDL names ("houseBalance", not
// "HouseBalance": the PascalCase name throws "Account not found", which once kept the pot push silent).
type AccountsCoder = { decode(name: string, data: Buffer): any };
function tryDecode(coder: AccountsCoder, name: string, data: Uint8Array): any {
  try { return coder.decode(name, Buffer.from(data.buffer, data.byteOffset, data.byteLength)); } catch { return null; }
}
/** A pot / till push → its unlocked balance; null when the bytes aren't a HouseBalance (closed, other type). */
export function houseAvailOf(coder: AccountsCoder, data: Uint8Array): bigint | null {
  const m = tryDecode(coder, "houseBalance", data);
  return m ? BigInt(m.balance.toString()) - BigInt(m.locked.toString()) : null;
}
/** A play balance push → its balance; null when the bytes aren't a PlayerBalance. */
export function playerBalanceOf(coder: AccountsCoder, data: Uint8Array): bigint | null {
  const p = tryDecode(coder, "playerBalance", data);
  return p ? BigInt(p.balance.toString()) : null;
}
/** A round push → the same snapshot readRound gives; null when the bytes aren't a Round. */
export function roundSnapOf(coder: AccountsCoder, data: Uint8Array): RoundSnap | null {
  const r = tryDecode(coder, "round", data);
  return r ? roundToSnap(r) : null;
}
/** An SPL token account push → its amount (mint 32 · owner 32 · amount u64 @64). A closed
 *  account (no data) holds nothing; anything else too short is not a token account. */
export function tokenAmountOf(data: Uint8Array): bigint | null {
  if (data.length === 0) return 0n;
  if (data.length < 72) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

export interface ChainRound {
  address: string;
  /** The owner WALLET's spendable funds: native SOL (fees/wrap) + the stake-token ATA balance. */
  walletFunds(): Promise<{ sol: bigint; stake: bigint }>;
  /** The master pot's UNLOCKED balance — how much bankroll a new session can still carve. */
  houseAvailable(): Promise<bigint>;
  /** This session's till UNLOCKED balance (ER copy when delegated) — the buffer left for the next round's lock. */
  tillAvailable(onEr?: boolean): Promise<bigint>;
  /** Push (websocket accountSubscribe, never a poll) of the master pot's UNLOCKED balance on
   *  every change — a seat freeing or being taken. Returns the unsubscribe. */
  onHouseChange(cb: (availBase: bigint) => void): () => void;
  /** Push of the owner wallet's stake funds on every change: native SOL (lamports) on wSOL,
   *  the stake-token ATA otherwise — a deposit, a buy-in, a cash-out. Returns the unsubscribe. */
  onWalletChange(cb: (base: bigint) => void): () => void;
  /** Pushes from the ER of this session's round and play balance on every change (a request,
   *  its fill, a crank settle), each with its ER slot (0 = a read after a reconnect: no slot).
   *  Returns the unsubscribe. */
  watchSession(on: { onRound(snap: RoundSnap, slot: number): void; onBalance(base: bigint, slot: number): void }): () => void;
  /** Every OTHER wallet holding a seat for this mint: live sessions listed from the ER
   *  (getProgramAccounts on Round) whose trio is delegated on L1, plus undelegated tills on L1
   *  still holding a slice (stranded). */
  seatHolders(): Promise<SeatHolder[]>;
  /** Free another wallet's seat: `release_idle` on the ER for a live session (the program
   *  refuses unless it sat idle), wait for its PDAs to land on L1, then `sweep_till` its till
   *  into the pot. This wallet signs and pays the fees. */
  freeSeat(holder: SeatHolder): Promise<void>;
  readPlayerBalance(onEr?: boolean): Promise<bigint>;
  readRoundStatus(onEr?: boolean): Promise<number>;
  readRound(onEr?: boolean): Promise<RoundSnap | null>;
  buyIn(amount: number): Promise<void>;
  ensureRoundInited(): Promise<void>;
  /** Classify the session PDAs' L1 owners — the ONLY sound "is a session live?" signal.
   *  (The ER keeps serving a stale copy of the Round after an undelegate, so an ER read
   *  is NOT a liveness check.) "reuse" = all delegated · "fresh" = none · "busy" = torn. */
  delegationState(): Promise<DelegateState>;
  delegate(): Promise<void>;
  sliceFromPot(slice: number): Promise<void>;
  sweepTill(): Promise<void>;
  // graceSecs (Skull "Death's Door" auto-liq grace, seconds), slFp/tpFp (Pink Rod
  // stop-loss / take-profit equity thresholds in SCALE units), refundFp (Flintstone
  // airbag — the liq refund fraction of stake, SCALE units, program-clamped ≤200_000)
  // are per-round risk knobs; 0 = off (the default for every car without that ability).
  // open / close / flip / lever send the request and resolve once the round's crank fills it
  // (fill-wait.ts); a request nothing filled in time rejects with FillMissedError.
  open(asset: AssetSym, dir: 1 | -1, lev: number, stake: number, durationSecs: number, liqFp: number, graceSecs?: number, slFp?: number, tpFp?: number, refundFp?: number): Promise<OpenedRound>;
  close(): Promise<SettledRound>;
  flip(newDir: 1 | -1): Promise<ActionResult>;
  lever(newLev: number): Promise<ActionResult>;
  /** Wait out a request already pending on the round (another tab, a send whose confirm
   *  failed): resolves with the round once it is filled or dropped; null if there is no round. */
  awaitPending(): Promise<RoundSnap | null>;
  forceClose(): Promise<SettledRound>;
  commitAndUndelegate(): Promise<void>;
  withdraw(amount: number): Promise<void>;
  wrapForBuyIn(lamports: number): Promise<void>;
  unwrapAll(): Promise<void>;
}

export function createChainRound(deps: { wallet: AnchorWalletLike; mint: PublicKey }): ChainRound {
  const { wallet, mint } = deps;
  const owner = wallet.publicKey;
  const baseConn = new Connection(CHAIN.BASE_RPC, { commitment: "confirmed" });
  const erConn = new Connection(CHAIN.ER_RPC, { commitment: "confirmed" });
  const baseProvider = new anchor.AnchorProvider(baseConn, wallet as anchor.Wallet, { commitment: "confirmed" });
  const erProvider = new anchor.AnchorProvider(new Connection(CHAIN.ER_RPC, { wsEndpoint: CHAIN.ER_WS, commitment: "confirmed" }), wallet as anchor.Wallet, { commitment: "confirmed" });
  // the IDL carries the devnet id (address, owner_program, delegation buffers); the build's
  // cluster picks the deployed program
  const idl = idlForProgram(idlJson as Raider, CHAIN.PROGRAM_ID);
  const program = new anchor.Program<Raider>(idl, baseProvider);
  const programER = new anchor.Program<Raider>(idl, erProvider);
  const pdas = deriveRaiderPdas(CHAIN.PROGRAM_ID, owner, mint);
  const ownerAta = getAssociatedTokenAddressSync(mint, owner);
  const registry = deriveFeedRegistry(CHAIN.PROGRAM_ID);
  const feedFor = (asset: AssetSym) => CHAIN.FEEDS[asset];

  // The feed every settle path must pass — it must equal the feed `open` recorded on
  // the round (the program enforces `price_update.key() == round.feed`). `open` sets it;
  // otherwise it is read from the live ER round once (BTC only if the round isn't readable yet).
  const feeds = createFeedCache(async () => {
    const r = await programER.account.round.fetchNullable(pdas.round);
    return r ? new PublicKey(r.feed) : feedFor("BTC");
  });
  // A settle-path send that fails may have used a feed the round no longer has (a round
  // opened in another tab): forget it so the retry reads the round again.
  async function sendWithFeed(build: (feed: PublicKey) => { transaction(): Promise<Transaction> }): Promise<number> {
    const feed = await feeds.get();
    try { return await send(erConn, build(feed)); }
    catch (e) { feeds.clear(); throw e; }
  }

  // HTTP send + getSignatureStatuses poll — dodges the rpc-websockets v9
  // "Unknown action 'undefined'" bug on the ER/Helius signature stream (helpers.ts:37).
  // The blockhash is fetched while the tx builds; the confirm poll runs at the chain's slot pace.
  async function send(conn: Connection, builder: { transaction(): Promise<Transaction> }, cuLimit?: number): Promise<number> {
    const [tx, { blockhash }] = await Promise.all([builder.transaction(), conn.getLatestBlockhash("confirmed")]);
    if (cuLimit) tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }));
    tx.feePayer = owner;
    tx.recentBlockhash = blockhash;
    const signed = await wallet.signTransaction(tx);
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: true });
    return confirmSignature(conn, sig, { gapMs: conn === erConn ? ER_CONFIRM_GAP_MS : L1_CONFIRM_GAP_MS });
  }

  // One ER socket for the round and the play balance, shared by watchSession and every fill
  // wait: a socket opened per action would still be subscribing when the fill lands. It opens
  // with the first listener and closes with the last. After a reconnect both are read once
  // (slot 0: a read, not a push), since changes made while the socket was down were never pushed.
  const roundTaps = new Set<(snap: RoundSnap, slot: number) => void>();
  const balanceTaps = new Set<(base: bigint, slot: number) => void>();
  let tapStop: (() => void) | null = null;
  function tap<T>(set: Set<T>, cb: T): () => void {
    set.add(cb);
    if (!tapStop) {
      const coder = programER.coder.accounts;
      tapStop = watchAccounts({
        url: CHAIN.ER_WS, accounts: { round: pdas.round.toBase58(), player: pdas.player.toBase58() }, commitment: "confirmed",
        onData: (key, data, _lamports, slot) => {
          if (key === "round") { const snap = roundSnapOf(coder, data); if (snap) roundTaps.forEach((f) => f(snap, slot)); }
          else { const b = playerBalanceOf(coder, data); if (b !== null) balanceTaps.forEach((f) => f(b, slot)); }
        },
        onReconnect: () => {
          void programER.account.round.fetchNullable(pdas.round).then((r) => { if (r) { const snap = roundToSnap(r); roundTaps.forEach((f) => f(snap, 0)); } }).catch(() => {});
          void programER.account.playerBalance.fetchNullable(pdas.player).then((p) => { if (p) { const b = BigInt(p.balance.toString()); balanceTaps.forEach((f) => f(b, 0)); } }).catch(() => {});
        },
      }).stop;
    }
    return () => {
      set.delete(cb);
      if (tapStop && !roundTaps.size && !balanceTaps.size) { tapStop(); tapStop = null; }
    };
  }

  async function readRoundAt(): Promise<{ snap: RoundSnap | null; slot: number }> {
    const { context, value } = await erConn.getAccountInfoAndContext(pdas.round);
    return { snap: value ? roundSnapOf(programER.coder.accounts, value.data) : null, slot: context.slot };
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const roundAccounts = (priceUpdate: PublicKey) => ({ player: pdas.player, house: pdas.till, round: pdas.round, mint, priceUpdate, caller: owner });

  // A request the crank never filled: a `tick` past its window unwinds it without a price (a
  // tick can only fill inside the window, where the crank already would have). If the feed is
  // stale the tick fails, so wait out PENDING_TIMEOUT_SLOTS from the request and cancel it.
  async function rescue(): Promise<void> {
    const { snap, slot } = await readRoundAt();
    if (!snap || !isPending(snap.status)) return;
    try {
      await sendWithFeed((priceUpdate) => programER.methods.tick().accountsPartial(roundAccounts(priceUpdate)));
      return;
    } catch { /* stale feed: unwind by timeout below */ }
    for (let tries = 0; ; tries++) {
      const now = tries === 0 ? slot : await erConn.getSlot("confirmed");
      const left = snap.exitTs + PENDING_TIMEOUT_SLOTS - now;
      if (left > 0) await sleep((left + 1) * ER_SLOT_MS);
      try {
        await sendWithFeed((priceUpdate) => programER.methods.cancelPending().accountsPartial(roundAccounts(priceUpdate)));
        return;
      } catch (e) {
        if (tries > 0 || !/\bNotYetExpired\b/.test(String((e as Error).message))) throw e;
      }
    }
  }

  const fillDeps: FillWaitDeps = { listen: (cb) => tap(roundTaps, cb), read: readRoundAt, rescue };
  const balanceNow = async () => BigInt((await programER.account.playerBalance.fetch(pdas.player)).balance.toString());

  const pollOwner = (target: PublicKey, label: string, opts: { gapMs: number; timeoutMs: number }, of: RaiderPdas = pdas) =>
    waitForOwners(baseConn, [of.player, of.till, of.round], target, label, opts);

  // Live seats: every OTHER wallet's session on the ER (getProgramAccounts on Round), kept only
  // when its trio for this mint is delegated on L1 right now. 4 L1 reads per session (player,
  // till, round, the round's delegation record); a getMultipleAccounts call takes 100.
  async function liveSeats(now: number): Promise<SeatHolder[]> {
    const rounds = await programER.account.round.all([{ dataSize: programER.account.round.size }]);
    const others = rounds.map((r) => r.account).filter((a) => !a.owner.equals(owner));
    const chunks: (typeof others)[] = [];
    for (let i = 0; i < others.length; i += 25) chunks.push(others.slice(i, i + 25));
    const found = await Promise.all(chunks.map(async (chunk) => {
      const keys = chunk.flatMap((a) => {
        const p = deriveRaiderPdas(CHAIN.PROGRAM_ID, a.owner, mint);
        return [p.player, p.till, p.round, delegationRecordPda(p.round)];
      });
      const infos = await baseConn.getMultipleAccountsInfo(keys);
      return Promise.all(chunk.map(async (a, j): Promise<SeatHolder | null> => {
        const [pi, ti, ri, rec] = infos.slice(j * 4, j * 4 + 4);
        if (classifyDelegateState({ player: pi?.owner ?? null, till: ti?.owner ?? null, round: ri?.owner ?? null }) !== "reuse") return null;
        const slot = rec ? delegationSlotOf(rec.data) : null;
        const start = slot === null ? now : (await baseConn.getBlockTime(slot).catch(() => null)) ?? now;
        const r = { status: Number(a.status), entryTs: Number(a.entryTs), exitTs: Number(a.exitTs), deadlineTs: Number(a.deadlineTs) };
        return { owner: a.owner, delegated: true, releaseAt: seatReleaseAt(r, start, now) };
      }));
    }));
    return found.flat().filter((h): h is SeatHolder => h !== null);
  }

  // Stranded seats: a till back on L1 still holding its slice — the tab closed mid cash-out,
  // between the undelegate and the sweep. The ER doesn't list finished sessions, so the owners
  // come from L1: one getProgramAccounts for this mint's 89-byte accounts returns both the
  // undelegated tills (HouseBalance) and every player's PlayerBalance, which names its owner.
  async function strandedSeats(now: number): Promise<SeatHolder[]> {
    const disc = (name: string) => Buffer.from(idl.accounts.find((a) => a.name === name)!.discriminator);
    const HOUSE = disc("HouseBalance"), PLAYER = disc("PlayerBalance");
    const accts = await baseConn.getProgramAccounts(CHAIN.PROGRAM_ID, {
      filters: [{ dataSize: 89 }, { memcmp: { offset: 40, bytes: mint.toBase58() } }],
    });
    // HouseBalance: disc 8 · authority 32 · mint 32 · balance u64 @72 · locked u64 @80 · bump
    const full = new Set(accts
      .filter(({ pubkey, account: { data } }) => data.subarray(0, 8).equals(HOUSE) && !pubkey.equals(pdas.master)
        && data.readBigUInt64LE(72) > 0n && data.readBigUInt64LE(80) === 0n)
      .map(({ pubkey }) => pubkey.toBase58()));
    const out: SeatHolder[] = [];
    for (const { account: { data } } of accts) {
      if (!full.size) break;
      if (!data.subarray(0, 8).equals(PLAYER)) continue;
      // PlayerBalance: disc 8 · owner 32 · mint 32 · balance · bump
      const who = new PublicKey(data.subarray(8, 40));
      const till = deriveRaiderPdas(CHAIN.PROGRAM_ID, who, mint).till;
      if (!full.delete(till.toBase58()) || who.equals(owner)) continue; // our own leftover is swept by our own GO
      // stranded, or sliced a moment ago and about to be delegated: its last L1 tx tells which
      const [last] = await baseConn.getSignaturesForAddress(till, { limit: 1 });
      out.push({ owner: who, delegated: false, releaseAt: (last?.blockTime ?? now) + IDLE_RELEASE_SECS });
    }
    return out;
  }

  // L1 owners of the three session PDAs → reuse / fresh / busy. Shared by delegate()
  // (skip-or-throw hardening) and the public delegationState() liveness check.
  async function delegationState(): Promise<DelegateState> {
    const [pi, ti, ri] = await Promise.all([
      baseConn.getAccountInfo(pdas.player),
      baseConn.getAccountInfo(pdas.till),
      baseConn.getAccountInfo(pdas.round),
    ]);
    return classifyDelegateState({ player: pi?.owner ?? null, till: ti?.owner ?? null, round: ri?.owner ?? null });
  }

  async function walletFunds() {
    const [sol, stake] = await Promise.all([
      baseConn.getBalance(owner).then(BigInt),
      baseConn.getTokenAccountBalance(ownerAta).then((r) => BigInt(r.value.amount)).catch(() => 0n), // no ATA yet = 0
    ]);
    return { sol, stake };
  }

  async function houseAvailable() {
    const m = await program.account.houseBalance.fetchNullable(pdas.master);
    if (!m) return 0n;
    return BigInt(m.balance.toString()) - BigInt(m.locked.toString());
  }

  return {
    address: owner.toBase58(),
    walletFunds,
    houseAvailable,

    // Pushes ride watchAccounts (one raw websocket each, reconnecting); after a reconnect the
    // value is read once, since changes made while the socket was down were never pushed.
    onHouseChange(cb) {
      const emit = (avail: bigint | null) => { if (avail !== null) cb(avail); }; // null: not a pot (closed / uninitialized)
      return watchAccounts({
        url: CHAIN.BASE_WS, accounts: { pot: pdas.master.toBase58() }, commitment: "confirmed",
        onData: (_key, data) => emit(houseAvailOf(program.coder.accounts, data)),
        onReconnect: () => { void houseAvailable().then(emit).catch(() => {}); },
      }).stop;
    },

    onWalletChange(cb) {
      const wsol = mint.equals(NATIVE_MINT);
      return watchAccounts({
        url: CHAIN.BASE_WS, accounts: { wallet: (wsol ? owner : ownerAta).toBase58() }, commitment: "confirmed",
        onData: (_key, data, lamports) => {
          const v = wsol ? BigInt(lamports) : tokenAmountOf(data);
          if (v !== null) cb(v);
        },
        onReconnect: () => { void walletFunds().then((f) => cb(wsol ? f.sol : f.stake)).catch(() => {}); },
      }).stop;
    },

    watchSession(on) {
      const offRound = tap(roundTaps, (snap: RoundSnap, slot: number) => on.onRound(snap, slot));
      const offBalance = tap(balanceTaps, (b: bigint, slot: number) => on.onBalance(b, slot));
      return () => { offRound(); offBalance(); };
    },

    async seatHolders() {
      const now = Math.floor(Date.now() / 1000);
      // either half failing (an RPC that refuses getProgramAccounts) still reports the other
      const [live, stranded] = await Promise.all([
        liveSeats(now),
        strandedSeats(now).catch(() => [] as SeatHolder[]),
      ]);
      return [...live, ...stranded];
    },

    async freeSeat(holder) {
      const p = deriveRaiderPdas(CHAIN.PROGRAM_ID, holder.owner, mint);
      if (holder.delegated) {
        await send(erConn, programER.methods.releaseIdle().accountsPartial({
          payer: owner, player: p.player, house: p.till, round: p.round, mint,
        }));
        await pollOwner(CHAIN.PROGRAM_ID, "release", { gapMs: 500, timeoutMs: 80_000 }, p);
      }
      await send(baseConn, program.methods.sweepTill().accountsPartial({
        payer: owner, mint, owner: holder.owner, master: pdas.master, till: p.till,
      }));
    },

    async tillAvailable(onEr = false) {
      const prog = onEr ? programER : program;
      const t = await prog.account.houseBalance.fetchNullable(pdas.till);
      if (!t) return 0n;
      return BigInt(t.balance.toString()) - BigInt(t.locked.toString());
    },

    async readPlayerBalance(onEr = false) {
      const prog = onEr ? programER : program;
      const acct = await prog.account.playerBalance.fetchNullable(pdas.player);
      return acct ? BigInt(acct.balance.toString()) : 0n;
    },
    async readRoundStatus(onEr = false) {
      const prog = onEr ? programER : program;
      const acct = await prog.account.round.fetchNullable(pdas.round);
      return acct ? Number(acct.status) : 0;
    },

    async buyIn(amount) {
      await send(baseConn, program.methods.buyIn(new BN(amount)).accountsPartial({
        owner, mint, player: pdas.player, ownerToken: ownerAta, vaultAuthority: pdas.vaultAuthority, vaultToken: pdas.vaultToken,
        tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      }));
    },

    async ensureRoundInited() {
      const existing = await program.account.round.fetchNullable(pdas.round);
      if (existing) return;
      await send(baseConn, program.methods.initRound().accountsPartial({ owner, round: pdas.round, systemProgram: SystemProgram.programId }));
    },

    delegationState,

    async delegate() {
      const state = await delegationState();
      if (state === "reuse") return;
      if (state === "busy") {
        throw new DelegateBusyError("You're still in a race — finish it, then try again.");
      }
      try {
        await send(baseConn, program.methods.delegateSession().accountsPartial({
          payer: owner, mint, player: pdas.player, house: pdas.till, round: pdas.round,
        }).remainingAccounts([{ pubkey: CHAIN.VALIDATOR, isSigner: false, isWritable: false }]), 400_000);
      } catch (e) {
        if (String((e as Error).message).includes("ExternalAccountDataModified")) {
          throw new DelegateBusyError("Still getting you on track — try again in a moment.");
        }
        throw e;
      }
      await pollOwner(CHAIN.DELEGATION_PROGRAM, "delegate", { gapMs: 250, timeoutMs: 25_000 });
    },

    async sliceFromPot(slice) {
      // Pre-check the pot so the common "bankroll fully in play" case fails fast with a
      // typed error instead of a raw tx failure (a race where the last slice is taken
      // between this read and the send is caught below as a fallback).
      const master = await program.account.houseBalance.fetchNullable(pdas.master);
      if (!master || BigInt(master.balance.toString()) < BigInt(slice)) {
        throw new BankrollFullError("Tables are full right now — try again in a moment.");
      }
      try {
        await send(baseConn, program.methods.sliceFromPot(new BN(slice)).accountsPartial({
          owner, mint, master: pdas.master, till: pdas.till, systemProgram: SystemProgram.programId,
        }));
      } catch (e) {
        if (String((e as Error).message).includes("HouseUndercapitalized")) {
          throw new BankrollFullError("Tables are full right now — try again in a moment.");
        }
        throw e;
      }
    },

    async sweepTill() {
      await send(baseConn, program.methods.sweepTill().accountsPartial({
        payer: owner, mint, owner, master: pdas.master, till: pdas.till,
      }));
    },

    // open records the request (status 3) and schedules the round's crank, which fills the
    // entry FILL_DELAY_SLOTS later; the open resolves with the filled round
    async open(asset, dir, lev, stake, durationSecs, liqFp, graceSecs = 0, slFp = 0, tpFp = 0, refundFp = 0) {
      const feed = feedFor(asset);
      const { snap, slot } = await awaitFill(fillDeps, async () => {
        const at = await send(erConn, programER.methods.open(CHAIN.ASSET_ID[asset], dir, lev, new BN(stake), new BN(durationSecs), liqFp, graceSecs, slFp, tpFp, refundFp).accountsPartial({
          player: pdas.player, house: pdas.till, round: pdas.round, mint, priceUpdate: feed, registry, playerAuthority: owner,
        }));
        feeds.set(feed);
        return at;
      }, { pending: STATUS_PENDING_OPEN });
      checkFill("open", snap);
      return { entryRaw: snap.entryRaw, entryExpo: snap.entryExpo, entryHuman: snap.entryHuman, entryTs: snap.entryTs, deadlineTs: snap.deadlineTs, feed: feed.toBase58(), snap, slot };
    },

    async close() {
      const { snap } = await awaitFill(fillDeps, () => sendWithFeed((priceUpdate) => programER.methods.close().accountsPartial({
        player: pdas.player, house: pdas.till, round: pdas.round, mint, priceUpdate, playerAuthority: owner,
      })), { pending: STATUS_PENDING_ACTION });
      checkFill("close", snap);
      return settledOf(snap, await balanceNow());
    },

    async forceClose() {
      await sendWithFeed((priceUpdate) => programER.methods.forceClose().accountsPartial(roundAccounts(priceUpdate)));
      const [r, balance] = await Promise.all([programER.account.round.fetch(pdas.round), balanceNow()]);
      return settledOf(roundToSnap(r), balance);
    },

    async readRound(onEr = false) {
      const prog = onEr ? programER : program;
      const acct = await prog.account.round.fetchNullable(pdas.round);
      return acct ? roundToSnap(acct) : null;
    },

    async flip(newDir) {
      const { snap } = await awaitFill(fillDeps, () => sendWithFeed((priceUpdate) => programER.methods.flip(newDir).accountsPartial({
        player: pdas.player, house: pdas.till, round: pdas.round, mint, priceUpdate, playerAuthority: owner,
      })), { pending: STATUS_PENDING_ACTION });
      checkFill("flip", snap, newDir);
      return actionResultFromSnap(snap, snap.status === 2 ? await balanceNow() : 0n);
    },

    async lever(newLev) {
      const { snap } = await awaitFill(fillDeps, () => sendWithFeed((priceUpdate) => programER.methods.lever(newLev).accountsPartial({
        player: pdas.player, house: pdas.till, round: pdas.round, mint, priceUpdate, playerAuthority: owner,
      })), { pending: STATUS_PENDING_ACTION });
      checkFill("lever", snap, newLev);
      return actionResultFromSnap(snap, snap.status === 2 ? await balanceNow() : 0n);
    },

    async awaitPending() {
      const { snap, slot } = await readRoundAt();
      if (!snap || !isPending(snap.status)) return snap;
      return (await awaitFill(fillDeps, async () => slot, { pending: snap.status })).snap;
    },

    async commitAndUndelegate() {
      await send(erConn, programER.methods.commitAndUndelegate().accountsPartial({
        payer: owner, player: pdas.player, house: pdas.till, round: pdas.round, mint,
      }));
      await pollOwner(CHAIN.PROGRAM_ID, "undelegate", { gapMs: 500, timeoutMs: 80_000 });
    },

    async withdraw(amount) {
      await send(baseConn, program.methods.withdraw(new BN(amount)).accountsPartial({
        owner, mint, player: pdas.player, vaultAuthority: pdas.vaultAuthority, vaultToken: pdas.vaultToken, ownerToken: ownerAta, tokenProgram: TOKEN_PROGRAM_ID,
      }));
    },

    // --- wSOL: the stake mint is wrapped SOL, so the client wraps native SOL into the
    // owner's wSOL ATA before buy_in and unwraps (closes the ATA) on withdraw. Invisible
    // to the player — they hold/spend/receive native SOL. (See wsol.ts.)
    async wrapForBuyIn(lamports) {
      const ata = wsolAta(owner);
      const info = await baseConn.getAccountInfo(ata);
      const ixs = buildWrapIxs({ owner, lamports: BigInt(lamports), ataExists: !!info });
      await send(baseConn, { async transaction() { return new Transaction().add(...ixs); } });
    },

    async unwrapAll() {
      const ata = wsolAta(owner);
      const info = await baseConn.getAccountInfo(ata);
      if (!info) return; // nothing wrapped
      const ixs = buildUnwrapIxs({ owner });
      await send(baseConn, { async transaction() { return new Transaction().add(...ixs); } });
    },
  };
}
