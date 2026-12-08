// Instruction builders for the raider and crate_roll programs, on the Codama-generated Kit
// clients (generated/, from scripts/gen-clients.mjs). Every builder takes the program id, so
// devnet and mainnet builds derive their PDAs under their own deploy.
//
// Accounts that must sign are passed as addresses and become no-op Kit signers here: they only
// mark the account as a signer in the instruction. The wallet signs the finished transaction
// bytes (SolanaWalletPort.signTransaction), the same way the Anchor client did.
//
// __fixtures__/anchor-ixs.json holds the bytes Anchor 1.2.2 built for these calls on both
// clusters; raider-ixs.test.ts pins every builder to them.
import { AccountRole, createNoopSigner, type Address, type Instruction } from "@solana/kit";
import {
  getBuyInInstructionAsync,
  getCancelPendingInstruction,
  getCloseInstruction,
  getCommitAndUndelegateInstruction,
  getDelegateSessionInstructionAsync,
  getFlipInstruction,
  getForceCloseInstruction,
  getFundHouseInstructionAsync,
  getInitFeedRegistryInstructionAsync,
  getInitHouseInstructionAsync,
  getInitRoundInstructionAsync,
  getLeverInstruction,
  getOpenInstructionAsync,
  getReleaseIdleInstruction,
  getSetFeedInstructionAsync,
  getSliceFromPotInstructionAsync,
  getSweepTillInstructionAsync,
  getTickInstruction,
  getWithdrawInstructionAsync,
} from "./generated/raider";
import { getRequestRollInstructionAsync } from "./generated/crate-roll";

/** An account address: a Kit `Address` string or anything with one (a web3.js 3 PublicKey). */
export type Addr = Address | { readonly address: Address } | { toBase58(): string };
export const addr = (a: Addr): Address =>
  typeof a === "string" ? a : "address" in a ? a.address : (a.toBase58() as Address);
const signer = (a: Addr) => createNoopSigner(addr(a));

/** The accounts every round-settling instruction (tick, cancel_pending, force_close) takes. */
export interface RoundAccounts { player: Addr; house: Addr; round: Addr; mint: Addr; priceUpdate: Addr; caller: Addr }
/** The accounts the player's own round actions (close, flip, lever) take. */
export interface ActionAccounts { player: Addr; house: Addr; round: Addr; mint: Addr; priceUpdate: Addr; playerAuthority: Addr }
/** The session trio a delegate / commit / release moves between L1 and the ER. */
export interface SessionAccounts { payer: Addr; player: Addr; house: Addr; round: Addr; mint: Addr }

export interface OpenArgs { asset: number; dir: number; lev: number; stake: number | bigint; dur: number | bigint; liq: number; grace: number; sl: number; tp: number; refund: number }
export interface FeedArgs { asset: number; feed: Addr; feedId: Uint8Array | number[]; enabled: boolean }

const roundAccts = (a: RoundAccounts) => ({ player: addr(a.player), house: addr(a.house), round: addr(a.round), mint: addr(a.mint), priceUpdate: addr(a.priceUpdate), caller: signer(a.caller) });
const actionAccts = (a: ActionAccounts) => ({ player: addr(a.player), house: addr(a.house), round: addr(a.round), mint: addr(a.mint), priceUpdate: addr(a.priceUpdate), playerAuthority: signer(a.playerAuthority) });
const sessionAccts = (a: SessionAccounts) => ({ payer: signer(a.payer), player: addr(a.player), house: addr(a.house), round: addr(a.round), mint: addr(a.mint) });

