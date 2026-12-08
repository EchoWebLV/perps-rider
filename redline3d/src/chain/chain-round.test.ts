import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as anchor from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import { deriveRaiderPdas, rawToHuman, roundToSnap, actionResultFromSnap, maxPayoutBase, roundKey, HIGHWAY_DURATION_SENTINEL, isHighwayRound } from "./chain-round";
import { classifyDelegateState, DelegateBusyError, seatReleaseAt, delegationSlotOf, IDLE_RELEASE_SECS, confirmSignature, createFeedCache, waitForOwners } from "./chain-round";
import { houseAvailOf, playerBalanceOf, roundSnapOf, tokenAmountOf } from "./chain-round";
import { isStalePrice } from "./chain-round";
import idlJson from "./idl/raider.json";
import { idlForProgram } from "./idl-for-program";
import type { Raider } from "./idl/raider";
import { CHAIN } from "./config";

describe("chain-round pure helpers", () => {
  it("identifies open-ended Highway rounds, also while a request waits on its fill", () => {
    expect(HIGHWAY_DURATION_SENTINEL).toBe(-1);
    expect(isHighwayRound({ status: 1, deadlineTs: -123 })).toBe(true);
    expect(isHighwayRound({ status: 4, deadlineTs: -123 })).toBe(true);
    expect(isHighwayRound({ status: 3, deadlineTs: 0 })).toBe(false); // no position before the entry fill
    expect(isHighwayRound({ status: 2, deadlineTs: -123 })).toBe(false);
    expect(isHighwayRound({ status: 1, deadlineTs: 123 })).toBe(false);
  });

  it("derives master, till, and the per-player PDAs the program expects", () => {
    const owner = new PublicKey("FP39ztVCx7FDPpou4mfPV6HyXoNVDRLEqZyvKkFgpCCM");
    const mint = new PublicKey("3TDF3grFqPJEdX4BhoCYzZuiRG6wrhKYE89wxoEg5kMX");
    const program = new PublicKey("FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv");
    const pdas = deriveRaiderPdas(program, owner, mint);
    const [player] = PublicKey.findProgramAddressSync([Buffer.from("player"), owner.toBuffer(), mint.toBuffer()], program);
    const [master] = PublicKey.findProgramAddressSync([Buffer.from("house2"), mint.toBuffer()], program);
    const [till] = PublicKey.findProgramAddressSync([Buffer.from("house2"), mint.toBuffer(), owner.toBuffer()], program);
    const [round] = PublicKey.findProgramAddressSync([Buffer.from("round"), owner.toBuffer()], program);
    expect(pdas.player.equals(player)).toBe(true);
    expect(pdas.master.equals(master)).toBe(true);
    expect(pdas.till.equals(till)).toBe(true);
    expect(pdas.round.equals(round)).toBe(true);
    expect(pdas.master.equals(pdas.till)).toBe(false); // master and till are distinct accounts
  });

  it("maxPayoutBase mirrors settle::max_payout (stake × 24.375)", () => {
    expect(maxPayoutBase(10_000_000)).toBe(243_750_000);   // 0.01 SOL → 0.24375 SOL
    expect(maxPayoutBase(100_000_000)).toBe(2_437_500_000); // 0.10 SOL → 2.4375 SOL
  });

  it("converts on-chain raw price + expo to a human float matching the feed scale", () => {
    // entry_raw 5998901507911 with |expo| 8 => ~59989.02 (same scale as feed price)
    expect(rawToHuman(5998901507911, 8)).toBeCloseTo(59989.02, 1);
    expect(rawToHuman(5998901507911, -8)).toBeCloseTo(59989.02, 1); // sign-agnostic
  });

  it("roundToSnap maps an anchor-decoded round to a typed snapshot (BN -> bigint, raw -> human)", () => {
    const fake = {
      status: 1, outcome: 0, payout: { toString: () => "0" }, banked: { toString: () => "-50000" },
      stake: { toString: () => "10000000" }, feed: new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
      dir: -1, lev: 2000, entryRaw: { toString: () => "5921756678227" }, entryExpo: 8,
      exitRaw: { toString: () => "0" }, deadlineTs: 1751000000,
    };
    const s = roundToSnap(fake);
    expect(s.status).toBe(1);
    expect(s.dir).toBe(-1);
    expect(s.lev).toBe(2000);
    expect(s.banked).toBe(-50000n); // i128 can be negative
    expect(s.stake).toBe(10_000_000n);
    expect(s.feed).toBe("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
    expect(s.outcomeName).toBe("cashout");
    expect(s.entryHuman).toBeCloseTo(59217.57, 1);
  });

  it("roundKey identifies a round by owner + deadline_ts ONLY — a re-anchored entry MUST NOT change it", () => {
    // Contract change (P0 fix): flip/lever REWRITE entry_raw/entry_expo on-chain (the mid-round
    // re-anchor); deadline_ts is written once at open and never again. Keying identity on the entry
    // snapshot made every post-flip settle look like a stale corpse — poll() discarded genuine
    // settles and rounds never closed. Identity is owner+deadline_ts, immutable for the round's life,
    // so the SAME round keeps ONE key across every re-anchor.
    const dl = 1_751_000_060;
    const atOpen = { entryTs: 1_751_000_000, entryRaw: 8_100_000_000n, deadlineTs: dl };
    const flipped = { entryTs: 1_751_000_000, entryRaw: 8_100_500_000n, deadlineTs: dl }; // entry re-anchored by a flip
    const levered = { entryTs: 1_751_000_000, entryRaw: 7_900_000_000n, deadlineTs: dl }; // and again by a lever
    expect(roundKey(flipped, "Owner1111")).toBe(roundKey(atOpen, "Owner1111")); // was the bug: these keys differed
    expect(roundKey(levered, "Owner1111")).toBe(roundKey(atOpen, "Owner1111"));
  });

  it("roundKey still keys DIFFERENT rounds apart by deadline_ts and by owner", () => {
    // Per-owner rounds are strictly serial (one Round PDA, each open gated on the prior settle), so
    // consecutive rounds never share a deadline second — deadline still separates THIS round from the
    // previous round's settled corpse (the stale-corpse guard the key exists for).
    const r = { entryTs: 111, entryRaw: 222n, deadlineTs: 333 };
    const next = { entryTs: 999, entryRaw: 888n, deadlineTs: 334 }; // the serially-next round (later deadline)
    expect(roundKey(r, "OwnerA")).toBe(roundKey(r, "OwnerA"));        // same round → same key
    expect(roundKey(r, "OwnerA")).not.toBe(roundKey(next, "OwnerA")); // next round → different key
    expect(roundKey(r, "OwnerA")).not.toBe(roundKey(r, "OwnerB"));    // different owner → different key
  });

  it("roundKey needs only deadline_ts (a settled corpse missing the entry snapshot still keys correctly)", () => {
    // flip/lever settled corpses may omit entryTs/entryRaw; identity no longer reads them, so a
    // bare { deadlineTs } keys exactly like the full round object.
    const full = { entryTs: 5, entryRaw: 9n, deadlineTs: 1000 };
    const bare = { deadlineTs: 1000 };
    expect(roundKey(bare, "O")).toBe(roundKey(full, "O"));                     // entry fields ignored → same key
    expect(roundKey(bare, "O")).not.toBe(roundKey({ deadlineTs: 2000 }, "O")); // deadline still distinguishes
  });

  it("actionResultFromSnap exposes the settled payload only when status==2", () => {
    const base = {
      status: 1, outcome: 0, outcomeName: "cashout", payout: 0n, banked: 123n, dir: 1, lev: 100,
      entryRaw: 0n, entryExpo: 8, entryHuman: 59000, entryTs: 0, exitRaw: 0n, exitHuman: 0, exitTs: 0, deadlineTs: 0,
    };
    const open = actionResultFromSnap(base, 0n);
    expect(open.settled).toBe(false);
    if (!open.settled) { expect(open.dir).toBe(1); expect(open.banked).toBe(123n); }
    const done = actionResultFromSnap({ ...base, status: 2, outcome: 2, outcomeName: "liq" }, 4_000_000n);
    expect(done.settled).toBe(true);
    if (done.settled) { expect(done.outcomeName).toBe("liq"); expect(done.balance).toBe(4_000_000n); }
  });
});

describe("isStalePrice (RaiderError::StalePrice, #6000)", () => {
  it("matches the custom code confirmSignature reports and anchor's error name", () => {
    expect(isStalePrice(new Error('tx 5x failed: {"InstructionError":[0,{"Custom":6000}]}'))).toBe(true);
    expect(isStalePrice(new Error("AnchorError occurred. Error Code: StalePrice. Error Number: 6000."))).toBe(true);
  });
  it("leaves other failures alone", () => {
    expect(isStalePrice(new Error('tx 5x failed: {"InstructionError":[0,{"Custom":6005}]}'))).toBe(false);
    expect(isStalePrice(new Error('tx 5x failed: {"InstructionError":[1,{"Custom":60001}]}'))).toBe(false);
    expect(isStalePrice(new Error("tx 5x not confirmed within 30s"))).toBe(false);
    expect(isStalePrice(null)).toBe(false);
  });
});

describe("seatReleaseAt (house::seat_idle + the seat's start)", () => {
  const now = 1_700_000_000;
  it("an idle seat frees one window after its last open or settle", () => {
    expect(seatReleaseAt({ status: 2, entryTs: now - 400, exitTs: now - 300, deadlineTs: now - 300 }, now - 1_000, now)).toBe(now - 300 + IDLE_RELEASE_SECS);
    // a later flip/lever (entry_ts) counts as activity
    expect(seatReleaseAt({ status: 2, entryTs: now - 20, exitTs: now - 300, deadlineTs: now - 300 }, now - 1_000, now)).toBe(now - 20 + IDLE_RELEASE_SECS);
  });
  it("a fresh seat waits a window from its delegation, whatever its old rounds say", () => {
    expect(seatReleaseAt({ status: 2, entryTs: now - 9_000, exitTs: now - 9_000, deadlineTs: now - 9_000 }, now - 10, now)).toBe(now - 10 + IDLE_RELEASE_SECS);
    expect(seatReleaseAt({ status: 0, entryTs: 0, exitTs: 0, deadlineTs: 0 }, now - 10, now)).toBe(now - 10 + IDLE_RELEASE_SECS);
  });
  it("an open round is never due now: a window past its deadline, or from now (Highway / overdue)", () => {
    expect(seatReleaseAt({ status: 1, entryTs: now - 5, exitTs: 0, deadlineTs: now + 50 }, 0, now)).toBe(now + 50 + IDLE_RELEASE_SECS);
    expect(seatReleaseAt({ status: 1, entryTs: now - 5, exitTs: 0, deadlineTs: -1 }, 0, now)).toBe(now + IDLE_RELEASE_SECS);
    expect(seatReleaseAt({ status: 1, entryTs: now - 500, exitTs: 0, deadlineTs: now - 400 }, 0, now)).toBe(now + IDLE_RELEASE_SECS);
  });
});

describe("delegationSlotOf", () => {
  it("reads delegation_slot after the discriminator, authority and owner (offset 72, u64 LE)", () => {
    const data = new Uint8Array(8 + 32 + 32 + 8 * 3);
    new DataView(data.buffer).setBigUint64(72, 123_456_789n, true);
    expect(delegationSlotOf(data)).toBe(123_456_789);
    expect(delegationSlotOf(data.subarray(0, 79))).toBeNull();
  });
});

describe("classifyDelegateState", () => {
  const DEL = CHAIN.DELEGATION_PROGRAM;
  const PROG = CHAIN.PROGRAM_ID;

  it("reuse when all three delegated accounts are already delegated (our own live session)", () => {
    expect(classifyDelegateState({ player: DEL, till: DEL, round: DEL })).toBe("reuse");
  });

  it("fresh when none are delegated (nulls allowed for not-yet-created PDAs)", () => {
    expect(classifyDelegateState({ player: null, till: PROG, round: null })).toBe("fresh");
    expect(classifyDelegateState({ player: PROG, till: PROG, round: PROG })).toBe("fresh");
  });

  it("busy only on a torn mid-delegation (the per-session till can't be foreign-held)", () => {
    expect(classifyDelegateState({ player: DEL, till: DEL, round: PROG })).toBe("busy");
  });

  it("DelegateBusyError carries a typed code", () => {
    const e = new DelegateBusyError("nope");
    expect(e.code).toBe("delegate_busy");
    expect(e.message).toBe("nope");
  });
});

describe("confirmSignature (HTTP status poll after send)", () => {
  const SIG = "5igs";
  // a fake RPC whose status flips to `final` on the n-th call
  function statusConn(confirmOn: number, final: { confirmationStatus: string; err: unknown } = { confirmationStatus: "confirmed", err: null }) {
    let calls = 0;
    return {
      calls: () => calls,
      getSignatureStatuses: vi.fn(async () => {
        calls++;
        return { value: [calls >= confirmOn ? final : null] };
      }),
    };
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("returns as soon as the tx confirms, polling every gapMs (an ER slot is 50 ms)", async () => {
    const conn = statusConn(4);
    let done = false;
    const p = confirmSignature(conn as any, SIG, { gapMs: 50 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(149);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(done).toBe(true);
    expect(conn.calls()).toBe(4); // t = 0, 50, 100, 150 ms
  });

  it("throws the tx error of a landed-but-failed tx", async () => {
    const conn = statusConn(1, { confirmationStatus: "confirmed", err: { InstructionError: [0, { Custom: 6005 }] } });
    await expect(confirmSignature(conn as any, SIG, { gapMs: 50 })).rejects.toThrow(/6005/);
  });

  it("slows to one look a second once the tx is 3 s old, and gives up at the timeout", async () => {
    const conn = statusConn(Infinity);
    const p = confirmSignature(conn as any, SIG, { gapMs: 50, timeoutMs: 10_000 });
    const failed = expect(p).rejects.toThrow(/not confirmed/);
    await vi.advanceTimersByTimeAsync(3_000);
    const fast = conn.calls();
    expect(fast).toBeGreaterThanOrEqual(55);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(conn.calls() - fast).toBeLessThanOrEqual(6);
    await vi.advanceTimersByTimeAsync(3_000);
    await failed;
  });
});

describe("createFeedCache (the round's Pyth feed, read once per round)", () => {
  const A = new PublicKey("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr");
  const B = new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");

  it("reads the round once and serves the cached feed after", async () => {
    const read = vi.fn(async () => A);
    const feeds = createFeedCache(read);
    expect((await feeds.get()).equals(A)).toBe(true);
    expect((await feeds.get()).equals(A)).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("an open sets the feed, so the next settle needs no read", async () => {
    const read = vi.fn(async () => A);
    const feeds = createFeedCache(read);
    feeds.set(B);
    expect((await feeds.get()).equals(B)).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });

  it("clear forces a fresh read (a send failed: the round may be on another feed)", async () => {
    const read = vi.fn(async () => A);
    const feeds = createFeedCache(read);
    feeds.set(B);
    feeds.clear();
    expect((await feeds.get()).equals(A)).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("waitForOwners (PDAs landing on a new owner after delegate / undelegate)", () => {
  const T = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
  const O = new PublicKey("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU");
  const KEYS = [O, T, O];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads all keys in ONE request per look and returns once every owner matches", async () => {
    let calls = 0;
    const conn = { getMultipleAccountsInfo: vi.fn(async (keys: PublicKey[]) => { calls++; return keys.map(() => ({ owner: calls >= 3 ? T : O })); }) };
    const p = waitForOwners(conn as any, KEYS, T, "delegate", { gapMs: 250, timeoutMs: 25_000 });
    await vi.advanceTimersByTimeAsync(500);
    await p;
    expect(conn.getMultipleAccountsInfo).toHaveBeenCalledTimes(3);
    expect(conn.getMultipleAccountsInfo.mock.calls[0][0]).toEqual(KEYS);
  });

  it("a missing account is not there yet, and the wait gives up at the timeout", async () => {
    const conn = { getMultipleAccountsInfo: vi.fn(async (keys: PublicKey[]) => keys.map((_, i) => (i === 1 ? null : { owner: T }))) };
    const p = waitForOwners(conn as any, KEYS, T, "undelegate", { gapMs: 500, timeoutMs: 2_000 });
    const failed = expect(p).rejects.toThrow(/undelegate/);
    await vi.advanceTimersByTimeAsync(2_500);
    await failed;
  });
});

describe("account decoders for pushes (names as anchor's Program coder knows them)", () => {
  // the coder chain-round decodes with: Program.coder over the camelCased IDL
  const program = new anchor.Program(idlForProgram(idlJson as Raider, CHAIN.PROGRAM_ID), new anchor.AnchorProvider(
    new Connection("http://127.0.0.1:1"),
    { publicKey: PublicKey.default, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t },
    {},
  ));
  const coder = program.coder.accounts;
  const key = new PublicKey("FP39ztVCx7FDPpou4mfPV6HyXoNVDRLEqZyvKkFgpCCM");

  it("houseAvailOf: a pot / till push decodes to its unlocked balance", async () => {
    const data = await coder.encode("houseBalance", { authority: key, mint: key, balance: new anchor.BN(500), locked: new anchor.BN(120), bump: 254 });
    expect(houseAvailOf(coder, data)).toBe(380n);
  });

  it("playerBalanceOf: a play balance push decodes to its balance", async () => {
    const data = await coder.encode("playerBalance", { owner: key, mint: key, balance: new anchor.BN(1_234_567), bump: 255 });
    expect(playerBalanceOf(coder, data)).toBe(1_234_567n);
  });

  it("roundSnapOf: a round push decodes to the same snapshot readRound gives", async () => {
    const r = {
      owner: key, feed: CHAIN.FEEDS.BTC, dir: -1, lev: 250, stake: new anchor.BN(1_000_000),
      entryRaw: new anchor.BN("8295894981601"), entryExpo: 8, entryTs: new anchor.BN(1791700000), banked: new anchor.BN(0),
      maxPayout: new anchor.BN(24_375_000), deadlineTs: new anchor.BN(1791700060), liqFp: 0, graceSecs: 0, slFp: 0, tpFp: 0,
      status: 2, bump: 253, exitRaw: new anchor.BN("8296000000000"), exitTs: new anchor.BN(1791700030), payout: new anchor.BN(900_000),
      outcome: 0, liqBreachTs: new anchor.BN(0), refundFp: 0,
    };
    const snap = roundSnapOf(coder, await coder.encode("round", r));
    expect(snap).toMatchObject({ status: 2, outcomeName: "cashout", payout: 900_000n, dir: -1, lev: 250, deadlineTs: 1791700060, feed: CHAIN.FEEDS.BTC.toBase58() });
    expect(snap!.exitHuman).toBeCloseTo(82960, 0);
  });

  it("a push that isn't that account (closed, wrong type) decodes to null", async () => {
    const player = await coder.encode("playerBalance", { owner: key, mint: key, balance: new anchor.BN(1), bump: 255 });
    expect(houseAvailOf(coder, player)).toBeNull();
    expect(playerBalanceOf(coder, new Uint8Array(0))).toBeNull();
    expect(roundSnapOf(coder, player)).toBeNull();
  });
});

describe("tokenAmountOf (an SPL token account push)", () => {
  it("reads the amount after mint and owner (offset 64, u64 LE)", () => {
    const b = new Uint8Array(165);
    new DataView(b.buffer).setBigUint64(64, 2_500_000n, true);
    expect(tokenAmountOf(b)).toBe(2_500_000n);
  });
  it("a closed account (no data) holds nothing; a short one is not a token account", () => {
    expect(tokenAmountOf(new Uint8Array(0))).toBe(0n);
    expect(tokenAmountOf(new Uint8Array(40))).toBeNull();
  });
});
