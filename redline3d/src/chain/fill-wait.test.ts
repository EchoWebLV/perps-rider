import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { awaitFill, checkFill, FillMissedError, FillTimeoutError, isLive, isPending, hasPosition, FILL_DELAY_SLOTS, FILL_WINDOW_SLOTS, PENDING_TIMEOUT_SLOTS, type FillWaitDeps } from "./fill-wait";
import type { RoundSnap } from "./chain-round";

const snap = (over: Partial<RoundSnap> = {}): RoundSnap => ({
  status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 0n, dir: 1, lev: 100,
  entryRaw: 1n, entryExpo: 8, entryHuman: 1, entryTs: 0, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs: 1000,
  ...over,
});

/** A fake round tap: `push` delivers a state the way the ER socket does. */
function fakeDeps(reads: { snap: RoundSnap | null; slot: number }[] = []) {
  const listeners = new Set<(s: RoundSnap, slot: number) => void>();
  const deps: FillWaitDeps & { push(s: RoundSnap, slot: number): void; listening(): number } = {
    listen(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    read: vi.fn(async () => reads.shift() ?? { snap: snap({ status: 4 }), slot: 0 }),
    rescue: vi.fn(async () => {}),
    push(s, slot) { listeners.forEach((cb) => cb(s, slot)); },
    listening: () => listeners.size,
  };
  return deps;
}

describe("round statuses (pending.rs)", () => {
  it("live = open or pending, a position = open or a pending action", () => {
    expect([0, 1, 2, 3, 4].map(isLive)).toEqual([false, true, false, true, true]);
    expect([0, 1, 2, 3, 4].map(hasPosition)).toEqual([false, true, false, false, true]);
    expect([0, 1, 2, 3, 4].map(isPending)).toEqual([false, false, false, true, true]);
  });

  it("mirrors the program's fill delay, window and unwind timeout", () => {
    expect(FILL_DELAY_SLOTS).toBe(12);
    expect(FILL_WINDOW_SLOTS).toBe(20);
    expect(PENDING_TIMEOUT_SLOTS).toBe(200);
  });
});

describe("awaitFill (the crank fills the request the tx recorded)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("resolves on the first state after the tx slot that is no longer pending", async () => {
    const deps = fakeDeps();
    const p = awaitFill(deps, async () => 100, { pending: 4 });
    await vi.advanceTimersByTimeAsync(0);
    deps.push(snap({ status: 4 }), 101);            // the request itself
    deps.push(snap({ status: 1, lev: 50 }), 100);   // older than the tx: the state before it
    deps.push(snap({ status: 2, outcome: 0 }), 113); // the fill
    const got = await p;
    expect(got.slot).toBe(113);
    expect(got.snap.status).toBe(2);
    expect(deps.listening()).toBe(0);
  });

  it("keeps states pushed before the tx confirmed and judges them by the tx slot", async () => {
    const deps = fakeDeps();
    let confirm!: (slot: number) => void;
    const p = awaitFill(deps, () => new Promise((r) => { confirm = r; }), { pending: 3 });
    deps.push(snap({ status: 2 }), 90);   // the previous round's settle: before the tx
    deps.push(snap({ status: 1 }), 120);  // the fill landed while the confirm poll was slow
    confirm(105);
    const got = await p;
    expect(got.slot).toBe(120);
    expect(got.snap.status).toBe(1);
  });

  it("a read after the confirm catches a fill the socket missed", async () => {
    const deps = fakeDeps([{ snap: snap({ status: 1 }), slot: 130 }]);
    const got = await awaitFill(deps, async () => 100, { pending: 3 });
    expect(got.slot).toBe(130);
  });

  it("a request nobody filled is rescued (tick / cancel_pending), then read", async () => {
    const deps = fakeDeps([
      { snap: snap({ status: 3 }), slot: 101 },  // right after the confirm
      { snap: snap({ status: 3 }), slot: 160 },  // still pending at the rescue time
      { snap: snap({ status: 0 }), slot: 170 },  // after the rescue: refunded
    ]);
    const p = awaitFill(deps, async () => 100, { pending: 3, rescueAfterMs: 3_000, giveUpMs: 15_000 });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(deps.rescue).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const got = await p;
    expect(deps.rescue).toHaveBeenCalledOnce();
    expect(got.snap.status).toBe(0);
  });

  it("gives up with FillTimeoutError when nothing ever resolves it", async () => {
    const deps = fakeDeps();
    const p = awaitFill(deps, async () => 100, { pending: 4, rescueAfterMs: 3_000, giveUpMs: 15_000 });
    const failed = expect(p).rejects.toBeInstanceOf(FillTimeoutError);
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    expect(deps.listening()).toBe(0);
  });

  it("a send that fails rejects with its own error and stops listening", async () => {
    const deps = fakeDeps();
    await expect(awaitFill(deps, async () => { throw new Error("RoundAlreadyOpen"); }, { pending: 3 })).rejects.toThrow("RoundAlreadyOpen");
    expect(deps.listening()).toBe(0);
    expect(deps.read).not.toHaveBeenCalled();
  });
});

describe("checkFill (what a resolved request means)", () => {
  it("an open is filled at status 1, or already settled at status 2; refunded (0) throws", () => {
    expect(() => checkFill("open", snap({ status: 1 }))).not.toThrow();
    expect(() => checkFill("open", snap({ status: 2 }))).not.toThrow();
    expect(() => checkFill("open", snap({ status: 0 }))).toThrow(FillMissedError);
  });

  it("a close is filled only by a settle; back at status 1 it was dropped", () => {
    expect(() => checkFill("close", snap({ status: 2 }))).not.toThrow();
    expect(() => checkFill("close", snap({ status: 1 }))).toThrow(FillMissedError);
  });

  it("a flip or lever is filled when the round shows the new side or leverage (or settled)", () => {
    expect(() => checkFill("flip", snap({ status: 1, dir: -1 }), -1)).not.toThrow();
    expect(() => checkFill("flip", snap({ status: 1, dir: 1 }), -1)).toThrow(FillMissedError);
    expect(() => checkFill("lever", snap({ status: 1, lev: 500 }), 500)).not.toThrow();
    expect(() => checkFill("lever", snap({ status: 1, lev: 100 }), 500)).toThrow(FillMissedError);
    expect(() => checkFill("lever", snap({ status: 2 }), 500)).not.toThrow();
  });

  it("FillMissedError carries a typed code and the action", () => {
    const e = new FillMissedError("close");
    expect(e.code).toBe("fill_missed");
    expect(e.action).toBe("close");
  });
});
