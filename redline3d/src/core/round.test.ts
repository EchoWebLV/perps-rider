import { describe, it, expect } from "vitest";
import { RoundEngine, SPREAD, spreadOf } from "./round";

function launched(lev = 10) {
  const r = new RoundEngine();
  r.launch({ dir: 1, lev, stake: 1, entryRaw: 100, startMs: 0 });
  return r;
}

describe("RoundEngine", () => {
  it("starts idle", () => {
    expect(new RoundEngine().snapshot(100, 0).phase).toBe("idle");
  });

  it("launch → live; equity tracks price", () => {
    const r = launched();
    const s = r.tick(101, 1000);
    expect(s.phase).toBe("live");
    expect(s.equity).toBeCloseTo(1.1, 6);
  });

  it("liquidates when equity <= LIQ", () => {
    const r = launched(50);
    const s = r.tick(98, 1000); // equity → 0
    expect(s.phase).toBe("liquidated");
    expect(s.reason).toBe("liq");
    expect(s.payout).toBe(0);
  });

  it("caps at CAP and settles", () => {
    const r = launched(1000);
    const s = r.tick(105, 1000); // equity huge → cap
    expect(s.phase).toBe("settled");
    expect(s.reason).toBe("cap");
    expect(s.equity).toBe(25); // CONFIG.CAP
  });

  it("settles on time cap", () => {
    const r = launched();
    const s = r.tick(101, 60_000); // elapsed >= MAXSEC
    expect(s.phase).toBe("settled");
    expect(s.reason).toBe("time");
  });

  it("honors a per-round maxSec over CONFIG.MAXSEC (Six Wheeler Heavy Load)", () => {
    const r = new RoundEngine();
    r.launch({ dir: 1, lev: 10, stake: 1, entryRaw: 100, startMs: 0, maxSec: 90 });
    expect(r.tick(101, 60_000).phase).toBe("live"); // past the default 60s cap — still running
    const s = r.tick(101, 90_000);
    expect(s.phase).toBe("settled");
    expect(s.reason).toBe("time");
  });

  it("previews the Highway borrow fee without time-settling", () => {
    const r = new RoundEngine();
    r.launch({
      dir: 1, lev: 250, stake: 1, entryRaw: 100, startMs: 0,
      maxSec: Number.POSITIVE_INFINITY, borrowBpsPerDay: 1,
    });
    const s = r.tick(100, 86_400_000);
    expect(s.phase).toBe("live");
    expect(s.equity).toBeCloseTo(0.975, 8);
  });

  it("banks each fee interval once when Highway leverage changes", () => {
    const r = new RoundEngine();
    r.launch({
      dir: 1, lev: 250, stake: 1, entryRaw: 100, startMs: 0,
      maxSec: Number.POSITIVE_INFINITY, borrowBpsPerDay: 1,
    });
    r.setLeverage(100, 100, 43_200_000);
    const s = r.tick(100, 86_400_000);
    expect(s.equity).toBeCloseTo(1 - 0.0125 - 0.005 - spreadOf(150), 8);
  });

  it("restores an on-chain re-anchored Highway segment", () => {
    const r = new RoundEngine();
    r.launch({
      dir: -1, lev: 150, stake: 1, entryRaw: 105, banked: 0.2,
      startMs: 10_000, maxSec: Number.POSITIVE_INFINITY, borrowBpsPerDay: 1,
    });
    expect(r.snapshot(105, 10_000).equity).toBeCloseTo(1.2, 8);
  });

  it("cashout settles with reason cashout", () => {
    const r = launched();
    r.tick(102, 1000);
    const s = r.cashout(102, 1500);
    expect(s.phase).toBe("settled");
    expect(s.reason).toBe("cashout");
    expect(s.payout).toBeCloseTo(1 * (1.2 - spreadOf(10)) * 0.975, 6); // equity 1.2 less the exit spread, edge 0.025
  });

  it("setLeverage banks the current segment and re-anchors", () => {
    const r = launched(10);
    r.tick(110, 1000); // equity 2.0 at this point
    r.setLeverage(20, 110);
    const s = r.tick(110, 1100);
    // banked = 1.0 less the spread on the 10x it added; new segment 0; lev now 20
    expect(s.lev).toBe(20);
    expect(s.equity).toBeCloseTo(2 - spreadOf(10), 6);
  });

  it("mirrors the program's spread: 0.2 bps per 1x of notional a fill moves (settle::SPREAD_FP)", () => {
    expect(SPREAD).toBe(20 / 1_000_000);
    expect(spreadOf(100)).toBeCloseTo(0.002, 12);
    expect(spreadOf(3000)).toBeCloseTo(0.06, 12);
  });

  it("a lever change pays the spread on the notional it moves, up or down", () => {
    const r = launched(100);
    r.setLeverage(300, 100);
    expect(r.snapshot(100, 0).equity).toBeCloseTo(1 - spreadOf(200), 9);
    r.setLeverage(100, 100);
    expect(r.snapshot(100, 0).equity).toBeCloseTo(1 - spreadOf(400), 9);
  });

  it("a flip pays the spread on twice its leverage; the same side again pays nothing", () => {
    const r = launched(100);
    r.setDir(-1, 100);
    expect(r.snapshot(100, 0).equity).toBeCloseTo(1 - spreadOf(200), 9);
    r.setDir(-1, 100);
    expect(r.snapshot(100, 0).equity).toBeCloseTo(1 - spreadOf(200), 9);
  });

  it("a cash-out pays the spread on the notional it closes", () => {
    const s = launched(100).cashout(100, 1000);
    expect(s.reason).toBe("cashout");
    expect(s.equity).toBeCloseTo(1 - spreadOf(100), 9);
  });

  it("a cash-out whose spread takes the equity through the floor is a wreck", () => {
    const r = new RoundEngine();
    r.launch({ dir: 1, lev: 100, stake: 1, entryRaw: 100, banked: -0.799, startMs: 0 }); // equity 0.201
    const s = r.cashout(100, 1000);
    expect(s.phase).toBe("liquidated");
    expect(s.reason).toBe("liq");
    expect(s.payout).toBe(0);
  });

  it("anchor takes the chain's fill for the segment the engine holds, and nothing else", () => {
    const r = launched(100);
    r.setDir(-1, 100); // the local flip, at the price the player saw
    expect(r.anchor({ dir: 1, lev: 100, entryRaw: 101, banked: 0 }, 0)).toBe(false); // not the side it holds
    expect(r.anchor({ dir: -1, lev: 200, entryRaw: 101, banked: 0 }, 0)).toBe(false); // not the leverage it holds
    expect(r.snapshot(100, 0).equity).toBeCloseTo(1 - spreadOf(200), 9);
    expect(r.anchor({ dir: -1, lev: 100, entryRaw: 101, banked: -0.006 }, 0)).toBe(true); // the fill landed at 101
    expect(r.snapshot(101, 0).equity).toBeCloseTo(0.994, 9);
    expect(r.snapshot(100, 0).equity).toBeCloseTo(0.994 + 100 * (1 / 101), 9); // short from 101
  });

  it("ignores ticks after settle", () => {
    const r = launched();
    r.cashout(102, 1500);
    const s = r.tick(200, 2000);
    expect(s.phase).toBe("settled");
  });
});
