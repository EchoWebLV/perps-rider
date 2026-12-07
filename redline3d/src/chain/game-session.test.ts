import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { createGameSession, seatBaseFor, SESSION_TILL_ROUNDS, type SettledInfo } from "./game-session";
import { usdcCurrency, SOL_CURRENCY } from "../core/stake-currency";
import { maxPayoutBase, type ChainRound } from "./chain-round";
import { FillMissedError } from "./fill-wait";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const MINT = new PublicKey("8tZXkKuat9KoisUjFkq4kBUa1p746Mn4tj4i3st5Th1Y");

function fakeChain(over: Partial<ChainRound> = {}): ChainRound {
  return {
    address: "Fake111",
    readPlayerBalance: vi.fn(async () => 0n),
    readRoundStatus: vi.fn(async () => 0),
    readRound: vi.fn(async () => null),
    delegationState: vi.fn(async () => "fresh" as const),
    buyIn: vi.fn(async () => {}),
    ensureRoundInited: vi.fn(async () => {}),
    delegate: vi.fn(async () => {}),
    sliceFromPot: vi.fn(async () => {}),
    sweepTill: vi.fn(async () => {}),
    walletFunds: vi.fn(async () => ({ sol: 1_000_000_000n, stake: 1_000_000_000n })),
    houseAvailable: vi.fn(async () => 1_000_000_000_000n), // roomy pot by default
    tillAvailable: vi.fn(async () => 0n),
    onHouseChange: vi.fn(() => () => {}),
    onWalletChange: vi.fn(() => () => {}),
    watchSession: vi.fn(() => () => {}),
    seatHolders: vi.fn(async () => []),
    freeSeat: vi.fn(async () => {}),
    open: vi.fn(async () => ({ entryRaw: 0n, entryExpo: 8, entryHuman: 60000, deadlineTs: 0, feed: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr" })),
    close: vi.fn(async () => ({ outcome: 0, outcomeName: "cashout", payout: 1_500_000n, exitRaw: 0n, exitHuman: 0, balance: 4_500_000n, deadlineTs: 0 })),
    flip: vi.fn(async () => ({ settled: false as const, banked: 0n, dir: -1, lev: 100, entryHuman: 60000 })),
    lever: vi.fn(async () => ({ settled: false as const, banked: 0n, dir: 1, lev: 2000, entryHuman: 60000 })),
    awaitPending: vi.fn(async () => null),
    forceClose: vi.fn(async () => ({ outcome: 3, outcomeName: "time", payout: 0n, exitRaw: 0n, exitHuman: 0, balance: 0n, deadlineTs: 0 })),
    commitAndUndelegate: vi.fn(async () => {}),
    withdraw: vi.fn(async () => {}),
    wrapForBuyIn: vi.fn(async () => {}),
    unwrapAll: vi.fn(async () => {}),
    ...over,
  };
}

describe("USDC seats", () => {
  const USDC = usdcCurrency("devnet");
  const usdc = (chain: ChainRound) => createGameSession({ mint: MINT, currency: USDC, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });

  it("one seat is three worst-case $5 payouts ($365.625, under the program's $731.25 cap); SOL has no seats", () => {
    expect(seatBaseFor(USDC)).toBe(365_625_000n);
    expect(seatBaseFor(SOL_CURRENCY)).toBeNull();
  });

  it("carves one full seat whatever the bet", async () => {
    const chain = fakeChain();
    const s = usdc(chain);
    await s.init();
    await s.ensureSession(1_000_000, 1_000_000); // a $1 bet still takes a whole seat
    expect(chain.sliceFromPot).toHaveBeenCalledWith(365_625_000);
    expect(s.delegated()).toBe(true);
  });

  it("no free seat → tables_full before any money moves", async () => {
    const chain = fakeChain({ houseAvailable: vi.fn(async () => 75_000_000n) }); // $1,500 pot, 4 seats out
    const s = usdc(chain);
    await s.init();
    await expect(s.ensureSession(1_000_000, 1_000_000)).rejects.toMatchObject({ code: "tables_full" });
    expect(chain.buyIn).not.toHaveBeenCalled();
    expect(chain.sliceFromPot).not.toHaveBeenCalled();
    expect(chain.delegate).not.toHaveBeenCalled();
  });

  it("our own leftover till counts toward the seat (it is swept back first)", async () => {
    const chain = fakeChain({ houseAvailable: vi.fn(async () => 500_000_000n), tillAvailable: vi.fn(async () => 300_000_000n) });
    const s = usdc(chain);
    await s.init();
    await s.ensureSession(1_000_000, 1_000_000);
    expect(chain.sweepTill).toHaveBeenCalled();
    expect(chain.sliceFromPot).toHaveBeenCalledWith(365_625_000);
  });

  it("losing the race for the last seat (#6005 on slice) → tables_full, not delegated", async () => {
    const chain = fakeChain({ sliceFromPot: vi.fn(async () => { throw new Error('tx x failed: {"InstructionError":[0,{"Custom":6005}]}'); }) });
    const s = usdc(chain);
    await s.init();
    await expect(s.ensureSession(1_000_000, 1_000_000)).rejects.toMatchObject({ code: "tables_full" });
    expect(chain.delegate).not.toHaveBeenCalled();
    expect(s.delegated()).toBe(false);
  });

  it("without a seat the table limit is the largest bet (seats gate who plays, not how much)", async () => {
    const chain = fakeChain({ houseAvailable: vi.fn(async () => 75_000_000n) });
    const s = usdc(chain);
    await s.init();
    expect(await s.tableLimit()).toBe(5_000_000n);
  });

  it("onPotChange forwards the chain's pot push and hands back its unsubscribe", async () => {
    const off = vi.fn();
    const chain = fakeChain({ onHouseChange: vi.fn((cb: (a: bigint) => void) => { cb(731_250_000n); return off; }) });
    const s = usdc(chain);
    const seen: bigint[] = [];
    const unsub = s.onPotChange((a) => seen.push(a));
    expect(seen).toEqual([731_250_000n]);
    unsub();
    expect(off).toHaveBeenCalled();
  });

  it("a seat a driver in line freed is noticed on the next GO: L1 is re-checked, not the tab's belief", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 5_000_000n) }); // covers the bet
    const s = usdc(chain);
    await s.init();
    await s.ensureSession(1_000_000, 1_000_000);
    expect(s.delegated()).toBe(true);
    // release_idle ran: L1 says the trio is home (the fake's delegationState stays "fresh")
    await s.ensureSession(1_000_000, 1_000_000);
    expect(chain.sliceFromPot).toHaveBeenCalledTimes(2);
    expect(chain.delegate).toHaveBeenCalledTimes(2);
  });

  it("a live seat still rides when L1 confirms it", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 5_000_000n) });
    const s = usdc(chain);
    await s.init();
    await s.ensureSession(1_000_000, 1_000_000);
    (chain.delegationState as ReturnType<typeof vi.fn>).mockResolvedValue("reuse");
    await s.ensureSession(1_000_000, 1_000_000);
    expect(chain.sliceFromPot).toHaveBeenCalledTimes(1);
  });
});

