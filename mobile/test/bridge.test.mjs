import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBridge, parse, raceEnd } from "../src/game/bridge.js";

const harness = (ops = {}, on = {}) => {
  const sent = [];
  return { sent, receive: makeBridge({ send: (m) => sent.push(m), ops, on }) };
};

test("parse takes objects with a type only", () => {
  assert.deepEqual(parse('{"t":"ready"}'), { t: "ready" });
  assert.equal(parse("nope"), null);
  assert.equal(parse('"str"'), null);
  assert.equal(parse('{"x":1}'), null);
  assert.equal(parse(null), null);
});

test("a request is answered with its op's value", async () => {
  const h = harness({ connect: async () => ({ address: "abc" }) });
  await h.receive(JSON.stringify({ t: "req", id: 7, op: "connect" }));
  assert.deepEqual(h.sent, [{ t: "res", id: 7, ok: true, value: { address: "abc" } }]);
});

test("an op's undefined comes back null", async () => {
  const h = harness({ disconnect: async () => {} });
  await h.receive(JSON.stringify({ t: "req", id: "a", op: "disconnect" }));
  assert.deepEqual(h.sent, [{ t: "res", id: "a", ok: true, value: null }]);
});

test("a failing op answers ok:false with its message", async () => {
  const h = harness({ signMessage: async () => { throw new Error("no key"); } });
  await h.receive(JSON.stringify({ t: "req", id: 1, op: "signMessage", data: "AA==" }));
  assert.deepEqual(h.sent, [{ t: "res", id: 1, ok: false, error: "no key" }]);
});

test("an unknown op is refused, never left hanging", async () => {
  const h = harness({});
  await h.receive(JSON.stringify({ t: "req", id: 2, op: "toString" }));
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].ok, false);
});

test("a request without an id is dropped", async () => {
  const h = harness({ connect: async () => 1 });
  await h.receive(JSON.stringify({ t: "req", op: "connect" }));
  assert.deepEqual(h.sent, []);
});

test("other messages go to their handler", async () => {
  const got = [];
  const h = harness({}, { haptic: (m) => got.push(m.kind) });
  await h.receive(JSON.stringify({ t: "haptic", kind: "success" }));
  await h.receive(JSON.stringify({ t: "nobody" }));
  assert.deepEqual(got, ["success"]);
  assert.deepEqual(h.sent, []);
});

test("raceEnd keeps known outcomes with a number pnl", () => {
  assert.deepEqual(raceEnd({ outcome: "win", pnl: "1.5", asset: "SOL" }), { outcome: "win", pnl: 1.5, asset: "SOL" });
  assert.deepEqual(raceEnd({ outcome: "bail", pnl: -2 }), { outcome: "bail", pnl: -2, asset: null });
  assert.equal(raceEnd({ outcome: "draw", pnl: 1 }), null);
  assert.equal(raceEnd({ outcome: "win", pnl: "x" }), null);
});
