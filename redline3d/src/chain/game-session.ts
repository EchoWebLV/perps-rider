import { PublicKey } from "@solana/web3.js";
import type { SolanaWalletPort } from "../core/solana-wallet";
import { createDevKeypairPort } from "./dev-keypair-port";
import { portToAnchorWallet, type AnchorWalletLike } from "./anchor-wallet";
import { createChainRound, maxPayoutBase, MAX_PAYOUT_X, CAP_FP, PAYOUT_KEEP_FP, roundKey, WalletUnfundedError, BankrollFullError, TablesFullError, type ChainRound, type OpenedRound, type SettledRound, type ActionResult, type RoundSnap, type AssetSym } from "./chain-round";
import { FillMissedError, hasPosition, isLive, isPending } from "./fill-wait";
import { createLeverSync } from "./lever-sync";
import { ACTIVE_STAKE_CURRENCY, SOL_CURRENCY, baseToUnits, formatStakeUnits, unitsToBase, type StakeCurrency } from "../core/stake-currency";

/** The settled shape main.ts needs to finalize a round in the HUD. */
export type SettledInfo = Pick<SettledRound, "outcome" | "outcomeName" | "payout" | "exitHuman">;

/** Per-session till size, as a multiple of ONE round's worst-case payout. The till is a
 *  session bankroll (many rounds run off it); a multiple gives buffer so ordinary P&L
 *  swings don't strand it below the next round's max_payout lock. 3 (not 10) so a modest
 *  devnet pot accepts the DEFAULT bet (till = 3 × 24.375 × stake must fit the master pot);
 *  if a hot streak drains a till, the existing recover path re-slices on the next GO. */
export const SESSION_TILL_ROUNDS = 3;

/** Buy-in buffer, in bets: stage several bets' worth of the PLAYER's money per top-up so the
 *  heavy session rebuild (teardown + re-slice, ~8 txs) stays rare. Their money throughout —
 *  own PDA, withdrawable via cash-out — and the chip shows wallet+play as one number. */
export const SESSION_BUFFER_BETS = 5;

/** USDC plays in SEATS: every session's till is one full seat — SESSION_TILL_ROUNDS worst-case
 *  payouts of the LARGEST bet ($365.63 for $5), whatever the bet — so the pot hosts a fixed
 *  number of players at once ($1,500 = 4 seats) and the rest wait in line. Half the program's
 *  USDC till cap (settle::max_slice, sized for $10 bets), so a slice always fits under it. null = adaptive tills (SOL: 3, 2 or 1 rounds of THIS bet). */
export function seatBaseFor(currency: StakeCurrency): bigint | null {
  if (currency.key !== "USDC") return null;
  return BigInt(maxPayoutBase(unitsToBase(currency.maxUnits, currency)) * SESSION_TILL_ROUNDS);
}

const TABLES_FULL = "All seats are taken — you're in line. You start as soon as one opens.";
const RELEASE_SLACK_SECS = 5;  // past a seat's release time before freeing it (clock skew vs the ER)
const RELEASE_RETRY_SECS = 30; // a failed free: look again this much later
// HouseUndercapitalized (#6005) arrives as the name or the raw custom code ({"Custom":6005})
const isUndercapitalized = (e: unknown) => /HouseUndercapitalized|\b6005\b/.test(String((e as Error)?.message ?? e));

