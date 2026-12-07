// Messages to the game from anywhere in the app: GameHost plugs its sender in.
let sender = null;

export const plugGame = (fn) => {
  sender = fn;
  return () => {
    if (sender === fn) sender = null;
  };
};

/** Posts `msg` to the game (BRIDGE.md, App → game); dropped while no game is mounted. */
export const toGame = (msg) => sender?.(msg);

// App → game asks with an answer (BRIDGE.md: withdraw → withdrawn): { id } goes out, the
// game's { t: answer, id, ok, error? } settles it. GameHost hands every game message to
// `answered` first.
let nextId = 1;
const waiting = new Map();

/** Posts `{...msg, id}` and resolves with the game's answer of type `answer`; rejects with
 *  its error, or when no game is mounted, or after `ms`. */
export function askGame(msg, answer, ms = 90_000) {
  if (!sender) return Promise.reject(new Error("The game isn't running."));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("The game didn't answer. Try again."));
    }, ms);
    waiting.set(id, { answer, timer, resolve, reject });
    sender({ ...msg, id });
  });
}

/** True when `m` answered an askGame (and settles it). */
export function answered(m) {
  const w = waiting.get(m?.id);
  if (!w || m.t !== w.answer) return false;
  waiting.delete(m.id);
  clearTimeout(w.timer);
  if (m.ok) w.resolve(m);
  else w.reject(new Error(typeof m.error === "string" && m.error ? m.error : "The game couldn't do that."));
  return true;
}