export function raiderIxs(programId: Addr) {
  const config = { programAddress: addr(programId) };
  return {
    tick: (a: RoundAccounts): Instruction => getTickInstruction(roundAccts(a), config),
    cancelPending: (a: RoundAccounts): Instruction => getCancelPendingInstruction(roundAccts(a), config),
    forceClose: (a: RoundAccounts): Instruction => getForceCloseInstruction(roundAccts(a), config),
    close: (a: ActionAccounts): Instruction => getCloseInstruction(actionAccts(a), config),
    flip: (a: ActionAccounts, newDir: number): Instruction => getFlipInstruction({ ...actionAccts(a), newDir }, config),
    lever: (a: ActionAccounts, newLev: number): Instruction => getLeverInstruction({ ...actionAccts(a), newLev }, config),
    releaseIdle: (a: SessionAccounts): Instruction => getReleaseIdleInstruction(sessionAccts(a), config),
    commitAndUndelegate: (a: SessionAccounts): Instruction => getCommitAndUndelegateInstruction(sessionAccts(a), config),

    /** The session trio onto the ER; `validator` rides as the one remaining account. */
    async delegateSession(a: SessionAccounts, validator: Addr): Promise<Instruction> {
      const ix = await getDelegateSessionInstructionAsync(sessionAccts(a), config);
      return { ...ix, accounts: [...ix.accounts, { address: addr(validator), role: AccountRole.READONLY }] };
    },
    open: (a: { player: Addr; house: Addr; round: Addr; mint: Addr; priceUpdate: Addr; registry: Addr; playerAuthority: Addr }, args: OpenArgs): Promise<Instruction> =>
      getOpenInstructionAsync({
        player: addr(a.player), house: addr(a.house), round: addr(a.round), mint: addr(a.mint), priceUpdate: addr(a.priceUpdate),
        registry: addr(a.registry), playerAuthority: signer(a.playerAuthority),
        asset: args.asset, dir: args.dir, lev: args.lev, stake: BigInt(args.stake), dur: BigInt(args.dur),
        liq: args.liq, grace: args.grace, sl: args.sl, tp: args.tp, refund: args.refund,
      }, config),
    sweepTill: (a: { payer: Addr; mint: Addr; owner: Addr; master: Addr; till: Addr }): Promise<Instruction> =>
      getSweepTillInstructionAsync({ payer: signer(a.payer), mint: addr(a.mint), owner: addr(a.owner), master: addr(a.master), till: addr(a.till) }, config),
    buyIn: (a: { owner: Addr; mint: Addr; player: Addr; ownerToken: Addr; vaultAuthority: Addr; vaultToken: Addr }, amount: number | bigint): Promise<Instruction> =>
      getBuyInInstructionAsync({
        owner: signer(a.owner), mint: addr(a.mint), player: addr(a.player), ownerToken: addr(a.ownerToken),
        vaultAuthority: addr(a.vaultAuthority), vaultToken: addr(a.vaultToken), amount: BigInt(amount),
      }, config),
    withdraw: (a: { owner: Addr; mint: Addr; player: Addr; ownerToken: Addr; vaultAuthority: Addr; vaultToken: Addr }, amount: number | bigint): Promise<Instruction> =>
      getWithdrawInstructionAsync({
        owner: signer(a.owner), mint: addr(a.mint), player: addr(a.player), ownerToken: addr(a.ownerToken),
        vaultAuthority: addr(a.vaultAuthority), vaultToken: addr(a.vaultToken), amount: BigInt(amount),
      }, config),
    initRound: (a: { owner: Addr; round: Addr }): Promise<Instruction> =>
      getInitRoundInstructionAsync({ owner: signer(a.owner), round: addr(a.round) }, config),
    sliceFromPot: (a: { owner: Addr; mint: Addr; master: Addr; till: Addr }, slice: number | bigint): Promise<Instruction> =>
      getSliceFromPotInstructionAsync({ owner: signer(a.owner), mint: addr(a.mint), master: addr(a.master), till: addr(a.till), slice: BigInt(slice) }, config),

    // --- operator instructions (scripts/bootstrap-devnet.mjs, scripts/mainnet-setup.mjs)
    initFeedRegistry: (a: { authority: Addr; registry: Addr }): Promise<Instruction> =>
      getInitFeedRegistryInstructionAsync({ authority: signer(a.authority), registry: addr(a.registry) }, config),
    setFeed: (a: { authority: Addr; registry: Addr }, f: FeedArgs): Promise<Instruction> =>
      getSetFeedInstructionAsync({
        authority: signer(a.authority), registry: addr(a.registry),
        asset: f.asset, feed: addr(f.feed), feedId: Uint8Array.from(f.feedId), enabled: f.enabled,
      }, config),
    initHouse: (a: { authority: Addr; mint: Addr; house: Addr; vaultAuthority: Addr; vaultToken: Addr }): Promise<Instruction> =>
      getInitHouseInstructionAsync({
        authority: signer(a.authority), mint: addr(a.mint), house: addr(a.house), vaultAuthority: addr(a.vaultAuthority), vaultToken: addr(a.vaultToken),
      }, config),
    fundHouse: (a: { funder: Addr; mint: Addr; house: Addr; funderToken: Addr; vaultAuthority: Addr; vaultToken: Addr }, amount: number | bigint): Promise<Instruction> =>
      getFundHouseInstructionAsync({
        funder: signer(a.funder), mint: addr(a.mint), house: addr(a.house), funderToken: addr(a.funderToken),
        vaultAuthority: addr(a.vaultAuthority), vaultToken: addr(a.vaultToken), amount: BigInt(amount),
      }, config),
  };
}

export const crateRollIxs = (programId: Addr) => ({
  requestRoll: (payer: Addr): Promise<Instruction> =>
    getRequestRollInstructionAsync({ payer: signer(payer) }, { programAddress: addr(programId) }),
});
