import {
  AccountRole,
  appendTransactionMessageInstruction,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getProgramDerivedAddress,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type ReadonlyUint8Array,
} from "@solana/kit";
import {
  decodeRoundAccount,
  isLiveStatus,
  ROUND_ACCOUNT_SIZE,
  STATUS_PENDING_ACTION,
  STATUS_PENDING_OPEN,
  type RoundAccount,
} from "./round-account.js";

// Round keeper: the backstop for each round's native crank. open / close / flip / lever only
// record a request; the crank fills it at the first price posted FILL_DELAY_SLOTS later. If
// the crank misses, this ticks the round from the server (tick is permissionless and the
// program picks the price, so the caller never chooses an outcome). Mirrors pending.rs.
export const FILL_DELAY_SLOTS = 12;
export const PENDING_TIMEOUT_SLOTS = 200;

export type KeeperKind = "tick" | "cancel_pending";
export type KeeperSend = (kind: KeeperKind, round: RoundAccount) => Promise<void>;

export interface RoundKeeper {
  /** a round's latest state (null: the account is gone) */
  onRound(roundPda: string, round: RoundAccount | null): void;
  onSlot(slot: number): void;
  live(): number;
}

/** An error's text with kit's preflight logs and custom program codes: kit drops its messages
 *  when NODE_ENV is production, so the context is the part that is always there. */
function errorText(e: unknown, depth = 0): string {
  if (e == null || depth > 4) return "";
  if (typeof e !== "object") return String(e);
  const err = e as { message?: unknown; context?: { logs?: unknown; code?: unknown }; cause?: unknown };
  const parts = [String(err.message ?? "")];
  if (Array.isArray(err.context?.logs)) parts.push(...err.context.logs.map(String));
  if (typeof err.context?.code === "number") parts.push(`0x${err.context.code.toString(16)}`);
  parts.push(errorText(err.cause, depth + 1));
  return parts.join("\n");
}

/** The round settled, or the request filled or unwound, before the keeper's tx ran. */
export function isExpectedRace(e: unknown): boolean {
  return /\b(NoOpenRound|NothingPending|NotYetExpired)\b|0x1773\b|0x1785\b|0x1778\b/.test(errorText(e));
}

function isPending(status: number): boolean {
  return status === STATUS_PENDING_OPEN || status === STATUS_PENDING_ACTION;
}

export function makeRoundKeeper(options: {
  send: KeeperSend;
  /** an open round with nothing due is ticked at most once per this many slots */
  everySlots?: number;
  onError?: (round: RoundAccount, error: unknown) => void;
}): RoundKeeper {
  const everySlots = options.everySlots ?? 2;
  const rounds = new Map<string, { round: RoundAccount; lastSlot: number; inFlight: boolean }>();
  const logged = new Set<string>();

  function step(entry: { round: RoundAccount; lastSlot: number; inFlight: boolean }, slot: number): void {
    const { round } = entry;
    if (entry.inFlight) return;
    let kind: KeeperKind = "tick";
    if (isPending(round.status)) {
      if (slot >= round.exitTs + PENDING_TIMEOUT_SLOTS) kind = "cancel_pending";
      else if (slot < round.exitTs + FILL_DELAY_SLOTS) {
        // not due yet: an entry has nothing to do; an open position still gets its heartbeat
        if (round.status === STATUS_PENDING_OPEN || slot - entry.lastSlot < everySlots) return;
      }
      // due: every slot until it fills, so a missed crank leaves no gap to time
    } else if (slot - entry.lastSlot < everySlots) return;
    entry.inFlight = true;
    entry.lastSlot = slot;
    options.send(kind, round).catch((error) => {
      if (isExpectedRace(error)) return;
      const key = `${round.roundPda}:${round.exitRaw}`;
      if (logged.has(key)) return;
      logged.add(key);
      options.onError?.(round, error);
    }).finally(() => { entry.inFlight = false; });
  }

  return {
    onRound(roundPda, round) {
      if (!round || !isLiveStatus(round.status)) { rounds.delete(roundPda); return; }
      const entry = rounds.get(roundPda);
      if (entry) entry.round = round;
      else rounds.set(roundPda, { round, lastSlot: -Infinity, inFlight: false });
    },
    onSlot(slot) {
      for (const entry of rounds.values()) step(entry, slot);
    },
    live: () => rounds.size,
  };
}

const IX_DATA: Record<KeeperKind, Uint8Array> = {
  tick: Uint8Array.from([92, 79, 44, 8, 101, 80, 63, 15]),
  cancel_pending: Uint8Array.from([74, 87, 109, 242, 64, 192, 151, 71]),
};

/** tick / cancel_pending share the ForceCloseRound accounts: player, till, round, mint,
 *  the round's own feed, and any signer. */
