import { test } from "node:test";
import assert from "node:assert/strict";
import { answered, askGame, plugGame, toGame } from "../src/game/channel.js";

test("toGame without a game is dropped", () => {
  assert.equal(toGame({ t: "refresh" }), undefined);
});

test("askGame rejects with no game", async () => {
  await assert.rejects(askGame({ t: "withdraw" }, "withdrawn"), /isn't running/);
});

test("askGame resolves on its answer and rejects on a failed one", async () => {
  const sent = [];
  const unplug = plugGame((m) => sent.push(m));
  const ok = askGame({ t: "withdraw" }, "withdrawn");
  const bad = askGame({ t: "withdraw" }, "withdrawn");
  assert.equal(answered({ t: "other", id: sent[0].id, ok: true }), false, "wrong type ignored");
  assert.equal(answered({ t: "withdrawn", id: sent[0].id, ok: true }), true);
  assert.equal(answered({ t: "withdrawn", id: sent[1].id, ok: false, error: "Finish the race first" }), true);
  await ok;
  await assert.rejects(bad, /Finish the race first/);
  assert.equal(answered({ t: "withdrawn", id: sent[0].id, ok: true }), false, "answered once");
  unplug();
});

test("askGame times out", async () => {
  const unplug = plugGame(() => {});
  await assert.rejects(askGame({ t: "withdraw" }, "withdrawn", 5), /didn't answer/);
  unplug();
});
