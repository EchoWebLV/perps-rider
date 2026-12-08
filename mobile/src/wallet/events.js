// The DOM event pieces web3.js 3's subscriptions run on (it uses Kit's), for React Native: RN 0.83
// has no global EventTarget, Event or CustomEvent, and its AbortSignal (the abort-controller
// package) has no `reason`, no `throwIfAborted` and ignores addEventListener's `signal` option.
// Kit reads globalThis.EventTarget once, when its modules load, so this runs before any of them
// (polyfill.js). Each piece is put in only where it is missing; Node and browsers keep their own.
// No imports on purpose: nothing here may load a Kit module early.

const LISTENERS = new WeakMap(); // target -> Map(type -> [{ listener, capture, once }])
const STOPPED = new WeakSet(); // events whose stopImmediatePropagation() was called

const flags = (options) =>
  options !== null && typeof options === "object"
    ? { capture: !!options.capture, once: !!options.once, signal: options.signal }
    : { capture: !!options, once: false, signal: undefined };

function report(err) {
  if (typeof globalThis.reportError === "function") globalThis.reportError(err);
  else setTimeout(() => { throw err; });
}

export class Event {
  constructor(type, init) {
    if (arguments.length === 0) throw new TypeError("Failed to construct 'Event': 1 argument required, but only 0 present.");
    this.type = String(type);
    this.bubbles = !!init?.bubbles;
    this.cancelable = !!init?.cancelable;
    this.composed = !!init?.composed;
    this.defaultPrevented = false;
    this.isTrusted = false;
    this.target = null;
    this.currentTarget = null;
    this.timeStamp = Date.now();
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {}
  stopImmediatePropagation() {
    STOPPED.add(this);
  }
}

export class CustomEvent extends Event {
  constructor(type, init) {
    super(type, init);
    this.detail = init?.detail ?? null;
  }
}

export class EventTarget {
  addEventListener(type, listener, options) {
    if (listener == null) return;
    const { capture, once, signal } = flags(options);
    if (signal?.aborted) return;
    let byType = LISTENERS.get(this);
    if (!byType) LISTENERS.set(this, (byType = new Map()));
    let list = byType.get(type);
    if (!list) byType.set(type, (list = []));
    if (list.some((l) => l.listener === listener && l.capture === capture)) return;
    list.push({ listener, capture, once });
    signal?.addEventListener("abort", () => this.removeEventListener(type, listener, { capture }), { once: true });
  }

  removeEventListener(type, listener, options) {
    const { capture } = flags(options);
    const list = LISTENERS.get(this)?.get(type);
    const i = list ? list.findIndex((l) => l.listener === listener && l.capture === capture) : -1;
    if (i >= 0) list.splice(i, 1);
  }

  dispatchEvent(event) {
    if (event == null || typeof event.type !== "string") {
      throw new TypeError("Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.");
    }
    const own = event instanceof Event;
    if (own) event.target = event.currentTarget = this;
    const list = LISTENERS.get(this)?.get(event.type);
    // A listener added during the dispatch waits for the next one; one removed during it is skipped.
    for (const entry of list ? list.slice() : []) {
      if (!list.includes(entry)) continue;
      if (entry.once) list.splice(list.indexOf(entry), 1);
      try {
        if (typeof entry.listener === "function") entry.listener.call(this, event);
        else entry.listener.handleEvent(event);
      } catch (err) {
        report(err);
      }
      if (STOPPED.has(event)) break;
    }
    if (own) event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

function abortError() {
  const err = new Error("This operation was aborted");
  err.name = "AbortError";
  return err;
}

/** Fills in what is missing. Safe to call more than once. */
export function installEvents() {
  const g = /** @type {any} */ (globalThis);
  if (typeof g.Event !== "function") g.Event = Event;
  if (typeof g.CustomEvent !== "function") g.CustomEvent = CustomEvent;
  if (typeof g.EventTarget !== "function") g.EventTarget = EventTarget;

  const AC = g.AbortController;
  const AS = g.AbortSignal;
  if (typeof AC !== "function" || typeof AS !== "function") return;

  if (!("reason" in AS.prototype)) {
    const reasons = new WeakMap();
    Object.defineProperty(AS.prototype, "reason", { configurable: true, get() { return reasons.get(this); } });
    const abort = AC.prototype.abort;
    AC.prototype.abort = function (reason) {
      const { signal } = this;
      if (!signal.aborted) reasons.set(signal, reason === undefined ? abortError() : reason);
      return abort.call(this);
    };
  }
  if (typeof AS.prototype.throwIfAborted !== "function") {
    AS.prototype.throwIfAborted = function () {
      if (this.aborted) throw this.reason;
    };
  }

  // Does an "abort" listener added with { signal } go away when that signal aborts?
  const a = new AC();
  const b = new AC();
  let heard = false;
  a.signal.addEventListener("abort", () => { heard = true; }, { signal: b.signal });
  b.abort();
  a.abort();
  if (heard) {
    const add = AS.prototype.addEventListener;
    AS.prototype.addEventListener = function (type, listener, options) {
      const { capture, signal } = flags(options);
      if (!signal) return add.call(this, type, listener, options);
      if (signal.aborted) return;
      add.call(this, type, listener, options);
      signal.addEventListener("abort", () => this.removeEventListener(type, listener, capture), { once: true });
    };
  }
}
