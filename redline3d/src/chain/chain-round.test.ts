import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getProgramDerivedAddress, address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { PublicKey } from "@solana/web3.js";
import { deriveRaiderPdas, rawToHuman, roundToSnap, actionResultFromSnap, maxPayoutBase, roundKey, HIGHWAY_DURATION_SENTINEL, isHighwayRound } from "./chain-round";
import { classifyDelegateState, DelegateBusyError, seatReleaseAt, delegationSlotOf, IDLE_RELEASE_SECS, confirmSignature, createFeedCache, waitForOwners } from "./chain-round";
import { houseAvailOf, playerBalanceOf, roundSnapOf, tokenAmountOf } from "./chain-round";
import { isRaiderError, isStalePrice } from "./chain-round";
import raiderIdl from "./idl/raider.json";
import { getHouseBalanceEncoder, getPlayerBalanceEncoder, getRoundEncoder } from "./generated/raider";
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

  it("derives master, till, and the per-player PDAs the program expects (checked against Kit)", async () => {
    const owner = new PublicKey("FP39ztVCx7FDPpou4mfPV6HyXoNVDRLEqZyvKkFgpCCM");
    const mint = new PublicKey("3TDF3grFqPJEdX4BhoCYzZuiRG6wrhKYE89wxoEg5kMX");
    const program = new PublicKey("FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv");
    const pdas = deriveRaiderPdas(program, owner, mint);
    const kit = async (...seeds: (string | Uint8Array)[]) =>
      (await getProgramDerivedAddress({ programAddress: program.toBase58(), seeds }))[0];
    expect(pdas.player.toBase58()).toBe(await kit("player", owner.toBytes(), mint.toBytes()));
    expect(pdas.master.toBase58()).toBe(await kit("house2", mint.toBytes()));
    expect(pdas.till.toBase58()).toBe(await kit("house2", mint.toBytes(), owner.toBytes()));
    expect(pdas.round.toBase58()).toBe(await kit("round", owner.toBytes()));
    expect(pdas.vaultAuthority.toBase58()).toBe(await kit("vault", mint.toBytes()));
    const [vaultToken] = await findAssociatedTokenPda({ owner: pdas.vaultAuthority.toBase58(), mint: mint.toBase58(), tokenProgram: TOKEN_PROGRAM_ADDRESS });
    expect(pdas.vaultToken.toBase58()).toBe(vaultToken);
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

  it("roundToSnap maps a decoded round to a typed snapshot (raw -> human)", () => {
    const fake = {
      status: 1, outcome: 0, payout: 0n, banked: -50000n,
      stake: 10_000_000n, feed: address("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"),
      dir: -1, lev: 2000, entryRaw: 5921756678227n, entryExpo: 8,
      exitRaw: 0n, deadlineTs: 1751000000n,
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

  it("roundToSnap keeps a zero stake (0n is not missing)", () => {
    const s = roundToSnap({ status: 3, outcome: 0, payout: 0n, banked: 0n, stake: 0n, dir: 1, lev: 100, entryRaw: 0n, entryExpo: -8, exitRaw: 0n, deadlineTs: 0n });
    expect(s.stake).toBe(0n);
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

describe("isRaiderError (a program error by name or by custom code)", () => {
  it("reads the custom code confirmSignature reports, which carries no error name", () => {
    const pot = new Error('tx 5x failed: {"InstructionError":[2,{"Custom":6005}]}');
    expect(isRaiderError(pot, "HouseUndercapitalized", 6005)).toBe(true);
    expect(isRaiderError(new Error('tx 5x failed: {"InstructionError":[0,{"Custom":6008}]}'), "NotYetExpired", 6008)).toBe(true);
    expect(isRaiderError(new Error("Error Code: NotYetExpired. Error Number: 6008."), "NotYetExpired", 6008)).toBe(true);
  });
  it("leaves other codes and other failures alone", () => {
    expect(isRaiderError(new Error('tx 5x failed: {"InstructionError":[0,{"Custom":6000}]}'), "NotYetExpired", 6008)).toBe(false);
    expect(isRaiderError(new Error('tx 5x failed: {"InstructionError":[0,{"Custom":60080}]}'), "NotYetExpired", 6008)).toBe(false);
    expect(isRaiderError(new Error("tx 5x not confirmed within 30s"), "HouseUndercapitalized", 6005)).toBe(false);
    expect(isRaiderError(undefined, "HouseUndercapitalized", 6005)).toBe(false);
  });
  it("the codes match the IDL", () => {
    const code = (n: string) => (raiderIdl.errors as Array<{ name: string; code: number }>).find((e) => e.name === n)?.code;
    expect([code("StalePrice"), code("HouseUndercapitalized"), code("NotYetExpired")]).toEqual([6000, 6005, 6008]);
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

  it("prints bigint error fields as numbers, so isStalePrice still reads the custom code", async () => {
    const conn = statusConn(1, { confirmationStatus: "confirmed", err: { InstructionError: [0n, { Custom: 6000n }] } });
    const e = await confirmSignature(conn as any, SIG, { gapMs: 50 }).catch((x: unknown) => x);
    expect(String((e as Error).message)).toContain('{"InstructionError":[0,{"Custom":6000}]}');
    expect(isStalePrice(e)).toBe(true);
  });

  it("returns the landed slot as a number (web3.js 3 reports a bigint)", async () => {
    const conn = statusConn(1, { confirmationStatus: "confirmed", err: null, slot: 123_456n } as never);
    await expect(confirmSignature(conn as any, SIG, { gapMs: 50 })).resolves.toBe(123_456);
  });

  it("keeps polling through a failed status read (an RPC 429), so a landed tx still confirms", async () => {
    let calls = 0;
    const conn = {
      getSignatureStatuses: vi.fn(async () => {
        calls++;
        if (calls <= 2) throw new Error("HTTP error (429): Too Many Requests");
        return { value: [{ confirmationStatus: "confirmed", err: null, slot: 77n }] };
      }),
    };
    const p = confirmSignature(conn as any, SIG, { gapMs: 50 });
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(p).resolves.toBe(77);
    expect(calls).toBe(3);
  });

  it("gives up at the timeout with the last read error when every status read fails", async () => {
    const conn = { getSignatureStatuses: vi.fn(async () => { throw new Error("HTTP error (429): Too Many Requests"); }) };
    const p = confirmSignature(conn as any, SIG, { gapMs: 50, timeoutMs: 5_000 });
    const failed = expect(p).rejects.toThrow(/not confirmed within 5s.*429/);
    await vi.advanceTimersByTimeAsync(6_000);
    await failed;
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

describe("account decoders for pushes", () => {
  // bytes from the generated encoders (raider-accounts.test.ts pins the decoders to Anchor's)
  const key = address("FP39ztVCx7FDPpou4mfPV6HyXoNVDRLEqZyvKkFgpCCM");
  const house = (balance: bigint, locked: bigint) =>
    new Uint8Array(getHouseBalanceEncoder().encode({ authority: key, mint: key, balance, locked, bump: 254 }));
  const player = (balance: bigint) => new Uint8Array(getPlayerBalanceEncoder().encode({ owner: key, mint: key, balance, bump: 255 }));

  it("houseAvailOf: a pot / till push decodes to its unlocked balance", () => {
    expect(houseAvailOf(house(500n, 120n))).toBe(380n);
  });

  it("playerBalanceOf: a play balance push decodes to its balance", () => {
    expect(playerBalanceOf(player(1_234_567n))).toBe(1_234_567n);
  });

  it("roundSnapOf: a round push decodes to the same snapshot readRound gives", () => {
    const data = new Uint8Array(getRoundEncoder().encode({
      owner: key, feed: CHAIN.FEEDS.BTC.toBase58(), dir: -1, lev: 250, stake: 1_000_000n,
      entryRaw: 8295894981601n, entryExpo: 8, entryTs: 1791700000n, banked: 0n,
      maxPayout: 24_375_000n, deadlineTs: 1791700060n, liqFp: 0, graceSecs: 0, slFp: 0, tpFp: 0,
      status: 2, bump: 253, exitRaw: 8296000000000n, exitTs: 1791700030n, payout: 900_000n,
      outcome: 0, liqBreachTs: 0n, refundFp: 0,
    }));
    const snap = roundSnapOf(data);
    expect(snap).toMatchObject({ status: 2, outcomeName: "cashout", payout: 900_000n, dir: -1, lev: 250, deadlineTs: 1791700060, feed: CHAIN.FEEDS.BTC.toBase58() });
    expect(snap!.exitHuman).toBeCloseTo(82960, 0);
  });

  it("a push that isn't that account (closed, wrong type) decodes to null", () => {
    expect(houseAvailOf(player(1n))).toBeNull();
    expect(playerBalanceOf(new Uint8Array(0))).toBeNull();
    expect(roundSnapOf(player(1n))).toBeNull();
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
