import { describe, it, expect } from "vitest";
import { Connection, PublicKey, SystemProgram, Keypair, LAMPORTS_PER_SOL, Transaction } from "@solana/web3.js";
import { createDevKeypairPort } from "./dev-keypair-port";
import { portToTxWallet } from "./tx-wallet";
import { createChainRound, deriveRaiderPdas, HIGHWAY_DURATION_SENTINEL, isHighwayRound, maxPayoutBase } from "./chain-round";
import { CHAIN, deriveFeedRegistry } from "./config";
import { raiderIxs } from "./raider-ixs";
import { decodeHouseBalanceData } from "./raider-accounts";
import { devnetConn, fundedPlayer, initFundedHouse, loadFunder, createTestMint, sendIxs } from "./devnet-harness";

const RUN = process.env.RAIDER_DEVNET === "1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A dev-keypair chain client for `player` (the game's devnet wallet path). */
function chainFor(player: Keypair, mint: PublicKey) {
  const port = createDevKeypairPort({ secretKey: player.secretKey, store: { get: () => null, set: () => {} } });
  return { port, chain: createChainRound({ wallet: portToTxWallet(port), mint }) };
}

describe.skipIf(!RUN)("chain-round devnet loop", () => {
  it("buy_in -> delegate -> open -> close -> undelegate -> withdraw, conserved + recomputable", async () => {
    const conn = devnetConn();
    const funder = await loadFunder();

    // --- operator setup: fresh mint + house, funded ---
    const mint = await createTestMint(conn, funder, 6);
    await initFundedHouse(conn, funder, mint, 50_000_000);

    // --- player: dev-keypair wallet, funded with SOL + test USDC ---
    const player = await fundedPlayer(conn, funder, mint, 0.1 * LAMPORTS_PER_SOL, 5_000_000);
    const { port, chain } = chainFor(player, mint);
    await port.connect();

    // --- the loop ---
    await chain.buyIn(5_000_000);
    expect(await chain.readPlayerBalance()).toBe(5_000_000n);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    const opened = await chain.open("BTC", 1, 100, 1_000_000, 60, 200_000); // long, 100x, 1 USDC
    expect(opened.entryHuman).toBeGreaterThan(1000); // BTC in the tens of thousands
    expect(await chain.readRoundStatus(true)).toBe(1); // open on ER

    await sleep(6000); // let the feed move so exit != entry
    const settled = await chain.close();
    expect(["cashout", "cap", "liq", "time"]).toContain(settled.outcomeName);
    // conservation: player balance == (5 - stake) + payout
    expect(settled.balance).toBe(5_000_000n - 1_000_000n + settled.payout);

    await chain.commitAndUndelegate();
    expect(await chain.readRoundStatus(false)).toBe(2); // settled, durable on L1

    const l1Balance = await chain.readPlayerBalance(false);
    await chain.withdraw(Number(l1Balance));
    expect(await chain.readPlayerBalance(false)).toBe(0n);
  }, 180_000);

  it("opens 2000x, flips + levers, then the NATIVE CRANK settles it with zero client close/tick", async () => {
    const conn = devnetConn();
    const funder = await loadFunder();

    // operator: fresh mint + house funded over the 2000x pre-lock (23.75 per round)
    const mint = await createTestMint(conn, funder, 6);
    await initFundedHouse(conn, funder, mint, 50_000_000);

    // player: dev-keypair wallet funded with SOL (also pays the crank escrow) + test USDC
    const player = await fundedPlayer(conn, funder, mint, 0.1 * LAMPORTS_PER_SOL, 5_000_000);
    const { port, chain } = chainFor(player, mint);
    await port.connect();

    await chain.buyIn(5_000_000);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    // open 2000x (the open schedules its own crank), then exercise the mid-round actions
    await chain.open("BTC", 1, 2000, 1_000_000, 60, 200_000);
    expect(await chain.readRoundStatus(true)).toBe(1);
    const afterFlip = await chain.flip(-1);
    if (!afterFlip.settled) expect(afterFlip.dir).toBe(-1); // 2000x could terminal-first; both are valid
    if (!afterFlip.settled) await chain.lever(1000);

    // STOP touching it — poll only. The native crank must drive it to status 2 (zero client close/tick).
    const deadline = Date.now() + 90_000;
    let snap = await chain.readRound(true);
    while (Date.now() < deadline && (!snap || snap.status !== 2)) {
      await sleep(2000);
      snap = await chain.readRound(true);
    }
    expect(snap?.status).toBe(2); // settled by the crank alone
    expect([1, 2, 3]).toContain(snap!.outcome); // cap | liq | time — never cashout(0): no client close ran

    // cleanup: bring it home + withdraw
    await chain.commitAndUndelegate();
    const l1 = await chain.readPlayerBalance(false);
    await chain.withdraw(Number(l1));
    expect(await chain.readPlayerBalance(false)).toBe(0n);
  }, 240_000);

  it("two wallets run concurrent sessions off one pot; conservation holds; a third is rejected", async () => {
    const conn = devnetConn();
    const funder = await loadFunder();

    // operator: fresh mint + master pot funded to cover ~2 min slices, NOT 3.
    // STAKE 1_000_000 -> slice = maxPayoutBase = 23_750_000; fund 50_000_000 (covers 2, not 3).
    const STAKE = 1_000_000;
    const SLICE = maxPayoutBase(STAKE); // 23_750_000
    const mint = await createTestMint(conn, funder, 6);
    const { house: master } = await initFundedHouse(conn, funder, mint, 50_000_000);
    const houseBalanceAt = async (pk: PublicKey) => {
      const info = await conn.getAccountInfo(pk);
      const decoded = info ? decodeHouseBalanceData(info.data) : null;
      if (!decoded) throw new Error(`no HouseBalance at ${pk.toBase58()}`);
      return decoded;
    };
    const masterStart = Number((await houseBalanceAt(master)).balance);

    const makePlayer = async () => {
      const kp = await fundedPlayer(conn, funder, mint, 0.1 * LAMPORTS_PER_SOL, 5_000_000);
      const { port, chain } = chainFor(kp, mint);
      await port.connect();
      return chain;
    };

    const a = await makePlayer();
    const b = await makePlayer();

    // both buy in + init + slice + delegate CONCURRENTLY — neither gets delegate_busy (per-session tills)
    const startSession = async (p: ReturnType<typeof createChainRound>) => {
      await p.buyIn(5_000_000);
      await p.ensureRoundInited();
      await p.sliceFromPot(SLICE);
      await p.delegate();
    };
    await Promise.all([startSession(a), startSession(b)]); // headline: concurrent delegate, no busy

    // pot down by 2 slices -> a THIRD slice must be rejected (bankroll fully in play)
    const c = await makePlayer();
    await c.buyIn(5_000_000);
    await c.ensureRoundInited();
    await expect(c.sliceFromPot(SLICE)).rejects.toMatchObject({ code: "bankroll_full" });

    // each plays a round + settles + sweeps its till back
    const playAndSettle = async (p: ReturnType<typeof createChainRound>) => {
      await p.open("BTC", 1, 100, STAKE, 60, 200_000);
      await sleep(6000);
      const settled = await p.close();
      expect(["cashout", "cap", "liq", "time"]).toContain(settled.outcomeName);
      await p.commitAndUndelegate();
      await p.sweepTill();
    };
    await Promise.all([playAndSettle(a), playAndSettle(b)]);

    // conservation across the pot: master net change == -(sum of player net P&L)
    const aNet = Number(await a.readPlayerBalance(false)) - 5_000_000;
    const bNet = Number(await b.readPlayerBalance(false)) - 5_000_000;
    const masterEnd = Number((await houseBalanceAt(master)).balance);
    expect(masterEnd - masterStart).toBe(-(aNet + bNet));
  }, 300_000);

  // --- multi-asset: the registry must be readable INSIDE the ER (Task 0b probe) ---
  // A fresh mint/house is delegated per test; the GLOBAL [b"feeds"] registry is NOT
  // delegated (it stays on L1). open() reads it in-rollup — if these pass, clone-on-read
  // works → Option A. (Run scripts/bootstrap-devnet.mjs once so the registry exists.)
  const mkEnv = async () => {
    const conn = devnetConn();
    const funder = await loadFunder();
    const mint = await createTestMint(conn, funder, 6);
    await initFundedHouse(conn, funder, mint, 50_000_000);
    const player = await fundedPlayer(conn, funder, mint, 0.1 * LAMPORTS_PER_SOL, 5_000_000);
    const { port, chain } = chainFor(player, mint);
    await port.connect();
    return { funder, conn, mint, player, chain };
  };

  it("opens an open-ended Highway round that a refreshed client can recognize", async () => {
    const { chain } = await mkEnv();
    await chain.buyIn(5_000_000);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    try {
      const opened = await chain.open("SOL", 1, 10, 1_000_000, HIGHWAY_DURATION_SENTINEL, 200_000);
      const snap = await chain.readRound(true);

      expect(opened.deadlineTs).toBeLessThan(0);
      expect(snap).not.toBeNull();
      expect(isHighwayRound(snap!)).toBe(true);
    } finally {
      const snap = await chain.readRound(true).catch(() => null);
      if (snap?.status === 1) await chain.close().catch(() => undefined);
      await chain.commitAndUndelegate().catch(() => undefined);
      await chain.sweepTill().catch(() => undefined);
    }
  }, 180_000);

  it("opens an ETH round (reads the registry in-rollup) and settles conserved", async () => {
    const { chain } = await mkEnv();
    await chain.buyIn(5_000_000);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    const opened = await chain.open("ETH", 1, 100, 1_000_000, 60, 200_000); // long, 100x, 1 USDC on ETH
    expect(opened.feed).toBe("5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG"); // bound to the ETH feed
    expect(opened.entryHuman).toBeGreaterThan(500); // ETH in the hundreds–thousands, not BTC's tens of thousands
    expect(opened.entryHuman).toBeLessThan(20_000);
    expect(await chain.readRoundStatus(true)).toBe(1);

    await sleep(6000);
    const settled = await chain.close();
    expect(["cashout", "cap", "liq", "time"]).toContain(settled.outcomeName);
    expect(settled.balance).toBe(5_000_000n - 1_000_000n + settled.payout); // conservation

    await chain.commitAndUndelegate();
    expect(await chain.readRoundStatus(false)).toBe(2);
  }, 180_000);

  it("opens a SOL round and the native crank settles it on the SOL feed (zero client tx)", async () => {
    const { chain } = await mkEnv();
    await chain.buyIn(5_000_000);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    const opened = await chain.open("SOL", 1, 2000, 1_000_000, 60, 200_000); // long, 2000x on SOL
    expect(opened.feed).toBe("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"); // bound to SOL
    expect(opened.entryHuman).toBeGreaterThan(10); // SOL in the tens, not BTC/ETH
    expect(opened.entryHuman).toBeLessThan(2_000);

    // STOP touching it — the crank must drive it to status 2 reading the SOL feed alone.
    const deadline = Date.now() + 90_000;
    let snap = await chain.readRound(true);
    while (Date.now() < deadline && (!snap || snap.status !== 2)) {
      await sleep(2000);
      snap = await chain.readRound(true);
    }
    expect(snap?.status).toBe(2); // settled by the crank
    expect([1, 2, 3]).toContain(snap!.outcome); // cap | liq | time — never cashout (no client close)

    await chain.commitAndUndelegate();
    const l1 = await chain.readPlayerBalance(false);
    await chain.withdraw(Number(l1));
    expect(await chain.readPlayerBalance(false)).toBe(0n);
  }, 240_000);

  it("rejects opening an ETH round against the BTC feed (registry binds the asset)", async () => {
    const { mint, player, chain } = await mkEnv();
    await chain.buyIn(5_000_000);
    await chain.ensureRoundInited();
    await chain.sliceFromPot(maxPayoutBase(1_000_000));
    await chain.delegate();

    // Build a direct ER open(asset=1 ETH) but pass the BTC feed — the registry requires
    // price_update == feeds[asset].feed, so this must be rejected (UntrustedFeed/2012).
    const erConn = new Connection(CHAIN.ER_RPC, { commitment: "confirmed" });
    const pdas = deriveRaiderPdas(CHAIN.PROGRAM_ID, player.publicKey, mint);
    const registry = deriveFeedRegistry(CHAIN.PROGRAM_ID);
    const ix = await raiderIxs(CHAIN.PROGRAM_ID).open({
      player: pdas.player, house: pdas.till, round: pdas.round, mint,
      priceUpdate: CHAIN.FEEDS.BTC, registry, playerAuthority: player.publicKey, // BTC feed on an ETH (asset 1) round
    }, { asset: 1, dir: 1, lev: 100, stake: 1_000_000, dur: 60, liq: 200_000, grace: 0, sl: 0, tp: 0, refund: 0 });
    const tx = new Transaction({ feePayer: player.publicKey, ...(await erConn.getLatestBlockhash("confirmed")) }).add(ix);
    await tx.sign(player);
    const sig = await erConn.sendRawTransaction(await tx.serialize(), { skipPreflight: true });
    let err: unknown = null;
    for (let i = 0; i < 30; i++) {
      const st = (await erConn.getSignatureStatuses([sig])).value[0];
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) { err = st.err; break; }
      await sleep(1000);
    }
    expect(err).not.toBeNull(); // the mismatched feed was rejected on-chain
    expect(await chain.readRoundStatus(true)).not.toBe(1); // no round opened

    await chain.commitAndUndelegate(); // free the shared house
  }, 180_000);

  // --- SOL stakes via wSOL: the stake mint is wrapped SOL; the client wraps native SOL on
  // buy-in and unwraps (closes the ATA) on withdraw. Uses the bootstrapped wSOL house. ---
  it("runs a full 60-second production Track round, then opens and restores Highway", async () => {
    const conn = devnetConn();
    const funder = await loadFunder();

    const mint = new PublicKey("So11111111111111111111111111111111111111112"); // wSOL house (bootstrapped)
    const player = await fundedPlayer(conn, funder, null, 0.4 * LAMPORTS_PER_SOL);
    const { port, chain } = chainFor(player, mint);
    await port.connect();
    let cleanupChain = chain;

    try {
      await chain.wrapForBuyIn(50_000_000); // wrap 0.05 SOL → wSOL
      await chain.buyIn(50_000_000);
      expect(await chain.readPlayerBalance()).toBe(50_000_000n);
      await chain.ensureRoundInited();
      await chain.sliceFromPot(maxPayoutBase(10_000_000));
      await chain.delegate();

      await chain.open("SOL", 1, 10, 10_000_000, 60, 200_000); // production Track: 0.01 SOL, 10x, 60s
      expect(await chain.readRoundStatus(true)).toBe(1);
      const trackDeadline = Date.now() + 90_000;
      let track = await chain.readRound(true);
      while (Date.now() < trackDeadline && track?.status !== 2) {
        await sleep(2_000);
        track = await chain.readRound(true);
      }
      expect(track?.status).toBe(2);
      expect(track?.outcome).toBe(3); // the one-minute clock, not a client cash-out, ended Track

      await chain.open("SOL", -1, 10, 1_000_000, HIGHWAY_DURATION_SENTINEL, 200_000);
      const highwayDeadline = Date.now() + 10_000;
      let highway = await chain.readRound(true);
      while (Date.now() < highwayDeadline && (!highway || !isHighwayRound(highway))) {
        await sleep(500);
        highway = await chain.readRound(true);
      }
      expect(highway && isHighwayRound(highway)).toBe(true);
      await sleep(5_000);

      // A fresh chain client (the page-reload boundary) must rediscover the same live Highway round.
      const restored = createChainRound({ wallet: portToTxWallet(port), mint });
      cleanupChain = restored;
      expect(await restored.delegationState()).toBe("reuse");
      const restoredRound = await restored.readRound(true);
      expect(restoredRound && isHighwayRound(restoredRound)).toBe(true);
    } finally {
      // Best-effort teardown runs even when an assertion fails: never strand a delegated till,
      // open round, play balance, wrapped SOL, or faucet funds in a throwaway wallet.
      const state = await cleanupChain.delegationState().catch(() => "fresh" as const);
      if (state === "reuse") {
        await cleanupChain.close().catch(() => undefined);
        await cleanupChain.commitAndUndelegate().catch(() => undefined);
      }
      await cleanupChain.sweepTill().catch(() => undefined);
      const l1 = await cleanupChain.readPlayerBalance(false).catch(() => 0n);
      if (l1 > 0n) await cleanupChain.withdraw(Number(l1)).catch(() => undefined);
      await cleanupChain.unwrapAll().catch(() => undefined);

      const refund = await conn.getBalance(player.publicKey);
      if (refund > 5_000n) {
        await sendIxs(conn, [SystemProgram.transfer({
          fromPubkey: player.publicKey,
          toPubkey: funder.publicKey,
          lamports: refund - 5_000n, // fee leaves the throwaway system account at exactly zero
        })], [player]);
      }
    }
    expect(await cleanupChain.readPlayerBalance(false)).toBe(0n);
  }, 240_000);
});