describe("freeIdleSeat (in line)", () => {
  const USDC = usdcCurrency("devnet");
  const NOW = 1_700_000_000;
  const holder = (releaseAt: number, delegated = true) => ({ owner: new PublicKey(new Uint8Array(32).fill(releaseAt % 250 + 1)), delegated, releaseAt });
  const session = (chain: ChainRound, currency = USDC) => createGameSession({ mint: MINT, currency, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
  beforeEach(() => { vi.useFakeTimers({ now: NOW * 1000 }); });
  afterEach(() => { vi.useRealTimers(); });

  it("frees the first seat past its release time (plus slack) and stops there", async () => {
    const due = holder(NOW - 60), alsoDue = holder(NOW - 30);
    const chain = fakeChain({ seatHolders: vi.fn(async () => [due, alsoDue]) });
    const onFreeing = vi.fn();
    expect(await session(chain).freeIdleSeat(onFreeing)).toEqual({ freed: true, nextCheckMs: null });
    expect(chain.freeSeat).toHaveBeenCalledTimes(1);
    expect(chain.freeSeat).toHaveBeenCalledWith(due);
    expect(onFreeing).toHaveBeenCalledTimes(1);
  });

  it("nothing due: says when the earliest seat can be freed, and frees nothing", async () => {
    const chain = fakeChain({ seatHolders: vi.fn(async () => [holder(NOW + 100), holder(NOW + 40), holder(NOW - 2)]) });
    // NOW - 2 is inside the 5 s slack, so it counts as not yet due
    expect(await session(chain).freeIdleSeat()).toEqual({ freed: false, nextCheckMs: (NOW + 3) * 1000 });
    expect(chain.freeSeat).not.toHaveBeenCalled();
  });

  it("a free that fails (someone else freed it first) tries the next seat, else looks again in 30 s", async () => {
    const first = holder(NOW - 60), second = holder(NOW - 50);
    const freeSeat = vi.fn(async (h: { releaseAt: number }) => { if (h === first) throw new Error("SessionNotIdle"); });
    const chain = fakeChain({ seatHolders: vi.fn(async () => [first, second]), freeSeat });
    expect(await session(chain).freeIdleSeat()).toEqual({ freed: true, nextCheckMs: null });
    expect(freeSeat).toHaveBeenCalledTimes(2);

    const lone = fakeChain({ seatHolders: vi.fn(async () => [first]), freeSeat: vi.fn(async () => { throw new Error("raced"); }) });
    expect(await session(lone).freeIdleSeat()).toEqual({ freed: false, nextCheckMs: (NOW + 30) * 1000 });
  });

  it("no one holding a seat → nothing to wait for", async () => {
    expect(await session(fakeChain()).freeIdleSeat()).toEqual({ freed: false, nextCheckMs: null });
  });

  it("SOL tills size to the bet, so there are no seats to free", async () => {
    const chain = fakeChain({ seatHolders: vi.fn(async () => [holder(NOW - 60)]) });
    expect(await session(chain, SOL_CURRENCY).freeIdleSeat()).toEqual({ freed: false, nextCheckMs: null });
    expect(chain.seatHolders).not.toHaveBeenCalled();
  });

  it("after a GO: frees every seat that is due, one after another, and leaves the rest", async () => {
    const a = holder(NOW - 60), b = holder(NOW - 40), notYet = holder(NOW + 100);
    let left = [a, b, notYet];
    const freeSeat = vi.fn(async (h: { releaseAt: number }) => { left = left.filter((x) => x !== h); });
    const chain = fakeChain({ seatHolders: vi.fn(async () => left), freeSeat });
    expect(await session(chain).freeIdleSeats()).toBe(2);
    expect(freeSeat.mock.calls.map(([h]) => h)).toEqual([a, b]);
    expect(left).toEqual([notYet]);
  });

  it("after a GO: stops at max, and frees nothing with SOL tills", async () => {
    const chain = fakeChain({ seatHolders: vi.fn(async () => [holder(NOW - 60)]) });
    expect(await session(chain).freeIdleSeats(3)).toBe(3); // the fake never empties: the cap ends it
    expect(chain.freeSeat).toHaveBeenCalledTimes(3);
    expect(await session(fakeChain({ seatHolders: vi.fn(async () => [holder(NOW - 60)]) }), SOL_CURRENCY).freeIdleSeats()).toBe(0);
  });
});

describe("createGameSession", () => {
  it("init() reads and caches the L1 balance", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 5_000_000n) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    expect(await s.init()).toBe(5_000_000n);
    expect(s.balance()).toBe(5_000_000n);
    expect(s.address()).toBe("Fake111");
  });

  it("ensureSession buys in when empty, inits the round, then delegates", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.buyIn).toHaveBeenCalledWith(5_000_000); // 5-bet buffer (SESSION_BUFFER_BETS)
    expect(chain.ensureRoundInited).toHaveBeenCalled();
    expect(chain.delegate).toHaveBeenCalled();
    expect(s.delegated()).toBe(true);
  });

  it("ensureSession is idempotent once delegated (no second buy-in/delegate)", async () => {
    // L1 starts empty (drives the buy-in); the ER clone then shows the buffered ledger, so
    // the second GO rides the live session instead of rebuilding it (L1 confirms the delegation).
    let onEr = false;
    const chain = fakeChain({
      readPlayerBalance: vi.fn(async (er?: boolean) => (er ? 5_000_000n : 0n)),
      delegate: vi.fn(async () => { onEr = true; }),
      delegationState: vi.fn(async () => (onEr ? "reuse" as const : "fresh" as const)),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.delegate).toHaveBeenCalledTimes(1);
    expect(chain.buyIn).toHaveBeenCalledTimes(1);
  });

  it("does NOT adopt a stale ER round when L1 says undelegated (End→GO wedge regression)", async () => {
    // After endSession the ER keeps serving a stale copy of the settled Round for a while,
    // so a bare ER read is NOT a liveness signal. Adopting on it skips buy-in/slice/delegate
    // and every subsequent open fails HouseUndercapitalized against the empty till.
    const chain = fakeChain({
      delegationState: vi.fn(async () => "fresh" as const),
      readRound: vi.fn(async () => ({
        status: 2, outcome: 3, outcomeName: "time", payout: 47_139_000n, banked: 0n,
        dir: 1, lev: 50, entryRaw: 0n, entryExpo: 8, entryHuman: 0, entryTs: 0, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs: 0,
      })),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.sliceFromPot).toHaveBeenCalled();
    expect(chain.delegate).toHaveBeenCalled();
  });

  it("adopts a genuinely live session (L1 owners delegated) without re-buying or re-slicing", async () => {
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      readPlayerBalance: vi.fn(async () => 5_000_000n), // funded — covers the bet, so it rides
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.buyIn).not.toHaveBeenCalled();
    expect(chain.sliceFromPot).not.toHaveBeenCalled();
    expect(chain.delegate).not.toHaveBeenCalled();
    expect(s.delegated()).toBe(true);
  });

  it("ensureSession skips buy-in when the player already has a balance", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 3_000_000n) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.buyIn).not.toHaveBeenCalled();
    expect(chain.delegate).toHaveBeenCalled();
  });

  it("open threads refundFp (Flintstone airbag) through to the chain, defaulting 0", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    await s.open("BTC", 1, 100, 1_000_000, 60, 200_000, 0, 0, 0, 200_000);
    expect(vi.mocked(chain.open).mock.calls[0][9]).toBe(200_000); // refundFp stamped on-chain at open
    await s.open("BTC", 1, 100, 1_000_000, 60, 200_000);
    expect(vi.mocked(chain.open).mock.calls[1][9] ?? 0).toBe(0); // every other car: no airbag
  });

  it("walletSol() reads the owner wallet's native SOL on wSOL (wallet panel display)", async () => {
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 250_000_000n, stake: 0n })) });
    const s = createGameSession({ mint: new PublicKey("So11111111111111111111111111111111111111112"), onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    expect(await s.walletSol()).toBe(250_000_000n);
  });

  it("walletSol() reads the wallet's stake token (e.g. USDC) on any other mint", async () => {
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 250_000_000n, stake: 7_000_000n })) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    expect(await s.walletSol()).toBe(7_000_000n);
  });

  // the round the crank filled: entry, deadline and the open's spread come from the fill
  const filled = {
    status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: -2_000n, dir: 1, lev: 2000,
    entryRaw: 6_000_100n, entryExpo: 2, entryHuman: 60001, entryTs: 100, exitRaw: 77n, exitHuman: 0, exitTs: 0, deadlineTs: 160,
  };
  const openedAt = (snap: typeof filled) => vi.fn(async () => ({
    entryRaw: snap.entryRaw, entryExpo: snap.entryExpo, entryHuman: snap.entryHuman, entryTs: snap.entryTs, deadlineTs: snap.deadlineTs, feed: "F", snap, slot: 90,
  }));

  it("open resolves with the fill: the filled round is liveRound, no extra read", async () => {
    const chain = fakeChain({ open: openedAt(filled) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    vi.mocked(chain.readRound).mockClear();
    const opened = await s.open("BTC", 1, 2000, 1_000_000, 60, 200_000);
    expect(opened.entryHuman).toBe(60001);
    expect(s.liveRound()).toEqual(filled);
    expect(chain.readRound).toHaveBeenCalledTimes(1); // the stale-round reconcile only
  });

  it("an open whose first answer is already a settle ends the round once", async () => {
    const settled = { ...filled, status: 2, outcome: 2, outcomeName: "liq", exitHuman: 59000 };
    const onSettled = vi.fn();
    const s = createGameSession({ mint: MINT, onSettled, injectChain: fakeChain({ open: openedAt(settled) }), injectAddress: "Fake111" });
    await s.init();
    await s.open("BTC", 1, 2000, 1_000_000, 60, 200_000);
    await tick();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ outcomeName: "liq", exitHuman: 59000 }));
    expect(s.liveRound()).toBeNull();
  });

  it("exposes an adopted open Highway round after reconnect", async () => {
    const open = {
      status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n,
      dir: -1, lev: 250, entryRaw: 60_000n, entryExpo: 8, entryHuman: 60000,
      entryTs: 100, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs: -123,
    };
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      readRound: vi.fn(async () => open),
    });
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "Fake111" })),
      reconnect: vi.fn(async () => ({ address: "Fake111" })),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => "Fake111",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port, injectChain: chain, injectAddress: "Fake111" });
    expect(await s.reconnect()).toBe(true);
    expect(port.connect).not.toHaveBeenCalled();
    expect(s.liveRound()).toEqual(open);
  });

  it("adopting a session whose round waits for its fill takes the filled round", async () => {
    const waiting = { ...filled, status: 3, entryRaw: 0n, entryHuman: 0, deadlineTs: 0, exitTs: 88 };
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      readRound: vi.fn(async () => waiting),
      awaitPending: vi.fn(async () => filled),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    expect(chain.awaitPending).toHaveBeenCalledTimes(1);
    expect(s.liveRound()).toEqual(filled);
  });

  it("noteLeverage drives the coalesced on-chain lever once delegated", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    s.noteLeverage(1000);
    await tick(); await tick();
    expect(chain.lever).toHaveBeenCalledWith(1000);
  });

  it("a new round starts the lever sync at its own leverage (the last round's value is sent again)", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    s.noteLeverage(500);
    await tick(); await tick();
    await s.close();
    await s.open("BTC", 1, 200, 1_000_000, 60, 200_000);
    s.noteLeverage(200); // the round's own leverage: nothing to send
    await tick(); await tick();
    s.noteLeverage(500);
    await tick(); await tick();
    expect(vi.mocked(chain.lever).mock.calls.map((c) => c[0])).toEqual([500, 500]);
  });

  it("a lever or flip that fills hands the chain's segment to onFilled; a settle never does", async () => {
    const onFilled = vi.fn();
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), onFilled, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    s.noteLeverage(2000);
    await tick(); await tick();
    expect(onFilled).toHaveBeenCalledWith(expect.objectContaining({ banked: 0n, dir: 1, lev: 2000, entryHuman: 60000 }));
    await s.flip(-1);
    expect(onFilled).toHaveBeenLastCalledWith(expect.objectContaining({ dir: -1, lev: 100 }));
    vi.mocked(chain.flip).mockResolvedValueOnce({ settled: true, outcome: 2, outcomeName: "liq", payout: 0n, exitRaw: 0n, exitHuman: 1, balance: 0n, deadlineTs: 0 });
    await s.flip(1);
    expect(onFilled).toHaveBeenCalledTimes(2);
  });

  it("noteLeverage is a no-op before the session is delegated", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    s.noteLeverage(1000);
    await tick(); await tick();
    expect(chain.lever).not.toHaveBeenCalled();
  });

  it("a terminal-first background lever fires onSettled", async () => {
    let observedExit = 0;
    const onSettled = vi.fn((info: SettledInfo) => { observedExit = info.exitHuman; });
    const chain = fakeChain({
      lever: vi.fn(async () => ({ settled: true as const, outcome: 2, outcomeName: "liq", payout: 0n, exitRaw: 0n, exitHuman: 60000, balance: 4_000_000n, deadlineTs: 0 })),
    });
    const s = createGameSession({ mint: MINT, onSettled, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    s.noteLeverage(2000);
    await tick(); await tick();
    expect(observedExit).toBe(60000);
    expect(s.balance()).toBe(4_000_000n);
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ outcome: 2, outcomeName: "liq", payout: 0n, exitHuman: 60000 }));
  });

  it("caches a terminal flip balance without another RPC read", async () => {
    const chain = fakeChain({
      flip: vi.fn(async () => ({
        settled: true as const,
        outcome: 0,
        outcomeName: "cashout",
        payout: 2_000_000n,
        exitRaw: 60_500n,
        exitHuman: 60_500,
        balance: 6_000_000n,
        deadlineTs: 0,
      })),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();

    await s.flip(-1);

    expect(s.balance()).toBe(6_000_000n);
  });

  it("close caches the settled balance", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    const res = await s.close();
    expect(res.payout).toBe(1_500_000n);
    expect(s.balance()).toBe(4_500_000n);
  });

  it("a cash-out nobody filled in its window goes once more", async () => {
    const settled = { outcome: 0, outcomeName: "cashout", payout: 1_500_000n, exitRaw: 0n, exitHuman: 0, balance: 4_500_000n, deadlineTs: 0 };
    const close = vi.fn().mockRejectedValueOnce(new FillMissedError("close")).mockResolvedValueOnce(settled);
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: fakeChain({ close }), injectAddress: "Fake111" });
    await s.init();
    expect((await s.close()).payout).toBe(1_500_000n);
    expect(close).toHaveBeenCalledTimes(2);
    expect(s.balance()).toBe(4_500_000n);
  });

  it("a second missed fill surfaces, and other failures never go again", async () => {
    const missed = new FillMissedError("close");
    const close = vi.fn(async () => { throw missed; });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: fakeChain({ close: close as any }), injectAddress: "Fake111" });
    await s.init();
    await expect(s.close()).rejects.toBe(missed);
    expect(close).toHaveBeenCalledTimes(2);

    const other = new Error("tx 5x not confirmed within 30s");
    const close2 = vi.fn(async () => { throw other; });
    const s2 = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: fakeChain({ close: close2 as any }), injectAddress: "Fake111" });
    await s2.init();
    await expect(s2.close()).rejects.toBe(other);
    expect(close2).toHaveBeenCalledTimes(1);
  });

  it("one request at a time: a cash-out waits for the lever still waiting on its fill", async () => {
    const order: string[] = [];
    let fillLever!: () => void;
    const chain = fakeChain({
      lever: vi.fn(() => new Promise<any>((r) => {
        fillLever = () => { order.push("lever"); r({ settled: false, banked: 0n, dir: 1, lev: 1000, entryHuman: 60000 }); };
      })),
      close: vi.fn(async () => {
        order.push("close");
        return { outcome: 0, outcomeName: "cashout", payout: 1_500_000n, exitRaw: 0n, exitHuman: 0, balance: 4_500_000n, deadlineTs: 0 };
      }),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    s.noteLeverage(1000);
    await tick();
    const closing = s.close();
    await tick(); await tick();
    expect(chain.close).not.toHaveBeenCalled();
    fillLever();
    await closing;
    expect(order).toEqual(["lever", "close"]);
  });

  it("endSession undelegates and clears the delegated flag", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    await s.endSession();
    expect(chain.commitAndUndelegate).toHaveBeenCalled();
    expect(s.delegated()).toBe(false);
  });

  it("slices the bet's worst-case payout off the pot before delegating, sweeps after undelegate", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(50_000_000, 10_000_000); // buy-in 0.05 SOL, bet 0.01 SOL
    expect(chain.sliceFromPot).toHaveBeenCalledWith(maxPayoutBase(10_000_000) * SESSION_TILL_ROUNDS); // session bankroll = N × one round's max payout
    expect((chain.sliceFromPot as any).mock.invocationCallOrder[0])
      .toBeLessThan((chain.delegate as any).mock.invocationCallOrder[0]);
    await s.endSession();
    // the LAST sweep is endSession's (ensureSession also sweeps once, up front, to self-heal strands)
    expect((chain.commitAndUndelegate as any).mock.invocationCallOrder[0])
      .toBeLessThan((chain.sweepTill as any).mock.invocationCallOrder.at(-1));
  });

  it("init() adopts a still-delegated session (log-out→log-in mid-session) so cash-out sees live ER state", async () => {
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      readPlayerBalance: vi.fn(async (onEr?: boolean) => (onEr ? 7_000_000n : 1n)),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    expect(await s.init()).toBe(7_000_000n); // the ER copy, not the stale L1 one
    expect(s.delegated()).toBe(true);
  });

  it("ensureSession fails fast with a player-friendly error when the wallet has no SOL (fresh Privy wallet)", async () => {
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 0n, stake: 0n })) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await expect(s.ensureSession(100_000_000, 10_000_000)).rejects.toMatchObject({ code: "wallet_unfunded" });
    expect(chain.buyIn).not.toHaveBeenCalled();
    expect(chain.sliceFromPot).not.toHaveBeenCalled();
  });

  it("ensureSession fails fast when the stake-token wallet can't cover the buy-in", async () => {
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 1_000_000_000n, stake: 0n })) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await expect(s.ensureSession(100_000_000, 10_000_000)).rejects.toMatchObject({ code: "wallet_unfunded" });
    expect(chain.buyIn).not.toHaveBeenCalled();
  });

  it("under the wSOL mint, SOL must cover the buy-in itself (wrap pulls native SOL)", async () => {
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 50_000_000n, stake: 0n })) });
    const wsol = new PublicKey("So11111111111111111111111111111111111111112");
    const s = createGameSession({ mint: wsol, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await expect(s.ensureSession(100_000_000, 10_000_000)).rejects.toMatchObject({ code: "wallet_unfunded" });
    expect(chain.wrapForBuyIn).not.toHaveBeenCalled();
  });

  it("skips the stake check when the play balance is already funded (no buy-in needed)", async () => {
    const chain = fakeChain({
      readPlayerBalance: vi.fn(async () => 500_000_000n),
      walletFunds: vi.fn(async () => ({ sol: 100_000_000n, stake: 0n })),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(100_000_000, 10_000_000); // no throw: fees covered, buy-in not needed
    expect(chain.buyIn).not.toHaveBeenCalled();
    expect(chain.delegate).toHaveBeenCalled();
  });

  it("reconnect() silently restores a returning session (port.reconnect resolves) and reads the balance", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 4_000_000n) });
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      reconnect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => "PrivyAddr1111",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port, injectChain: fakeChain({ readPlayerBalance: vi.fn(async () => 4_000_000n) }) });
    void chain;
    expect(await s.reconnect()).toBe(true);
    expect(port.reconnect).toHaveBeenCalled();
    expect(port.connect).not.toHaveBeenCalled(); // silent path — never triggers a login modal
    expect(s.balance()).toBe(4_000_000n);
  });

  it("reconnect() returns false (and stays untouched) when there is no session to restore", async () => {
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      reconnect: vi.fn(async () => null),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => null,
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port });
    expect(await s.reconnect()).toBe(false);
    expect(port.connect).not.toHaveBeenCalled();
    expect(s.balance()).toBe(0n);
  });

  it("re-adopted session that can't cover the bet is quietly ended + rebuilt with a wallet top-up", async () => {
    // Live-hit: after a few rounds the delegated ledger dropped below the bet; adopt had no
    // top-up path (a delegated ledger can't buy in) so GO bounced "Not enough SOL" while the
    // wallet held plenty. The bet must flow from the wallet: end the session, rebuild, top up.
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      readPlayerBalance: vi.fn(async () => 40_000n), // covers neither the 1_000_000 stake nor a round
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.commitAndUndelegate).toHaveBeenCalled(); // old session ended under the hood
    expect(chain.buyIn).toHaveBeenCalledWith(5_000_000);  // topped up from the wallet (5-bet buffer)
    expect(chain.delegate).toHaveBeenCalled();            // fresh session carved + delegated
    expect(s.delegated()).toBe(true);
  }, 15_000);

  it("falls back to L1 truth when the ER clone lags right after delegation (stale-0 read)", async () => {
    // The ER serves stale copies around (un)delegation — a bare post-delegate ER read
    // returned 0 for a funded player and GO bounced with "Not enough SOL" (live-hit).
    const chain = fakeChain({
      readPlayerBalance: vi.fn(async (onEr?: boolean) => (onEr ? 0n : 5_000_000n)),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(s.balance()).toBe(5_000_000n); // L1 accounting, not the stale ER 0
  }, 15_000);

  it("ensureSession reclaims a leftover till (missed sweep) BEFORE slicing a fresh one", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.sweepTill).toHaveBeenCalled();
    expect((chain.sweepTill as any).mock.invocationCallOrder[0])
      .toBeLessThan((chain.sliceFromPot as any).mock.invocationCallOrder[0]);
  });

  it("ensureSession tops up from the wallet when the play balance is below the stake (not only when 0)", async () => {
    const chain = fakeChain({ readPlayerBalance: vi.fn(async () => 2_000_000n) }); // has 0.002, bets 0.01
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(100_000_000, 10_000_000);
    expect(chain.buyIn).toHaveBeenCalledWith(100_000_000); // topped up so the round can open
  });

  it("shrinks the bankroll slice to what the pot can host (1 round beats refusing)", async () => {
    // Pot can back ~1.5 rounds of this bet: take ONE round's worth and play — never refuse
    // while even a single round is coverable ("Tables are full" was hiding a playable table).
    const oneRound = maxPayoutBase(1_000_000);
    const chain = fakeChain({ houseAvailable: vi.fn(async () => BigInt(Math.floor(oneRound * 1.5))) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.sliceFromPot).toHaveBeenCalledWith(oneRound); // degraded from 3× to 1×
    expect(chain.delegate).toHaveBeenCalled();
  });

  it("refuses ONLY below one round's backing, and then names the actual table limit", async () => {
    // Pot can back at most a 0.02-SOL bet (23.75x lock) — a 0.05 bet must be told the limit.
    const chain = fakeChain({ houseAvailable: vi.fn(async () => BigInt(maxPayoutBase(20_000_000))) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await expect(s.ensureSession(100_000_000, 50_000_000)).rejects.toMatchObject({
      code: "bankroll_full",
      message: expect.stringContaining("0.02"),
    });
    expect(chain.sliceFromPot).not.toHaveBeenCalled();
  });

  it("keeps the full 3-round slice when the pot is roomy", async () => {
    const chain = fakeChain();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.sliceFromPot).toHaveBeenCalledWith(maxPayoutBase(1_000_000) * SESSION_TILL_ROUNDS);
  });

  it("stages a buffer of several bets so the heavy rebuild stays rare (capped by the wallet)", async () => {
    // buy-in floor 2M, bet 1M → buffer target = 5 bets = 5M, wallet can spare only 3.5M → 3.5M
    const chain = fakeChain({ walletFunds: vi.fn(async () => ({ sol: 1_000_000_000n, stake: 3_500_000n })) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    expect(chain.buyIn).toHaveBeenCalledWith(3_500_000);
  });

  it("logout() disconnects the wallet port so the next sign-in starts fresh (Privy account switch)", async () => {
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => "PrivyAddr1111",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port });
    await s.logout();
    expect(port.disconnect).toHaveBeenCalled();
    expect(s.delegated()).toBe(false);
    expect(s.balance()).toBe(0n);
  });

  it("logout() reports a Privy disconnect failure instead of pretending sign-out completed", async () => {
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      disconnect: vi.fn(async () => { throw new Error("privy_down"); }),
      currentAddress: () => "PrivyAddr1111",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port });
    await expect(s.logout()).rejects.toThrow("privy_down");
    expect(port.disconnect).toHaveBeenCalled();
    expect(s.balance()).toBe(0n);
  });

  it("loginFresh() signs the wallet out FIRST, then rebuilds — the gate's SIGN IN always offers the account picker", async () => {
    // A persisted Privy session makes connect() silently resume the previous account; the
    // gate's SIGN IN must clear it so the login modal (the account chooser) always shows.
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr2222" })),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => "PrivyAddr2222",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port, injectChain: fakeChain({ readPlayerBalance: vi.fn(async () => 7_000_000n) }) });
    await s.init();
    expect(await s.loginFresh()).toBe(7_000_000n); // the NEW account's balance, freshly read
    expect(port.disconnect).toHaveBeenCalled();
    expect(s.delegated()).toBe(false);
  });

  it("signMessage delegates to the wallet port", async () => {
    const signed = new Uint8Array([9, 8, 7]);
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      disconnect: vi.fn(async () => {}),
      currentAddress: () => "PrivyAddr1111",
      signMessage: vi.fn(async (_m: Uint8Array) => signed),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port });
    expect(await s.signMessage(new TextEncoder().encode("hi"))).toEqual(signed);
    expect(port.signMessage).toHaveBeenCalled();
  });

  it("loginFresh() propagates a failed sign-out — never falls through to silently resume the old account", async () => {
    const port = {
      kind: "web-standard" as const,
      connect: vi.fn(async () => ({ address: "PrivyAddr1111" })),
      disconnect: vi.fn(async () => { throw new Error("privy_logout_timeout"); }),
      currentAddress: () => "PrivyAddr1111",
      signMessage: vi.fn(async () => new Uint8Array()),
      signTransaction: vi.fn(async (b64: string) => b64),
    };
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), port });
    await expect(s.loginFresh()).rejects.toThrow("privy_logout_timeout");
    expect(port.connect).not.toHaveBeenCalled(); // the session we failed to clear must NOT be resumed
  });

  it("tableLimit() inverts max_payout exactly: largest stake whose lock fits pot+till", async () => {
    // 0.4875 SOL pot → 0.02 SOL limit (at the 5% edge this was the live devnet 0.475 SOL pot that surfaced the table-limit message)
    const chain = fakeChain({ houseAvailable: vi.fn(async () => 487_500_000n) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    const lim = Number((await s.tableLimit())!);
    expect(lim).toBe(20_000_000);
    expect(maxPayoutBase(lim)).toBeLessThanOrEqual(487_500_000);
    expect(maxPayoutBase(lim + 1)).toBeGreaterThan(487_500_000);
  });

  it("tableLimit() counts the session till buffer alongside the pot", async () => {
    const chain = fakeChain({
      houseAvailable: vi.fn(async () => 243_750_000n),
      tillAvailable: vi.fn(async () => 243_750_000n),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    expect(Number((await s.tableLimit())!)).toBe(20_000_000);
  });

  it("tableLimit() is null when the read fails (caller keeps the last cap)", async () => {
    const chain = fakeChain({ houseAvailable: vi.fn(async () => { throw new Error("rpc down"); }) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    expect(await s.tableLimit()).toBeNull();
  });
});

describe("round identity — the previous round's settled corpse must not settle THIS round", () => {
  // The ER router has no read-after-write guarantee across nodes: right after `open`,
  // reads can still serve the PREVIOUS round's settled state (status 2). Live-hit as
  // phantom "Settled at ×…" toasts that killed brand-new rounds ~seconds after GO,
  // leaving the real round to run orphaned until the crank reaped it.
  const snap = (deadlineTs: number, over: Record<string, unknown> = {}) => ({
    status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n, dir: 1, lev: 50,
    entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: deadlineTs, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs, ...over,
  });
  const corpse = (deadlineTs: number) => snap(deadlineTs, { status: 2, outcome: 3, outcomeName: "time", payout: 47_000_000n });

  it("poll() suppresses a settled snap whose deadlineTs is not this round's", async () => {
    // reconcile-read (pre-open), stale corpse, real settle
    const reads = [corpse(1000), corpse(1000), corpse(2000)];
    const chain = fakeChain({
      open: vi.fn(async () => ({ entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, deadlineTs: 2000, feed: "F" })),
      readRound: vi.fn(async () => reads.shift() ?? corpse(2000)),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    expect(await s.poll()).toBeNull();               // previous round's corpse → suppressed
    expect((await s.poll())?.status).toBe(2);        // THIS round's settle → surfaced
  });

  it("a lever fetch that raced onto the corpse does NOT fire onSettled; the real settle does", async () => {
    // The guard keys on owner+deadline_ts (see roundKey): the corpse (a DIFFERENT round, an older
    // deadline) is swallowed; THIS round's settle (matching deadline) fires.
    let leverResult: any = { settled: true, outcome: 3, outcomeName: "time", payout: 47_000_000n, exitRaw: 0n, exitHuman: 0, balance: 1n, entryTs: 1000, entryRaw: 8_100_000_000n, deadlineTs: 1000 };
    const chain = fakeChain({
      delegationState: vi.fn(async () => "reuse" as const),
      open: vi.fn(async () => ({ entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: 2000, deadlineTs: 2000, feed: "F" })),
      readRound: vi.fn(async () => snap(2000)),
      lever: vi.fn(async () => leverResult),
    });
    const onSettled = vi.fn();
    const s = createGameSession({ mint: MINT, onSettled, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);

    s.noteLeverage(40);
    await tick(); await tick();
    expect(onSettled).not.toHaveBeenCalled();        // corpse (round @1000 ≠ round @2000) swallowed

    leverResult = { ...leverResult, entryTs: 2000, entryRaw: 8_100_000_000n, deadlineTs: 2000 };
    s.noteLeverage(30);
    await tick(); await tick();
    expect(onSettled).toHaveBeenCalledTimes(1);      // genuine settle of THIS round
  });

  it("poll surfaces a crank settle after a flip re-anchored the entry (rounds must never stick open)", async () => {
    // REGRESSION (live P0): flip/lever REWRITE round.entry_raw on-chain (the mid-round re-anchor,
    // lib.rs:754/:820); deadline_ts is written once at open and never again. A round identity that
    // folds entry_raw in false-mismatches every post-flip settle — poll() then discards the genuine
    // crank/deadline settle and the round sticks OPEN in the HUD forever (the user-reported bug).
    const DL = 2222;
    const settle = snap(DL, { entryRaw: 60_500n, entryTs: 1111, status: 2, outcome: 3,   // re-anchored, then crank-settled
                              outcomeName: "time", payout: 47_000_000n });
    const reads = [null]; // open: reconcile (nothing stale)
    const chain = fakeChain({
      open: vi.fn(async () => ({ entryRaw: 60_000n, entryExpo: 8, entryHuman: 60000, entryTs: 1111, deadlineTs: DL, feed: "F" })),
      readRound: vi.fn(async () => (reads.length ? reads.shift()! : settle)), // post-open reads = the re-anchored settle
      flip: vi.fn(async () => ({ settled: false as const, banked: 0n, dir: -1, lev: 50, entryHuman: 60005 })), // re-anchor, still open
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    await s.flip(-1); // re-anchors entry_raw on-chain (60_000n → 60_500n); round stays open
    const settled = await s.poll();
    expect(settled).not.toBeNull();       // the genuine settle of THIS round must surface (was null — the bug)
    expect(settled?.status).toBe(2);
    expect(settled?.outcomeName).toBe("time");
  });

  it("a background lever settle after a flip re-anchored the entry fires onSettled (not 'ignored stale settle')", async () => {
    // Same re-anchor root cause on the lever guard (game-session.ts:136): a genuine lever-triggered
    // settle carries the re-anchored entry_raw, so a composite-key guard drops it as a stale corpse.
    // Identity keyed on owner+deadline_ts recognizes it as THIS round → onSettled fires.
    const DL = 2222;
    const openLive = snap(DL, { entryRaw: 60_000n, entryTs: 1111 });
    const reads = [null]; // open: reconcile (curKey comes from the fill at entry_raw 60_000n)
    const onSettled = vi.fn();
    const chain = fakeChain({
      readPlayerBalance: vi.fn(async (onEr?: boolean) => (onEr ? 5_000_000n : 0n)), // funded ER clone → no post-delegate poll wait
      open: vi.fn(async () => ({ entryRaw: 60_000n, entryExpo: 8, entryHuman: 60000, entryTs: 1111, deadlineTs: DL, feed: "F" })),
      readRound: vi.fn(async () => (reads.length ? reads.shift()! : openLive)),
      flip: vi.fn(async () => ({ settled: false as const, banked: 0n, dir: -1, lev: 50, entryHuman: 60005 })),
      // the lever hits terminal after its own re-anchor: settle carries entry_raw 60_500n (≠ curKey's 60_000n)
      lever: vi.fn(async () => ({ settled: true as const, outcome: 3, outcomeName: "time", payout: 47_000_000n, exitRaw: 0n, exitHuman: 0, balance: 4_000_000n, entryTs: 1111, entryRaw: 60_500n, deadlineTs: DL })),
    });
    const s = createGameSession({ mint: MINT, onSettled, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000); // delegate so noteLeverage drives the on-chain lever
    await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    await s.flip(-1); // re-anchors entry_raw on-chain
    s.noteLeverage(30);
    await tick(); await tick();
    expect(onSettled).toHaveBeenCalledTimes(1); // the genuine settle of THIS round (was dropped as stale — the bug)
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ outcomeName: "time", payout: 47_000_000n }));
  });
});

describe("open() retry after an uncertain confirm must not settle the round it just opened", () => {
  // A round that OPENED on-chain but whose confirmation flaked makes main retry session.open().
  // The reconcile at open()'s top must recognize that in-flight round by its identity and ADOPT
  // it — never CLOSE it as a stale corpse — or the retry instantly settles the player's fresh round.
  const live = {
    status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n, dir: 1, lev: 50,
    entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: 555, exitRaw: 777n, exitHuman: 0, exitTs: 0, deadlineTs: 5000,
  };
  // reads.shift() but keep an explicit null distinct from "array empty" (?? would swallow the null)
  const reader = (reads: (typeof live | null)[]) => vi.fn(async () => (reads.length ? reads.shift()! : live));

  it("adopts the just-opened round on the retry (no close, no re-open)", async () => {
    let opens = 0;
    // attempt-1 reconcile (nothing yet) → attempt-1 post-reject capture → attempt-2 reconcile
    const chain = fakeChain({
      open: vi.fn(async () => {
        opens++;
        if (opens === 1) throw new Error("confirm timeout"); // landed on-chain but unconfirmed
        throw new Error("must not re-open — the in-flight round must be adopted");
      }),
      readRound: reader([null, live, live]),
      close: vi.fn(async () => { throw new Error("must NOT settle the fresh round"); }) as any,
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "OwnerA" });
    await s.init();
    await expect(s.open("SOL", 1, 50, 1_000_000, 60, 200_000)).rejects.toThrow("confirm timeout"); // attempt-1
    const opened = await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);                              // attempt-2 → adopt
    expect(opened.deadlineTs).toBe(5000);
    expect(opened.entryHuman).toBe(81);
    expect(chain.close).not.toHaveBeenCalled(); // never settled our own fresh round
    expect(opens).toBe(1);                       // never re-opened — adopted the in-flight round
  });

  it("a retry whose round still waits for its fill waits for it, then adopts it", async () => {
    let opens = 0;
    const waiting = { ...live, status: 3, entryRaw: 0n, entryHuman: 0, deadlineTs: 0, exitTs: 700 };
    const chain = fakeChain({
      open: vi.fn(async () => { if (++opens === 1) throw new Error("confirm timeout"); throw new Error("must not re-open"); }),
      readRound: reader([null, waiting, waiting]),
      awaitPending: vi.fn(async () => live),
      close: vi.fn(async () => { throw new Error("must NOT settle the fresh round"); }) as any,
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "OwnerA" });
    await s.init();
    await expect(s.open("SOL", 1, 50, 1_000_000, 60, 200_000)).rejects.toThrow("confirm timeout");
    const opened = await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    expect(chain.awaitPending).toHaveBeenCalledTimes(1);
    expect(opened.deadlineTs).toBe(5000);
    expect(chain.close).not.toHaveBeenCalled();
    expect(s.liveRound()).toEqual(live);
  });

  it("an open the crank never filled hands the stake back: the retry opens fresh", async () => {
    let opens = 0;
    const chain = fakeChain({
      open: vi.fn(async () => {
        if (++opens === 1) throw new FillMissedError("open");
        return { entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: 555, deadlineTs: 5000, feed: "F" };
      }),
      readRound: reader([null, null]),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "OwnerA" });
    await s.init();
    await expect(s.open("SOL", 1, 50, 1_000_000, 60, 200_000)).rejects.toBeInstanceOf(FillMissedError);
    expect((await s.open("SOL", 1, 50, 1_000_000, 60, 200_000)).deadlineTs).toBe(5000);
    expect(opens).toBe(2);
  });

  it("still settles a genuinely stale PRIOR round (the legitimate reconcile is preserved)", async () => {
    // No uncertain attempt happened (pendingOpenKey null), so an open round found at entry is a real
    // leftover corpse from a prior session — it must be closed so a fresh round can start.
    const stale = { ...live, deadlineTs: 4000, entryTs: 444, exitRaw: 666n };
    const chain = fakeChain({
      readRound: reader([stale, live, live]), // reconcile sees the stale round → close, then the new round
      open: vi.fn(async () => ({ entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: 555, deadlineTs: 5000, feed: "F" })),
    });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "OwnerA" });
    await s.init();
    const opened = await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    expect(chain.close).toHaveBeenCalledTimes(1); // the prior corpse was settled
    expect(opened.deadlineTs).toBe(5000);
  });
});

describe("live pushes: the ER pushes the round and play balance, L1 the wallet", () => {
  const snap = (deadlineTs: number, over: Record<string, unknown> = {}) => ({
    status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n, dir: 1, lev: 50,
    entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: deadlineTs, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs, ...over,
  });
  type Handlers = { onRound(s: any, slot?: number): void; onBalance(b: bigint, slot?: number): void };
  function watched(over: Partial<ChainRound> = {}) {
    let on: Handlers | null = null;
    const off = vi.fn();
    const chain = fakeChain({ watchSession: vi.fn((h: Handlers) => { on = h; return off; }), readPlayerBalance: vi.fn(async () => 5_000_000n), ...over });
    return { chain, off, push: () => on! };
  }
  // a delegated session with THIS round open at deadline 2000
  async function racing(over: Partial<ChainRound> = {}) {
    const w = watched({
      open: vi.fn(async () => ({ entryRaw: 8_100_000_000n, entryExpo: 8, entryHuman: 81, entryTs: 2000, deadlineTs: 2000, feed: "F" })),
      readRound: vi.fn(async () => snap(2000)),
      ...over,
    });
    const onSettled = vi.fn();
    const onBalance = vi.fn();
    const s = createGameSession({ mint: MINT, onSettled, onBalance, injectChain: w.chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    await s.open("SOL", 1, 50, 1_000_000, 60, 200_000);
    return { ...w, s, onSettled, onBalance };
  }

  it("starts one session watch once delegated, and stops it at cash-out", async () => {
    const { chain, off } = watched();
    const session = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await session.init();
    expect(chain.watchSession).not.toHaveBeenCalled(); // nothing on the ER yet
    await session.ensureSession(2_000_000, 1_000_000);
    expect(chain.watchSession).toHaveBeenCalledTimes(1);
    vi.mocked(chain.delegationState).mockResolvedValue("reuse");
    await session.ensureSession(2_000_000, 1_000_000); // riding the same session
    expect(chain.watchSession).toHaveBeenCalledTimes(1);
    await session.endSession();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("adopting a live session at sign-in starts the watch; logging out stops it", async () => {
    const { chain, off } = watched({ delegationState: vi.fn(async () => "reuse" as const) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    expect(chain.watchSession).toHaveBeenCalledTimes(1);
    await s.logout();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("a play balance push sets balance() and tells onBalance; the same value again is quiet", async () => {
    const { chain, push } = watched();
    const onBalance = vi.fn();
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), onBalance, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    push().onBalance(7_000_000n, 5);
    expect(s.balance()).toBe(7_000_000n);
    expect(onBalance).toHaveBeenCalledWith(7_000_000n);
    push().onBalance(7_000_000n, 6);
    expect(onBalance).toHaveBeenCalledTimes(1);
  });

  it("while a round is open the play balance holds its pre-race value: the stake sits in the round", async () => {
    const { s, push, onBalance } = await racing();
    expect(s.balance()).toBe(5_000_000n);
    push().onBalance(4_000_000n, 10); // open debited the stake
    expect(s.balance()).toBe(5_000_000n);
    expect(onBalance).not.toHaveBeenCalled();
  });

  it("a settle push releases the hold with the play balance pushed in the settle's slot, before onSettled", async () => {
    const { s, push, onBalance, onSettled } = await racing();
    push().onBalance(4_000_000n, 10);
    push().onBalance(6_500_000n, 20); // the settle's credit, pushed ahead of the round
    push().onRound(snap(2000, { status: 2, payout: 2_500_000n }), 20);
    expect(s.balance()).toBe(6_500_000n);
    expect(onBalance).toHaveBeenCalledWith(6_500_000n);
    expect(onBalance.mock.invocationCallOrder[0]).toBeLessThan(onSettled.mock.invocationCallOrder[0]);
  });

  it("a settle push ahead of its play balance keeps the pre-race value (never the stake-less one) until that push lands", async () => {
    const { s, push, onBalance } = await racing();
    push().onBalance(4_000_000n, 10);
    push().onRound(snap(2000, { status: 2, payout: 2_500_000n }), 20);
    expect(s.balance()).toBe(5_000_000n);
    expect(onBalance).not.toHaveBeenCalled();
    push().onBalance(6_500_000n, 20);
    expect(s.balance()).toBe(6_500_000n);
  });

  it("after a pushed settle balance, refreshBalance on the ER keeps it (an ER read can serve the pre-settle state)", async () => {
    const { s, push, chain } = await racing();
    push().onBalance(6_500_000n, 20);
    push().onRound(snap(2000, { status: 2, payout: 2_500_000n }), 20);
    vi.mocked(chain.readPlayerBalance).mockClear().mockResolvedValue(4_000_000n);
    expect(await s.refreshBalance(true)).toBe(6_500_000n);
    expect(chain.readPlayerBalance).not.toHaveBeenCalled();
  });

  it("an ER read that resolves after a push is dropped: the push is newer", async () => {
    const { s, push, chain } = await racing();
    push().onRound(snap(2000, { status: 2, payout: 2_500_000n }), 20); // its play balance not pushed yet
    let resolveRead!: (b: bigint) => void;
    vi.mocked(chain.readPlayerBalance).mockImplementationOnce(() => new Promise((r) => { resolveRead = r; }));
    const read = s.refreshBalance(true);
    push().onBalance(6_500_000n, 20);
    resolveRead(4_000_000n); // a stale node
    expect(await read).toBe(6_500_000n);
    expect(s.balance()).toBe(6_500_000n);
  });

  it("a cash-out ends the hold: its balance stands and later pushes apply", async () => {
    const { s, push } = await racing();
    push().onBalance(4_000_000n, 10);
    await s.close();
    expect(s.balance()).toBe(4_500_000n); // the close's own read
    push().onBalance(4_600_000n, 30);
    expect(s.balance()).toBe(4_600_000n);
  });

  it("a settle push for THIS round ends it once (the crank settled it, no poll needed)", async () => {
    const { s, push, onSettled } = await racing();
    const settled = snap(2000, { status: 2, outcome: 2, outcomeName: "liq", payout: 0n, exitHuman: 80.5 });
    push().onRound(settled);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ outcome: 2, outcomeName: "liq", payout: 0n, exitHuman: 80.5 }));
    expect(s.liveRound()).toBeNull();
    push().onRound(settled); // the ER pushes again (e.g. a no-op crank tick)
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("a settle push from the previous round's corpse ends nothing", async () => {
    const { s, push, onSettled } = await racing();
    push().onRound(snap(1000, { status: 2, outcome: 3, outcomeName: "time" }));
    expect(onSettled).not.toHaveBeenCalled();
    expect(s.liveRound()?.deadlineTs).toBe(2000);
  });

  it("a live push of THIS round refreshes liveRound; one of another round is ignored", async () => {
    const { s, push } = await racing();
    push().onRound(snap(2000, { lev: 500, dir: -1 }));
    expect(s.liveRound()).toMatchObject({ lev: 500, dir: -1 });
    push().onRound(snap(1000, { lev: 9 }));
    expect(s.liveRound()?.lev).toBe(500);
  });

  it("a push of THIS round waiting on a fill (status 4) keeps it live; it is not a settle", async () => {
    const { s, push, onSettled } = await racing();
    push().onRound(snap(2000, { status: 4, lev: 500 }));
    expect(onSettled).not.toHaveBeenCalled();
    expect(s.liveRound()).toMatchObject({ status: 4, lev: 500 });
  });

  it("before any round, a settled push ends nothing", async () => {
    const { chain, push } = watched();
    const onSettled = vi.fn();
    const s = createGameSession({ mint: MINT, onSettled, injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    await s.ensureSession(2_000_000, 1_000_000);
    push().onRound(snap(1000, { status: 2 }));
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("onWalletChange forwards the chain's wallet push and hands back its unsubscribe", async () => {
    const off = vi.fn();
    const chain = fakeChain({ onWalletChange: vi.fn((cb: (b: bigint) => void) => { cb(12_000_000n); return off; }) });
    const s = createGameSession({ mint: MINT, onSettled: vi.fn(), injectChain: chain, injectAddress: "Fake111" });
    await s.init();
    const got: bigint[] = [];
    const unsub = s.onWalletChange((b) => got.push(b));
    expect(got).toEqual([12_000_000n]);
    unsub();
    expect(off).toHaveBeenCalled();
  });
});
