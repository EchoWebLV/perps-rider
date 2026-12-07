// The app's side of the game ↔ app messages (BRIDGE.md). No React Native here, so
// `npm test` runs it in Node.

/** The message in `json`, or null when it isn't one (not JSON, not an object, no `t`). */
export function parse(json) {
  if (typeof json !== "string") return null;
  try {
    const m = JSON.parse(json);
    return m && typeof m === "object" && typeof m.t === "string" ? m : null;
  } catch {
    return null;
  }
}

/** An error's text for the game: its message, never a stack. */
const reason = (e) => (e && typeof e.message === "string" && e.message) || String(e ?? "failed");

/**
 * `send(msg)` posts to the game; `ops[op](data)` answers a request (BRIDGE.md, Requests);
 * `on[t](msg)` takes every other message. Returns `receive(json)` for GameView's onMessage.
 * A request with no such op is answered `ok:false` at once, so the game never hangs on one.
 */
export function makeBridge({ send, ops, on }) {
  return async function receive(json) {
    const m = parse(json);
    if (!m) return;
    if (m.t !== "req") {
      on[m.t]?.(m);
      return;
    }
    if (typeof m.id !== "number" && typeof m.id !== "string") return;
    const op = Object.hasOwn(ops, m.op) ? ops[m.op] : null;
    if (!op) {
      send({ t: "res", id: m.id, ok: false, error: `the app has no "${m.op}"` });
      return;
    }
    try {
      const value = await op(m.data);
      send({ t: "res", id: m.id, ok: true, value: value ?? null });
    } catch (e) {
      send({ t: "res", id: m.id, ok: false, error: reason(e) });
    }
  };
}

/** Haptic kinds the game may ask for (BRIDGE.md). */
export const HAPTICS = ["tap", "light", "medium", "heavy", "success", "warning", "error"];

/** A race end the app shows: { outcome, pnl, asset } with a known outcome and a finite pnl;
 *  null otherwise. */
export function raceEnd(m) {
  if (!["win", "loss", "liquidated", "bail"].includes(m?.outcome)) return null;
  const pnl = Number(m.pnl);
  if (!Number.isFinite(pnl)) return null;
  return { outcome: m.outcome, pnl, asset: typeof m.asset === "string" ? m.asset : null };
}
