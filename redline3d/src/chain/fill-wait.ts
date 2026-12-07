/* ============================================================================
   fill-wait.ts — wait for the round's crank to fill a request
   ----------------------------------------------------------------------------
   open / close / flip / lever only RECORD a request (round status 3 or 4); the
   round's crank fills it at the first price posted FILL_DELAY_SLOTS later
   (onchain pending.rs), so the player never trades at a price they could see.
   The tx's slot orders the states: the first round state after that slot that
   is no longer pending is the answer. Mirrors pending.rs; change both together.
   ============================================================================ */

import type { RoundSnap } from "./chain-round";

export const FILL_DELAY_SLOTS = 12;
export const FILL_WINDOW_SLOTS = 20;
export const PENDING_TIMEOUT_SLOTS = 200;

export const STATUS_IDLE = 0;
export const STATUS_OPEN = 1;
export const STATUS_SETTLED = 2;
/** stake debited, waiting for the entry fill: no position yet */
export const STATUS_PENDING_OPEN = 3;
/** an open position with a close / flip / lever waiting for its fill */
export const STATUS_PENDING_ACTION = 4;

export function isLive(status: number): boolean {
  return status === STATUS_OPEN || status === STATUS_PENDING_OPEN || status === STATUS_PENDING_ACTION;
}

export function hasPosition(status: number): boolean {
  return status === STATUS_OPEN || status === STATUS_PENDING_ACTION;
}

export function isPending(status: number): boolean {
  return status === STATUS_PENDING_OPEN || status === STATUS_PENDING_ACTION;
}

export type FillAction = "open" | "close" | "flip" | "lever";

/** Nothing filled the request in its window (the crank and the keeper both missed it), so it
 *  was dropped: an open handed the stake back, an action left the position as it was. */
export class FillMissedError extends Error {
  readonly code = "fill_missed" as const;
  constructor(readonly action: FillAction) {
    super(`the ${action} was not filled in time; nothing changed`);
    this.name = "FillMissedError";
  }
}

/** The request is still pending after every rescue (the ER is down or unreachable). */
export class FillTimeoutError extends Error {
  readonly code = "fill_timeout" as const;
  constructor() { super("the round did not answer in time"); this.name = "FillTimeoutError"; }
}

export interface Filled { snap: RoundSnap; slot: number; }

export interface FillWaitDeps {
  /** the round's states from the ER socket, each with its slot; returns the unsubscribe */
  listen(cb: (snap: RoundSnap, slot: number) => void): () => void;
  /** one read of the round with the slot it was read at */
  read(): Promise<{ snap: RoundSnap | null; slot: number }>;
  /** unstick a request nobody filled (a tick past its window, else cancel_pending) */
  rescue(): Promise<void>;
}

export interface FillWaitOpts {
  /** the status the request left the round in (3 for an open, 4 for an action) */
  pending: number;
  /** no fill by then (the window is 32 slots, 1.6 s): read, rescue, read */
  rescueAfterMs?: number;
  giveUpMs?: number;
}

/** Listen first, then `start` (the send; it returns the tx's slot), then wait for the first
 *  state after that slot that left `pending`. A read right after the confirm covers a push the
 *  socket missed; past `rescueAfterMs` the request is rescued once. */
export async function awaitFill(deps: FillWaitDeps, start: () => Promise<number>, opts: FillWaitOpts): Promise<Filled> {
  const early: Filled[] = [];
  let offer = (snap: RoundSnap, slot: number) => { early.push({ snap, slot }); };
  const off = deps.listen((snap, slot) => offer(snap, slot));
  try {
    const after = await start();
    return await new Promise<Filled>((resolve, reject) => {
      let done = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const finish = (f: Filled | null, e?: Error) => {
        if (done) return;
        done = true;
        timers.forEach(clearTimeout);
        if (f) resolve(f); else reject(e);
      };
      offer = (snap, slot) => { if (slot > after && snap.status !== opts.pending) finish({ snap, slot }); };
      early.forEach((f) => offer(f.snap, f.slot));
      const look = () => deps.read().then(({ snap, slot }) => { if (snap) offer(snap, slot); }, () => {});
      void look();
      timers.push(setTimeout(() => {
        void look()
          .then(() => (done ? undefined : deps.rescue().catch(() => {})))
          .then(() => (done ? undefined : look()));
      }, opts.rescueAfterMs ?? 3_000));
      timers.push(setTimeout(() => {
        void look().then(() => finish(null, new FillTimeoutError()));
      }, opts.giveUpMs ?? 15_000));
    });
  } finally {
    off();
  }
}

/** What a resolved request means: a settle answers anything; otherwise an open is filled at
 *  status 1, a flip or lever when the round shows the new side or leverage. The rest was
 *  dropped. `want` is the requested dir (flip) or leverage (lever). */
export function checkFill(action: FillAction, snap: RoundSnap, want?: number): void {
  if (snap.status === STATUS_SETTLED) return;
  if (snap.status === STATUS_OPEN) {
    if (action === "open") return;
    if (action === "flip" && snap.dir === want) return;
    if (action === "lever" && snap.lev === want) return;
  }
  throw new FillMissedError(action);
}