export async function buildKeeperIx(
  kind: KeeperKind,
  round: RoundAccount,
  ctx: { programId: Address; mint: Address; caller: KeyPairSigner },
): Promise<Instruction & { accounts: { address: Address; role: AccountRole }[]; data: Uint8Array }> {
  const enc = getAddressEncoder();
  const owner = enc.encode(round.owner as Address);
  const mint = enc.encode(ctx.mint);
  const pda = async (seeds: (string | ReadonlyUint8Array)[]) =>
    (await getProgramDerivedAddress({ programAddress: ctx.programId, seeds }))[0];
  const [player, till, roundPda] = await Promise.all([
    pda(["player", owner, mint]),
    pda(["house2", mint, owner]),
    pda(["round", owner]),
  ]);
  return {
    programAddress: ctx.programId,
    accounts: [
      { address: player, role: AccountRole.WRITABLE },
      { address: till, role: AccountRole.WRITABLE },
      { address: roundPda, role: AccountRole.WRITABLE },
      { address: ctx.mint, role: AccountRole.READONLY },
      { address: round.feed as Address, role: AccountRole.READONLY },
      { address: ctx.caller.address, role: AccountRole.READONLY_SIGNER, signer: ctx.caller } as { address: Address; role: AccountRole },
    ],
    data: IX_DATA[kind],
  };
}

export interface ErRoundKeeper {
  start(): Promise<void>;
  stop(): void;
}

/** The keeper on a MagicBlock ER: rounds from a program subscription (seeded by one
 *  getProgramAccounts, again after every reconnect), the clock from a slot subscription, and
 *  a fresh in-memory signer (the ER charges no fees). */
export function makeErRoundKeeper(options: {
  rpcUrl: string;
  wsUrl?: string;
  programId: string;
  mint: string;
  everySlots?: number;
  onError?: (round: RoundAccount, error: unknown) => void;
  onWarn?: (message: string, error?: unknown) => void;
}): ErRoundKeeper {
  const rpc = createSolanaRpc(options.rpcUrl);
  const subs = createSolanaRpcSubscriptions(options.wsUrl ?? options.rpcUrl.replace(/^http/, "ws"));
  const programId = options.programId as Address;
  const mint = options.mint as Address;
  let caller: KeyPairSigner | undefined;
  let abort: AbortController | undefined;
  // one blockhash per slot: a round's next tick lands in a later slot, so its tx differs
  let hash: { slot: number; value: Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }> } | undefined;
  let slotNow = 0;

  function blockhash() {
    if (!hash || hash.slot !== slotNow) {
      const value = rpc.getLatestBlockhash({ commitment: "confirmed" }).send().then((r) => r.value);
      value.catch(() => { if (hash?.value === value) hash = undefined; });
      hash = { slot: slotNow, value };
    }
    return hash.value;
  }

  const send: KeeperSend = async (kind, round) => {
    const signer = caller!;
    const [ix, lifetime] = await Promise.all([buildKeeperIx(kind, round, { programId, mint, caller: signer }), blockhash()]);
    const message = pipe(
      createTransactionMessage({ version: "legacy" }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstruction(ix, m),
    );
    const signed = await signTransactionMessageWithSigners(message);
    // preflight on: a refusal (a race, a stale feed) comes back here instead of landing
    await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
  };

  const keeper = makeRoundKeeper({ send, everySlots: options.everySlots, onError: options.onError });
  const dataSize = BigInt(ROUND_ACCOUNT_SIZE);

  async function seed(): Promise<void> {
    const accounts = await rpc.getProgramAccounts(programId, {
      commitment: "confirmed", encoding: "base64", filters: [{ dataSize }],
    }).send();
    for (const { pubkey, account } of accounts) {
      keeper.onRound(pubkey, decodeRoundAccount(pubkey, Buffer.from(account.data[0], "base64")));
    }
  }

  async function run(signal: AbortSignal): Promise<void> {
    const [slots, rounds] = await Promise.all([
      subs.slotNotifications().subscribe({ abortSignal: signal }),
      subs.programNotifications(programId, { commitment: "confirmed", encoding: "base64", filters: [{ dataSize }] })
        .subscribe({ abortSignal: signal }),
    ]);
    await seed();
    await Promise.race([
      (async () => {
        for await (const n of rounds) {
          const { pubkey, account } = n.value;
          keeper.onRound(pubkey, decodeRoundAccount(pubkey, Buffer.from(account.data[0], "base64")));
        }
      })(),
      (async () => {
        for await (const n of slots) {
          slotNow = Number(n.slot);
          keeper.onSlot(slotNow);
        }
      })(),
    ]);
  }

  return {
    async start() {
      if (abort) return;
      caller = await generateKeyPairSigner();
      const controller = new AbortController();
      abort = controller;
      void (async () => {
        while (!controller.signal.aborted) {
          // each pass owns its sockets: a dropped one ends the pass, and the next resubscribes
          const pass = new AbortController();
          const stopPass = () => pass.abort();
          controller.signal.addEventListener("abort", stopPass, { once: true });
          try {
            await run(pass.signal);
          } catch (error) {
            if (!controller.signal.aborted) options.onWarn?.("[round_keeper_socket_dropped]", error);
          } finally {
            pass.abort();
            controller.signal.removeEventListener("abort", stopPass);
          }
          if (!controller.signal.aborted) await new Promise((r) => setTimeout(r, 1_000));
        }
      })();
    },
    stop() {
      abort?.abort();
      abort = undefined;
    },
  };
}
