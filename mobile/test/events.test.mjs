import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CustomEvent, Event, EventTarget } from "../src/wallet/events.js";

test("listeners hear their type, once listeners only once, duplicates are one", () => {
  const t = new EventTarget();
  const heard = [];
  const f = (e) => heard.push(["f", e.type, e.detail, e.target === t]);
  t.addEventListener("message", f);
  t.addEventListener("message", f);
  t.addEventListener("message", { handleEvent: (e) => heard.push(["obj", e.detail]) }, { once: true });
  t.addEventListener("other", () => heard.push(["other"]));
  assert.equal(t.dispatchEvent(new CustomEvent("message", { detail: 1 })), true);
  t.dispatchEvent(new CustomEvent("message", { detail: 2 }));
  assert.deepEqual(heard, [["f", "message", 1, true], ["obj", 1], ["f", "message", 2, true]]);
  t.removeEventListener("message", f);
  t.dispatchEvent(new Event("message"));
  assert.equal(heard.length, 3);
});

test("a listener added with a signal goes when the signal aborts", () => {
  const t = new EventTarget();
  const c = new AbortController();
  let n = 0;
  t.addEventListener("x", () => n++, { signal: c.signal });
  t.dispatchEvent(new Event("x"));
  c.abort();
  t.dispatchEvent(new Event("x"));
  t.addEventListener("x", () => n++, { signal: c.signal });
  t.dispatchEvent(new Event("x"));
  assert.equal(n, 1);
});

test("removal during a dispatch skips the removed listener; a throwing one doesn't stop the rest", () => {
  const t = new EventTarget();
  const heard = [];
  const b = () => heard.push("b");
  t.addEventListener("x", () => { heard.push("a"); t.removeEventListener("x", b); });
  t.addEventListener("x", b);
  const reported = [];
  const prev = globalThis.reportError;
  globalThis.reportError = (e) => reported.push(e.message);
  try {
    t.addEventListener("x", () => { throw new Error("boom"); });
    t.addEventListener("x", () => heard.push("d"));
    t.dispatchEvent(new Event("x"));
  } finally {
    globalThis.reportError = prev;
  }
  assert.deepEqual(heard, ["a", "d"]);
  assert.deepEqual(reported, ["boom"]);
});

// On React Native's globals (no EventTarget/Event/CustomEvent; AbortController from the
// abort-controller package, as RN's setUpXHR.js installs it), in a process of its own.
const RN_CHECK = `
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(new URL("./node_modules/react-native/Libraries/Core/setUpXHR.js", "file://" + process.cwd() + "/"));
const ac = require("abort-controller/dist/abort-controller");
for (const k of ["EventTarget", "Event", "CustomEvent"]) delete globalThis[k];
globalThis.AbortController = ac.AbortController;
globalThis.AbortSignal = ac.AbortSignal;
assert.equal("reason" in AbortSignal.prototype, false);
const { installEvents } = await import("./src/wallet/events.js");
installEvents();
installEvents();
assert.equal(typeof EventTarget, "function");
assert.equal(typeof CustomEvent, "function");
const a = new AbortController();
a.abort();
assert.equal(a.signal.reason.name, "AbortError");
const b = new AbortController();
b.abort("why");
assert.equal(b.signal.reason, "why");
assert.throws(() => b.signal.throwIfAborted(), (e) => e === "why");
new AbortController().signal.throwIfAborted();
const outer = new AbortController();
const inner = new AbortController();
let heard = 0;
outer.signal.addEventListener("abort", () => heard++, { signal: inner.signal });
inner.abort();
outer.abort();
assert.equal(heard, 0);
// Kit's own React Native build of the event plumbing web3.js 3 subscriptions use.
const kit = await import("./node_modules/@solana/subscribable/dist/index.native.mjs");
const source = new EventTarget();
const pub = kit.demultiplexDataPublisher(kit.getDataPublisherFromEventEmitter(source), "message", (m) => ["n" + m.sub, m.value]);
const stop = new AbortController();
const it = kit.createAsyncIterableFromDataPublisher({ abortSignal: stop.signal, dataChannelName: "n7", dataPublisher: pub, errorChannelName: "error" })[Symbol.asyncIterator]();
const next = it.next();
source.dispatchEvent(new CustomEvent("message", { detail: { sub: 8, value: "not ours" } }));
source.dispatchEvent(new CustomEvent("message", { detail: { sub: 7, value: "ours" } }));
assert.deepEqual(await next, { done: false, value: "ours" });
const after = it.next();
stop.abort();
assert.deepEqual(await after, { done: true, value: undefined });
console.log("rn-ok");
`;

test("on React Native's globals it fills in what Kit's subscriptions need, and they run", () => {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--input-type=module", "-e", RN_CHECK], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /rn-ok/);
});