export interface GameSession {
  address(): string;
  /** the connected session wallet as an anchor wallet, or null before connect — lets other
   *  chain clients (crate_roll VRF) sign with the SAME wallet the round loop uses. */
  anchorWallet(): AnchorWalletLike | null;
  /** sign a message with the connected wallet (server nonce-challenge binding). Throws if no wallet. */
  signMessage(message: Uint8Array): Promise<Uint8Array>;
  delegated(): boolean;
  balance(): bigint;
  liveRound(): RoundSnap | null;
  init(): Promise<bigint>;
  /** Sign-in with ACCOUNT-CHOOSER semantics (the identity gate's SIGN IN): any lingering
   *  wallet auth is cleared FIRST so connect() always shows the login UI. A persisted Privy
   *  session would otherwise silently resume the previous account — with no way to switch. */
  loginFresh(): Promise<bigint>;
  /** Silent boot restore: true if the port had a persisted login (no login UI shown). */
  reconnect(): Promise<boolean>;
  refreshBalance(onEr?: boolean): Promise<bigint>;
  ensureSession(buyInBase: number, stakeBase: number): Promise<void>;
  // graceSecs / slFp / tpFp / refundFp: per-round risk knobs (Skull grace, Pink Rod SL/TP,
  // Flintstone liq-refund); 0 = off.
  open(asset: AssetSym, dir: 1 | -1, lev: number, stakeBase: number, durationSecs: number, liqFp: number, graceSecs?: number, slFp?: number, tpFp?: number, refundFp?: number): Promise<OpenedRound>;
  /** The owner wallet's fundable stake balance in base units — native SOL (lamports) on wSOL,
   *  the stake-token ATA (e.g. USDC) otherwise — what the wallet panel shows. */
  walletSol(): Promise<bigint>;
  /** Push of walletSol() on every change (websocket); returns the unsubscribe. A no-op before connect. */
  onWalletChange(cb: (base: bigint) => void): () => void;
  /** Max stake (base units) the table can host for the NEXT round, or null when unknown
   *  (not connected / RPC down). Pot + this session's till: a drained till transparently
   *  rebuilds from the pot on GO, so the two together are what a bet can draw on. */
  tableLimit(): Promise<bigint | null>;
  /** One seat's till in base units (USDC), or null when tills size to the bet (SOL). */
  seatBase(): bigint | null;
  /** Push of the master pot's unlocked balance on every change (websocket); returns the
   *  unsubscribe. A no-op before connect. */
  onPotChange(cb: (availBase: bigint) => void): () => void;
  /** In line with every seat taken: free the first seat another driver left idle past the
   *  on-chain window (a closed tab) or stranded mid cash-out; the pot push that follows lets
   *  the line claim it. Otherwise says when (unix ms) one can next be freed. USDC seats only;
   *  `onFreeing` fires before this wallet signs the release. */
  freeIdleSeat(onFreeing?: () => void): Promise<{ freed: boolean; nextCheckMs: number | null }>;
  /** After a GO: free every seat whose driver is gone (freeIdleSeat until nothing more is due,
   *  at most `max`), so that money is back in the pot without anyone waiting in line. Returns
   *  how many it freed. USDC seats only. */
  freeIdleSeats(max?: number): Promise<number>;
  noteLeverage(lev: number): void;
  flip(dir: 1 | -1): Promise<ActionResult>;
  close(): Promise<SettledRound>;
  poll(): Promise<RoundSnap | null>;
  endSession(): Promise<void>;
  withdraw(): Promise<void>;
  logout(): Promise<void>;
}

/**
 * On-chain ER-session controller wrapping chain-round + a single-flight lever sync.
 * `injectChain`/`injectAddress` are test seams; in the app they default to a dev-keypair port.
 */
