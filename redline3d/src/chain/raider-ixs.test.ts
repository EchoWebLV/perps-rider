// Pins every raider / crate_roll instruction builder to the bytes Anchor 1.2.2 built for the
// same call, on the devnet AND the mainnet program id (__fixtures__/anchor-ixs.json, recorded
// before the client moved off Anchor). Program id, every account (order, signer, writable) and
// the instruction data must match exactly.
import { describe, expect, it } from "vitest";
import { address, getAddressEncoder, getProgramDerivedAddress, isSignerRole, isWritableRole, type Address, type Instruction } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import fixture from "./__fixtures__/anchor-ixs.json";
import { crateRollIxs, raiderIxs } from "./raider-ixs";

type Dumped = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const dump = (ix: Instruction): Dumped => ({
  programId: ix.programAddress,
  keys: (ix.accounts ?? []).map((a) => ({ pubkey: a.address, isSigner: isSignerRole(a.role), isWritable: isWritableRole(a.role) })),
  data: hex(ix.data ?? new Uint8Array()),
});

const enc = getAddressEncoder();
const utf8 = (s: string) => new TextEncoder().encode(s);
async function pda(programId: Address, seeds: (string | Address)[]): Promise<Address> {
  const bytes = seeds.map((s) => (s.length >= 32 ? enc.encode(s as Address) : utf8(s)));
  return (await getProgramDerivedAddress({ programAddress: programId, seeds: bytes }))[0];
}
async function sessionPdas(programId: Address, owner: Address, mint: Address) {
  const vaultAuthority = await pda(programId, ["vault", mint]);
  return {
    player: await pda(programId, ["player", owner, mint]),
    master: await pda(programId, ["house2", mint]),
    till: await pda(programId, ["house2", mint, owner]),
    round: await pda(programId, ["round", owner]),
    vaultAuthority,
    vaultToken: (await findAssociatedTokenPda({ owner: vaultAuthority, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0],
  };
}
const ata = async (owner: Address, mint: Address) => (await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];

const I = fixture.inputs;
const OWNER = address(I.owner), HOLDER = address(I.holder), AUTHORITY = address(I.authority), MINT = address(I.mint), FEED = address(I.feed);
const FEED_ID = Uint8Array.from(I.feedIdHex.match(/../g)!.map((h) => parseInt(h, 16)));

async function build(programId: Address, validator: Address): Promise<Record<string, Instruction>> {
  const ix = raiderIxs(programId);
  const p = await sessionPdas(programId, OWNER, MINT);
  const h = await sessionPdas(programId, HOLDER, MINT);
  const registry = await pda(programId, ["feeds"]);
  const ownerAta = await ata(OWNER, MINT);
  const round = { player: p.player, house: p.till, round: p.round, mint: MINT, priceUpdate: FEED, caller: OWNER };
  const action = { player: p.player, house: p.till, round: p.round, mint: MINT, priceUpdate: FEED, playerAuthority: OWNER };
  const vault = { mint: MINT, player: p.player, ownerToken: ownerAta, vaultAuthority: p.vaultAuthority, vaultToken: p.vaultToken };
  return {
    tick: ix.tick(round),
    cancelPending: ix.cancelPending(round),
    forceClose: ix.forceClose(round),
    releaseIdle: ix.releaseIdle({ payer: OWNER, player: h.player, house: h.till, round: h.round, mint: MINT }),
    sweepTillHolder: await ix.sweepTill({ payer: OWNER, mint: MINT, owner: HOLDER, master: p.master, till: h.till }),
    sweepTillOwn: await ix.sweepTill({ payer: OWNER, mint: MINT, owner: OWNER, master: p.master, till: p.till }),
    buyIn: await ix.buyIn({ owner: OWNER, ...vault }, 1_234_567),
    initRound: await ix.initRound({ owner: OWNER, round: p.round }),
    delegateSession: await ix.delegateSession({ payer: OWNER, player: p.player, house: p.till, round: p.round, mint: MINT }, validator),
    sliceFromPot: await ix.sliceFromPot({ owner: OWNER, mint: MINT, master: p.master, till: p.till }, 24_375_000),
    open: await ix.open({ ...action, registry }, { asset: 2, dir: -1, lev: 1500, stake: 1_000_000, dur: 60, liq: 333_333, grace: 2, sl: 100_000, tp: 900_000, refund: 200_000 }),
    openHighway: await ix.open({ ...action, registry }, { asset: 0, dir: 1, lev: 50, stake: 5_000_000, dur: -1, liq: 980_000, grace: 0, sl: 0, tp: 0, refund: 0 }),
    close: ix.close(action),
    flip: ix.flip(action, -1),
    lever: ix.lever(action, 2000),
    commitAndUndelegate: ix.commitAndUndelegate({ payer: OWNER, player: p.player, house: p.till, round: p.round, mint: MINT }),
    withdraw: await ix.withdraw({ owner: OWNER, ...vault }, 987_654),
    initFeedRegistry: await ix.initFeedRegistry({ authority: AUTHORITY, registry }),
    setFeed: await ix.setFeed({ authority: AUTHORITY, registry }, { asset: 1, feed: FEED, feedId: FEED_ID, enabled: true }),
    initHouse: await ix.initHouse({ authority: AUTHORITY, mint: MINT, house: p.master, vaultAuthority: p.vaultAuthority, vaultToken: p.vaultToken }),
    fundHouse: await ix.fundHouse({ funder: AUTHORITY, mint: MINT, house: p.master, funderToken: await ata(AUTHORITY, MINT), vaultAuthority: p.vaultAuthority, vaultToken: p.vaultToken }, 150_000_000n),
  };
}

describe.each(["devnet", "mainnet"] as const)("raider instructions match Anchor on %s", (net) => {
  const want = fixture.raider[net];
  it("covers every recorded case", async () => {
    const got = await build(address(want.programId), address(want.validator));
    expect(Object.keys(got).sort()).toEqual(Object.keys(want.ixs).sort());
  });
  it.each(Object.keys(want.ixs))("%s", async (name) => {
    const got = await build(address(want.programId), address(want.validator));
    expect(dump(got[name])).toEqual((want.ixs as Record<string, Dumped>)[name]);
  });
});

describe.each(["devnet", "other"] as const)("crate_roll request_roll matches Anchor (%s program id)", (net) => {
  it("request_roll", async () => {
    const want = fixture.crateRoll[net];
    expect(dump(await crateRollIxs(address(want.programId)).requestRoll(OWNER))).toEqual(want.ixs.requestRoll);
  });
});
