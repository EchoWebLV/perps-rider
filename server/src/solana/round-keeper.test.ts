import { describe, expect, it, vi } from "vitest";
import { AccountRole, address, generateKeyPairSigner } from "@solana/kit";
import { buildKeeperIx, isExpectedRace, makeRoundKeeper, type KeeperSend } from "./round-keeper.js";
import type { RoundAccount } from "./round-account.js";

const OWNER = "ANcAfmuuko7VzC8vUZnn7bbg12BxyC9JNLCCJKQmbKf4";
const FEED = "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr";

function round(over: Partial<RoundAccount> = {}): RoundAccount {
  return {
    roundPda: "Round1", owner: OWNER, feed: FEED, dir: 1, lev: 500,
    deadlineTs: 1_791_700_060, status: 1, exitRaw: 1_000n, exitTs: 0, ...over,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("round keeper (the crank's backstop)", () => {
  it("tracks live rounds (open, waiting for a fill) and drops idle and settled ones", () => {
    const keeper = makeRoundKeeper({ send: vi.fn(async () => {}) });
    keeper.onRound("Round1", round());
    keeper.onRound("Round2", round({ roundPda: "Round2", status: 3, exitTs: 100 }));
    keeper.onRound("Round3", round({ roundPda: "Round3", status: 4, exitTs: 100 }));
    keeper.onRound("Round4", round({ roundPda: "Round4", status: 0 }));
    expect(keeper.live()).toBe(3);
    keeper.onRound("Round1", round({ status: 2 }));
    keeper.onRound("Round2", null);
    expect(keeper.live()).toBe(1);
  });

  it("ticks an open round at most once per everySlots slots, one tick in flight", async () => {
    let finish!: () => void;
    const send = vi.fn<KeeperSend>(() => new Promise<void>((r) => { finish = r; }));
    const keeper = makeRoundKeeper({ send, everySlots: 4 });
    keeper.onRound("Round1", round());
    keeper.onSlot(100);
    keeper.onSlot(104); // still in flight
    expect(send).toHaveBeenCalledTimes(1);
    finish(); await flush();
    keeper.onSlot(105); // 5 slots since the last send
    expect(send).toHaveBeenCalledTimes(2);
    finish(); await flush();
    keeper.onSlot(106);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map((c) => c[0])).toEqual(["tick", "tick"]);
  });

  it("a request that is due is ticked every slot until it fills; an entry not yet due waits", async () => {
    const send = vi.fn<KeeperSend>(async () => {});
    const keeper = makeRoundKeeper({ send, everySlots: 4 });
    keeper.onRound("Round1", round({ status: 3, exitTs: 100 }));
    keeper.onSlot(105); // the fill is due at 112 (FILL_DELAY_SLOTS)
    expect(send).not.toHaveBeenCalled();
    keeper.onSlot(112); await flush();
    keeper.onSlot(113); await flush();
    keeper.onSlot(114); await flush();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("a request nobody filled by PENDING_TIMEOUT_SLOTS is unwound with cancel_pending", async () => {
    const send = vi.fn<KeeperSend>(async () => {});
    const keeper = makeRoundKeeper({ send });
    keeper.onRound("Round1", round({ status: 4, exitTs: 100 }));
    keeper.onSlot(299); await flush();
    keeper.onSlot(300); await flush();
    expect(send.mock.calls.map((c) => c[0])).toEqual(["tick", "cancel_pending"]);
  });

  it("a failed tick is logged once per round; the settle-under-us race is never logged", async () => {
    const onError = vi.fn();
    const send = vi.fn<KeeperSend>(async () => { throw new Error("custom program error: 0x1770"); });
    const keeper = makeRoundKeeper({ send, everySlots: 1, onError });
    keeper.onRound("Round1", round());
    keeper.onSlot(1); await flush();
    keeper.onSlot(2); await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    keeper.onRound("Round1", round({ exitRaw: 2_000n })); // the next round on this PDA
    keeper.onSlot(3); await flush();
    expect(onError).toHaveBeenCalledTimes(2);
    send.mockRejectedValue(new Error("Program log: AnchorError ... Error Code: NoOpenRound"));
    keeper.onRound("Round1", round({ exitRaw: 3_000n }));
    keeper.onSlot(4); await flush();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("knows the races: the round settled or the request filled before the keeper's tx ran", () => {
    expect(isExpectedRace(new Error("custom program error: 0x1773"))).toBe(true); // NoOpenRound
    expect(isExpectedRace(new Error("custom program error: 0x1785"))).toBe(true); // NothingPending
    expect(isExpectedRace(new Error("Error Code: NotYetExpired"))).toBe(true);
    expect(isExpectedRace(new Error("custom program error: 0x1770"))).toBe(false); // StalePrice
  });

  it("reads kit's preflight error when NODE_ENV=production strips its message", () => {
    const preflight = (logs: string[], code: number) => Object.assign(new Error("Solana error #-32002"), {
      context: { logs },
      cause: Object.assign(new Error("Solana error #4615026"), { context: { code, index: 0 } }),
    });
    expect(isExpectedRace(preflight(["Program log: AnchorError occurred. Error Code: NothingPending."], 6021))).toBe(true);
    expect(isExpectedRace(preflight([], 6003))).toBe(true);
    expect(isExpectedRace(preflight(["Program log: Error Code: StalePrice."], 6000))).toBe(false);
  });
});

describe("keeper instructions", () => {
  it("tick and cancel_pending carry the round's PDAs, its feed and the caller", async () => {
    const programId = address("Biep3y9gvqCdgWqfUSi1jAukHhM6bntBqhpGtP45iBEU");
    const mint = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const caller = await generateKeyPairSigner();
    const ix = await buildKeeperIx("tick", round(), { programId, mint, caller });
    expect(ix.programAddress).toBe(programId);
    expect(Array.from(ix.data)).toEqual([92, 79, 44, 8, 101, 80, 63, 15]);
    expect(ix.accounts.map((a) => a.role)).toEqual([
      AccountRole.WRITABLE, AccountRole.WRITABLE, AccountRole.WRITABLE,
      AccountRole.READONLY, AccountRole.READONLY, AccountRole.READONLY_SIGNER,
    ]);
    // the PDAs as web3.js derives them for this owner + mint (player, till, round)
    expect(ix.accounts.slice(0, 3).map((a) => a.address)).toEqual([
      "5geMDqw1et6RiHkpZ1xednMgZEanAqHxtGRUDWDpGUet",
      "HEzemKxXaCFfscue59T3hndRwDrfr9KkYgct3SxHkC5G",
      "9QpgHCAjBvGcrKGhqiVXPvPitmSfX737MVRUdE8JS5N3",
    ]);
    expect(ix.accounts[3].address).toBe(mint);
    expect(ix.accounts[4].address).toBe(FEED);
    expect(ix.accounts[5].address).toBe(caller.address);
    const cancel = await buildKeeperIx("cancel_pending", round(), { programId, mint, caller });
    expect(Array.from(cancel.data)).toEqual([74, 87, 109, 242, 64, 192, 151, 71]);
    expect(cancel.accounts.map((a) => a.address)).toEqual(ix.accounts.map((a) => a.address));
  });
});