export function createGameSession(opts: {
  mint: PublicKey;
  onSettled: (info: SettledInfo) => void;
  /** the play balance changed on the ER (a push): balance() already holds it */
  onBalance?: (base: bigint) => void;
  /** a flip or lever filled without settling: the segment the chain holds now, at the fill price */
  onFilled?: (seg: { banked: bigint; dir: number; lev: number; entryHuman: number }) => void;
  port?: SolanaWalletPort;            // the on-chain signer (defaults to dev-keypair)
  injectChain?: ChainRound;
  injectAddress?: string;
  currency?: StakeCurrency;           // test seam: the stake currency (defaults to the build's)
}): GameSession {
  const port = opts.port ?? (opts.injectChain ? null : createDevKeypairPort());
  let chain: ChainRound | null = opts.injectChain ?? null;
  let isDelegated = false;
  let bal = 0n;
  let liveSnap: RoundSnap | null = null;
  // THIS round's stable identity (owner + deadline_ts — see roundKey). The ER router can serve the
  // PREVIOUS round's settled state for a while after a fresh open, so every settle consumer checks
  // its snap's key against this before treating the round as over. deadline_ts is written once at
  // the entry fill and never again (flip/lever re-anchor entry_raw, so entry fields must NOT key it)
  // and per-owner rounds are serial, so it separates THIS round from the previous round's corpse.
  // null = no round yet.
  let curKey: string | null = null;
  // The round id (exit_raw, the open's request slot) of a round a PRIOR open attempt (this same
  // GO) sent but couldn't confirm — kept so a retry ADOPTS it instead of the stale-round reconcile
  // settling our own fresh round (see open()). null = nothing uncertain to adopt.
  let pendingOpenId: bigint | null = null;
  // The ER's pushes of this session's round + play balance (watchSession), live while delegated.
  // A settle push ends the round only when it carries curKey (the corpse guard), once per round.
  let unwatch: (() => void) | null = null;
  let settledKey: string | null = null;
  // From open until the round ends, balance() holds its pre-race value: open moves the stake out
  // of the play balance into the round, and the chip shows total money, so the debit push must
  // not dip it. The newest push seen meanwhile waits in heldPush; a settle releases it only when
  // it was pushed in the settle's slot or later (an earlier one is the debit, not the payout).
  let holdBal = false;
  let heldPush: { bal: bigint; slot: number } | null = null;
  // balance() came from a push since the last release/hold: an ER read can serve an older state,
  // so refreshBalance on the ER keeps it, and a read that resolves after a push is dropped.
  let balFromPush = false;
  // owner address for round-key scoping; stable per session (all round reads are our own PDA).
  const ownerId = () => opts.injectAddress ?? port?.currentAddress() ?? "";
  // The stake wrap/unwrap (native SOL ⇄ wSOL) only applies to the canonical wSOL mint; for
  // any other stake mint (e.g. a devnet test token) the token is held directly, no wrap.
  const isWsol = opts.mint.toBase58() === "So11111111111111111111111111111111111111112";
  const currency = isWsol ? SOL_CURRENCY : (opts.currency ?? ACTIVE_STAKE_CURRENCY); // names amounts in player messages
  const seat = seatBaseFor(currency);

  function need(): ChainRound {
    if (!chain) throw new Error("game_session_not_initialized");
    return chain;
  }

  // One request at a time: the program keeps one pending request per round (ActionPending), so a
  // lever still waiting on its fill goes before a cash-out, a flip or the next open.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run, run);
    queue = next.catch(() => {});
    return next;
  }

  function setBal(next: bigint): void {
    if (next === bal) return;
    bal = next;
    opts.onBalance?.(bal);
  }

  function onBalancePush(next: bigint, slot = 0): void {
    if (holdBal) { heldPush = { bal: next, slot }; return; }
    balFromPush = true;
    setBal(next);
  }

  function hold(): void {
    holdBal = true;
    heldPush = null;
    balFromPush = false;
  }

  /** the round is over; `slot` is the settle's when a push ended it (its held payout applies) */
  function release(slot?: number): void {
    const p = heldPush;
    holdBal = false;
    heldPush = null;
    if (p && slot !== undefined && slot > 0 && p.slot >= slot) { balFromPush = true; setBal(p.bal); }
  }

  function onRoundPush(snap: RoundSnap, slot = 0): void {
    const key = roundKey(snap, ownerId());
    if (!curKey || key !== curKey) return; // no round of ours yet, or the previous round's corpse
    if (hasPosition(snap.status)) { liveSnap = snap; return; } // open, or a request waiting on its fill
    if (snap.status === 2) endRound(snap, slot);
  }

  /** THIS round settled (a push, a lever, or an open whose fill already settled): tell main once */
  function endRound(info: SettledInfo & { deadlineTs: number }, slot?: number): void {
    const key = roundKey(info, ownerId());
    if (settledKey === key) return;
    settledKey = key;
    liveSnap = null;
    release(slot);
    opts.onSettled(info);
  }

  /** a close or flip this tab sent settled the round; its caller finalizes it, so a later push is quiet */
  function settledBy(res: SettledRound): void {
    settledKey = roundKey(res, ownerId());
    bal = res.balance;
    liveSnap = null;
    release();
  }

  function startWatch(c: ChainRound): void {
    if (unwatch) return;
    unwatch = c.watchSession({ onRound: onRoundPush, onBalance: onBalancePush });
  }

  function stopWatch(): void {
    unwatch?.();
    unwatch = null;
    holdBal = false;
    heldPush = null;
    balFromPush = false;
  }

  function openedSnap(opened: OpenedRound, dir: 1 | -1, lev: number): RoundSnap {
    return {
      status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n,
      dir, lev, entryRaw: opened.entryRaw, entryExpo: opened.entryExpo,
      entryHuman: opened.entryHuman, entryTs: opened.entryTs ?? 0,
      exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs: opened.deadlineTs,
    };
  }

  /** the round's state now, waiting out a request still pending its fill (null if unreadable) */
  async function settledRead(c: ChainRound): Promise<RoundSnap | null> {
    const snap = await c.readRound(true);
    return snap && isPending(snap.status) ? c.awaitPending() : snap;
  }

  // End a live session: settle any open round, commit+undelegate, return the till to the
  // master pot. Shared by endSession (cash-out) and ensureSession's rebuild-on-short-ledger.
  async function teardownSession(c: ChainRound): Promise<void> {
    // Settle any still-open round FIRST — otherwise commit_and_undelegate lands an open
    // round (locked till) and sweep_till fails (till.locked != 0), stranding the slice in
    // the till and starving the master pot for the next session.
    try {
      const snap = await settledRead(c);
      if (snap && hasPosition(snap.status)) await serial(() => c.close());
    } catch (e) { console.warn("teardown: pre-settle skipped:", e); }
    await c.commitAndUndelegate();
    // Return the till (slice ± session P&L) to the master pot so it funds the next
    // session/player (self-smoothing). Now safe because the round is settled (lock released).
    try { await c.sweepTill(); } catch (e) { console.warn("sweep_till skipped:", e); }
    isDelegated = false;
    liveSnap = null;
    stopWatch();
  }

  // Re-adopt a still-live session (page reload / log-out→log-in mid-session): the L1 copy
  // of a delegated balance PDA is stale, and cash-out must know to undelegate first —
  // otherwise the chip shows old money and "Cash out" withdraws against a locked PDA.
  async function adoptAndRead(): Promise<void> {
    const c = need();
    const state = await c.delegationState().catch(() => "fresh" as const);
    isDelegated = state === "reuse";
    bal = await c.readPlayerBalance(isDelegated);
    if (isDelegated) {
      startWatch(c);
      // adopting a live session mid-round: pick up the round's identity so the corpse
      // guard below keys on it (a still-open round is the only trustworthy source)
      const snap = await settledRead(c).catch(() => null);
      if (snap && hasPosition(snap.status)) {
        curKey = roundKey(snap, ownerId());
        liveSnap = snap;
        leverSync.reset(snap.lev);
      } else {
        liveSnap = null;
      }
    } else {
      liveSnap = null;
    }
  }

  // Background coalesced on-chain leverage: instant local feel lives in main.ts; this trails to latest.
  const leverSync = createLeverSync({
    send: async (lev) => {
      const c = chain;
      if (!c) return;
      const res = await serial(() => c.lever(lev));
      if (!res.settled) { opts.onFilled?.(res); return; } // the fill's push already refreshed liveRound
      // Only a settle carrying THIS round's identity may end the round (a lever queued behind a
      // cash-out can land on the previous round's corpse).
      const key = roundKey(res, ownerId());
      if (curKey && key !== curKey) { console.warn("[session] ignored stale settle (lever raced a fresh open)"); return; }
      if (settledKey === key) return; // the push ended it first
      bal = res.balance;
      endRound(res);
    },
  });

  // Connect the wallet + build the chain client (idempotent — a live chain is kept).
  async function connectChain(): Promise<void> {
    if (!chain) {
      await port!.connect();
      chain = createChainRound({ wallet: portToAnchorWallet(port!), mint: opts.mint });
    }
  }

  async function freeIdleSeat(onFreeing?: () => void): Promise<{ freed: boolean; nextCheckMs: number | null }> {
    if (seat === null) return { freed: false, nextCheckMs: null };
    const c = need();
    const now = Date.now() / 1000;
    let next = Infinity;
    for (const holder of await c.seatHolders()) {
      // the ER's clock decides, not ours: go a few seconds past the window
      const due = holder.releaseAt + RELEASE_SLACK_SECS;
      if (due > now) { next = Math.min(next, due); continue; }
      onFreeing?.();
      try {
        await c.freeSeat(holder);
        return { freed: true, nextCheckMs: null };
      } catch {
        // another driver in line freed it first, or its owner came back: look again later
        next = Math.min(next, now + RELEASE_RETRY_SECS);
      }
    }
    return { freed: false, nextCheckMs: Number.isFinite(next) ? Math.ceil(next * 1000) : null };
  }

  return {
    address: () => opts.injectAddress ?? port?.currentAddress() ?? "",
    anchorWallet: () => { try { return port?.currentAddress() ? portToAnchorWallet(port) : null; } catch { return null; } },
    signMessage: (message) => {
      if (!port) throw new Error("no_wallet");
      return port.signMessage(message);
    },
    delegated: () => isDelegated,
    balance: () => bal,
    liveRound: () => liveSnap,

    async init() {
      await connectChain();
      await adoptAndRead();
      return bal;
    },

    async loginFresh() {
      // Account-chooser semantics: drop any lingering wallet auth BEFORE connecting, so
      // connect() opens the login UI instead of silently resuming the previous account.
      // A disconnect failure PROPAGATES — falling through to connect() would resume the
      // very session we just failed to clear (the "every sign-in lands in the same
      // account" trap this method exists to close).
      await port?.disconnect();
      stopWatch();
      chain = opts.injectChain ?? null;
      isDelegated = false;
      bal = 0n;
      liveSnap = null;
      curKey = null; pendingOpenId = null; // the old account's round identity must not gate the new one's settles
      await connectChain();
      await adoptAndRead();
      return bal;
    },

    async reconnect() {
      if (port?.reconnect) {
        const restored = await port.reconnect().catch(() => null);
        if (!restored) return false; // nothing persisted — caller decides when to show a login
      } else if (!chain) {
        return false;
      }
      chain ??= createChainRound({ wallet: portToAnchorWallet(port!), mint: opts.mint });
      await adoptAndRead();
      return true;
    },

    async refreshBalance(onEr = false) {
      if (onEr && balFromPush) return bal;
      const read = await need().readPlayerBalance(onEr);
      if (!(onEr && balFromPush)) bal = read; // a push landed while the read was out: it is newer
      return bal;
    },

    async ensureSession(buyInBase, stakeBase) {
      const c = need();
      // A live session (already ours, or an adopted one — page reload / log-out→log-in):
      // ride it IF its ledger covers this bet. A delegated ledger can't be topped up from
      // the wallet (buy_in writes the L1 copy), so a short one is quietly ended + rebuilt
      // by the fresh path below (wallet top-up + re-slice). The player just sees GO.
      // Adoption gates on the L1 owners ("reuse") — the ER keeps serving a stale copy of
      // the Round after an undelegate, so a bare ER read is NOT a liveness signal (the
      // old End→GO HouseUndercapitalized wedge). Our own isDelegated is only this tab's belief:
      // a driver in line may `release_idle` a session that sat idle, so it's re-checked too
      // (a failed read keeps the belief).
      const state = await c.delegationState().catch((): "reuse" | "fresh" => (isDelegated ? "reuse" : "fresh"));
      if (state !== "reuse") { isDelegated = false; stopWatch(); }
      if (state === "reuse") {
        isDelegated = true;
        startWatch(c);
        bal = await c.readPlayerBalance(true);
        if (bal >= BigInt(stakeBase)) return; // the live session covers this bet — ride it
        await teardownSession(c);
      }
      // Torn mid-delegation: delegate() renders the friendly DelegateBusyError (don't let
      // the fresh path's sliceFromPot hit the half-delegated till with a raw tx error).
      if (state === "busy") await c.delegate();
      // Fresh session: buy in if the play balance is empty, carve a bet-sized till, delegate.
      const onL1 = await c.readPlayerBalance(false);
      // Fail fast on an unfunded wallet BEFORE spending: sends go out with skipPreflight, so a
      // 0-SOL fee payer (a brand-new Privy embedded wallet) otherwise dies as a silent drop +
      // a 60s confirm hang. Player-actionable message; best-effort (a read failure skips it).
      // Top up whenever the play balance can't cover THIS bet (not only when it's empty) —
      // the player thinks in "my SOL", so GO quietly moves what the round needs from the
      // wallet instead of bouncing them to a funding screen mid-flow.
      const needsBuyIn = onL1 < BigInt(stakeBase);
      // Seats: refuse BEFORE moving any money when no seat is free. Our own undelegated
      // leftover till counts — it's swept back into the pot below, before the slice.
      if (seat !== null) {
        const free = await c.houseAvailable().catch(() => null);
        const own = free === null ? 0n : await c.tillAvailable(false).catch(() => 0n);
        if (free !== null && free + own < seat) throw new TablesFullError(TABLES_FULL);
      }
      const funds = await c.walletFunds().catch(() => null);
      if (funds) {
        const FEE_FLOOR = 5_000_000n; // fees + ATA rent headroom (~0.005 SOL)
        const solNeeded = needsBuyIn && isWsol ? BigInt(buyInBase) + FEE_FLOOR : FEE_FLOOR;
        if (funds.sol < solNeeded)
          throw new WalletUnfundedError(isWsol
            ? "Your wallet needs SOL first — open the wallet panel and send SOL to your address."
            : `Your wallet needs a little SOL for network fees — open the wallet panel and send about 0.02 SOL to your address.`);
        if (needsBuyIn && !isWsol && funds.stake < BigInt(buyInBase))
          throw new WalletUnfundedError(`Not enough ${currency.symbol} in your wallet for this bet — open the wallet panel and add ${currency.symbol} first.`);
      }
      // Stage a BUFFER of bets, not just this one (see SESSION_BUFFER_BETS) — capped by what
      // the wallet can spare. The pre-flight above guarantees at least `buyInBase` is there.
      let topUp = Math.max(buyInBase, stakeBase * SESSION_BUFFER_BETS);
      if (funds) {
        const FEE_FLOOR = 5_000_000n;
        const spendable = isWsol ? (funds.sol > FEE_FLOOR ? funds.sol - FEE_FLOOR : 0n) : funds.stake;
        topUp = Math.max(buyInBase, Math.min(topUp, Number(spendable)));
      }
      if (needsBuyIn) { if (isWsol) await c.wrapForBuyIn(topUp); await c.buyIn(topUp); }
      const fundedL1 = onL1 + (needsBuyIn ? BigInt(topUp) : 0n); // what the ER clone must show
      await c.ensureRoundInited();
      // Self-heal: reclaim any leftover (undelegated) till from a previous session whose
      // sweep was missed — e.g. an RPC failure at cash-out. Strands otherwise quietly
      // starve the master pot until every new session sees "Tables are full".
      try { await c.sweepTill(); } catch { /* no till to sweep */ }
      // Carve a SESSION-sized till off the master pot BEFORE delegating it. A session plays
      // many rounds off this one till, and each round locks `max_payout`; a multiple gives
      // buffer so ordinary P&L swings don't strand it below the next round's lock. But the
      // multiple is a NICE-TO-HAVE — the true solvency line is ONE round's max payout. So
      // take what the pot can host (3, 2, or 1 rounds) instead of refusing a playable table,
      // and only refuse below 1 round — then NAME the table limit instead of "try again".
      const oneRound = maxPayoutBase(stakeBase);
      let rounds = SESSION_TILL_ROUNDS;
      const avail = seat !== null ? null : await c.houseAvailable().catch(() => null);
      if (seat !== null) {
        // one full seat whatever the bet; losing the race for the last seat means the line
        try { await c.sliceFromPot(Number(seat)); }
        catch (e) { if (isUndercapitalized(e)) throw new TablesFullError(TABLES_FULL); throw e; }
      } else if (avail !== null) {
        const fit = avail / BigInt(oneRound); // floor
        if (fit < 1n) {
          // Largest stake whose 24.375x max payout the pot still covers, floored to the
          // bet step the UI uses. Below the smallest bet, the table is genuinely spent.
          const maxUnits = Math.floor(baseToUnits(avail, currency) / MAX_PAYOUT_X / currency.stepUnits) * currency.stepUnits;
          throw new BankrollFullError(maxUnits >= currency.minUnits
            ? `Table limit right now is ${formatStakeUnits(maxUnits, 2, currency)} — lower your bet to play.`
            : "The table's bankroll is spent — try again soon.");
        }
        rounds = Math.min(rounds, Number(fit));
      }
      if (seat === null) await c.sliceFromPot(oneRound * rounds); // races still surface the program's own check below
      await c.delegate(); // hardened: reuses a stale-but-live same-wallet session, else throws DelegateBusyError
      isDelegated = true;
      startWatch(c);
      // The ER can serve a STALE copy of the player ledger right after delegation (same
      // stale-clone behavior as the Round after undelegate) — a bare read here returned 0
      // for a funded player and GO bounced with "Not enough SOL" (live-hit). Poll briefly
      // for the clone to land, then fall back to the L1 accounting we just performed.
      bal = await c.readPlayerBalance(true);
      for (let i = 0; i < 5 && bal < fundedL1; i++) {
        await new Promise((r) => setTimeout(r, 300));
        bal = await c.readPlayerBalance(true).catch(() => bal);
      }
      if (bal < fundedL1) bal = fundedL1;
    },

    seatBase() { return seat; },

    onPotChange(cb) { return chain ? chain.onHouseChange(cb) : () => {}; },

    onWalletChange(cb) { return chain ? chain.onWalletChange(cb) : () => {}; },

    freeIdleSeat,

    async freeIdleSeats(max = 4) {
      let freed = 0;
      while (freed < max && (await freeIdleSeat()).freed) freed++;
      return freed;
    },

    async walletSol() {
      const funds = await need().walletFunds();
      return isWsol ? funds.sol : funds.stake; // the stake currency the wallet holds (SOL, or USDC)
    },

    async tableLimit() {
      if (!chain) return null;
      // Seats gate who plays, not how much: a seat always covers the largest bet.
      if (seat !== null && !isDelegated) return BigInt(unitsToBase(currency.maxUnits, currency));
      try {
        // pot is NEVER delegated → L1 read is authoritative; the till lives wherever the
        // session does. An undelegated leftover till counts too — ensureSession sweeps it
        // into the pot before slicing, so a GO can draw on it.
        const pot = await chain.houseAvailable();
        const till = await chain.tillAvailable(isDelegated).catch(() => 0n);
        // invert settle::max_payout (floor(stake × 24.375)): the largest stake whose lock fits
        return ((pot + till) * 1_000_000n * 1_000_000n) / (CAP_FP * PAYOUT_KEEP_FP);
      } catch {
        return null;
      }
    },

    async open(asset, dir, lev, stakeBase, durationSecs, liqFp, graceSecs = 0, slFp = 0, tpFp = 0, refundFp = 0) {
      const c = need();
      // Reconcile a leftover live round before starting a new one. After a page reload, a
      // log-out→log-in, or a missed auto-settle (crank), a prior round can still be live on-chain
      // while the client thinks it's idle — `open` would then reject it as RoundAlreadyOpen. Settle
      // that STALE round so a fresh one can start. BUT if the leftover round is the one a PRIOR
      // uncertain attempt of THIS open sent (pendingOpenId), ADOPT it — main retries an open whose
      // confirm merely flaked, and that retry must never settle our own fresh round. A request
      // still waiting on its fill is waited out first. Best-effort otherwise: a read/close failure
      // still lets open() below surface a genuine block.
      try {
        const snap = await settledRead(c);
        if (snap && hasPosition(snap.status)) {
          if (pendingOpenId !== null && snap.exitRaw === pendingOpenId) {
            pendingOpenId = null;
            curKey = roundKey(snap, ownerId());
            liveSnap = snap;
            leverSync.reset(snap.lev);
            return { entryRaw: snap.entryRaw, entryExpo: snap.entryExpo, entryHuman: snap.entryHuman, entryTs: snap.entryTs, deadlineTs: snap.deadlineTs, feed: "", snap };
          }
          await serial(() => c.close());
          bal = await c.readPlayerBalance(true);
        }
      } catch (e) { console.warn("open: stale-round reconcile skipped:", e); }
      pendingOpenId = null;
      let opened: OpenedRound;
      hold();
      try {
        opened = await serial(() => c.open(asset, dir, lev, stakeBase, durationSecs, liqFp, graceSecs, slFp, tpFp, refundFp));
      } catch (e) {
        // The open may have LANDED even though its confirmation failed (an ER transient). Keep its
        // round id so main's retry ADOPTS it above rather than the reconcile settling it. A missed
        // fill handed the stake back: nothing to adopt.
        const snap = e instanceof FillMissedError ? null : await c.readRound(true).catch(() => null);
        if (snap && isLive(snap.status)) pendingOpenId = snap.exitRaw;
        else release(); // no round: nothing moved, pushes apply again
        throw e;
      }
      // open() resolved on the round's fill, so its snap is THIS round (never the last one's corpse)
      const filled = opened.snap;
      curKey = roundKey(filled ?? opened, ownerId());
      leverSync.reset(lev);
      if (filled?.status === 2) {
        // the crank filled and settled it before the answer came back: end it once main runs it
        liveSnap = null;
        setTimeout(() => endRound(filled, opened.slot ?? 0), 0);
      } else {
        liveSnap = filled ?? openedSnap(opened, dir, lev);
      }
      return opened;
    },

    noteLeverage(lev) {
      if (isDelegated) leverSync.submit(lev);
    },

    async flip(dir) {
      const c = need();
      const res = await serial(() => c.flip(dir));
      if (res.settled) settledBy(res);
      else opts.onFilled?.(res); // the fill's push already refreshed liveRound
      return res;
    },

    async close() {
      const c = need();
      // a cash-out nobody filled in its window was dropped (the round runs on): it goes once more
      const res = await serial(() => c.close().catch((e) => {
        if (!(e instanceof FillMissedError)) throw e;
        return c.close();
      }));
      settledBy(res);
      return res;
    },

    async poll() {
      const snap = await need().readRound(true);
      // a settled snap from a PREVIOUS round (stale ER node) must not end THIS round
      if (snap && snap.status === 2 && curKey && roundKey(snap, ownerId()) !== curKey) return null;
      liveSnap = snap && hasPosition(snap.status) ? snap : null;
      if (snap?.status === 2) release(); // the read has no slot: the next play balance push applies
      return snap;
    },

    async endSession() {
      const c = need();
      await teardownSession(c);
      liveSnap = null;
      bal = await c.readPlayerBalance(false);
    },

    async withdraw() {
      const c = need();
      const b = await c.readPlayerBalance(false);
      await c.withdraw(Number(b));
      if (isWsol) await c.unwrapAll(); // wSOL → native SOL back in the wallet
      bal = await c.readPlayerBalance(false);
    },

    async logout() {
      // Sign out: disconnect the wallet (for Privy this clears the auth session, so the next
      // init() shows the login modal — enabling account switch) and drop the local session so
      // init() reconnects fresh. Any live ER session persists on-chain (settle/reclaim via the
      // wallet panel); no on-chain state is touched here.
      try {
        await port?.disconnect();
      } finally {
        stopWatch();
        chain = opts.injectChain ?? null;
        isDelegated = false;
        bal = 0n;
        liveSnap = null;
      }
    },
  };
}
