import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { watchAccounts, wsUrlOf } from "./account-watch";

class FakeWs {
  static all: FakeWs[] = [];
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) { FakeWs.all.push(this); }
  send(s: string) { this.sent.push(JSON.parse(s)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  /** confirm every subscribe with sub id 100 + request id */
  ack() { for (const r of this.sent) this.recv({ jsonrpc: "2.0", id: r.id, result: 100 + r.id }); }
  push(sub: number, bytes: number[], slot = 1, lamports = 0) {
    const b64 = Buffer.from(bytes).toString("base64");
    this.recv({ jsonrpc: "2.0", method: "accountNotification", params: { subscription: sub, result: { context: { slot }, value: { lamports, data: [b64, "base64"] } } } });
  }
}

const ACCTS = { round: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr", player: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu" };
const WS = FakeWs as unknown as typeof WebSocket;

beforeEach(() => { vi.useFakeTimers(); FakeWs.all = []; });
afterEach(() => vi.useRealTimers());

describe("watchAccounts", () => {
  it("subscribes to every account at the commitment asked and routes updates by subscription", () => {
    const got: [string, number[], number, number][] = [];
    const h = watchAccounts({ url: "wss://er", accounts: ACCTS, commitment: "confirmed", onData: (k, d, l, slot) => got.push([k, [...d], l, slot]), WebSocketImpl: WS });
    const ws = FakeWs.all[0];
    ws.open();
    expect(ws.sent.map((r) => [r.method, r.params[0], r.params[1]])).toEqual([
      ["accountSubscribe", ACCTS.round, { encoding: "base64", commitment: "confirmed" }],
      ["accountSubscribe", ACCTS.player, { encoding: "base64", commitment: "confirmed" }],
    ]);
    ws.ack();
    ws.push(102, [7, 8], 5, 1234);
    ws.push(101, [1]);
    ws.push(999, [9]); // unknown subscription
    expect(got).toEqual([["player", [7, 8], 1234, 5], ["round", [1], 0, 1]]);
    h.stop();
  });

  it("drops an update older than one already delivered for that account", () => {
    const got: number[] = [];
    const h = watchAccounts({ url: "wss://er", accounts: ACCTS, onData: (_k, d) => got.push(d[0]), WebSocketImpl: WS });
    const ws = FakeWs.all[0];
    ws.open(); ws.ack();
    ws.push(101, [1], 10);
    ws.push(101, [2], 9);  // older slot: stale
    ws.push(101, [3], 10); // same slot: a later write in that slot
    ws.push(102, [4], 3);  // other account keeps its own slot
    expect(got).toEqual([1, 3, 4]);
    h.stop();
  });

  it("reconnects after a drop, resubscribes, and says so once every subscription is back", () => {
    const reconnects: number[] = [];
    const got: string[] = [];
    const h = watchAccounts({ url: "wss://x", accounts: ACCTS, onData: (k) => got.push(k), onReconnect: () => reconnects.push(Date.now()), WebSocketImpl: WS });
    FakeWs.all[0].open(); FakeWs.all[0].ack();
    expect(reconnects).toHaveLength(0); // the first connect is not a reconnect
    FakeWs.all[0].close();
    vi.advanceTimersByTime(500);
    expect(FakeWs.all).toHaveLength(2);
    const ws = FakeWs.all[1];
    ws.open();
    expect(reconnects).toHaveLength(0); // not until the subscriptions are confirmed
    ws.ack();
    expect(reconnects).toHaveLength(1);
    ws.push(101, [1], 1); // slots restart per socket: an update after a reconnect is not stale
    expect(got).toEqual(["round"]);
    h.stop();
  });

  it("with stallMs, drops a socket that went quiet and opens a fresh one", () => {
    const h = watchAccounts({ url: "wss://x", accounts: ACCTS, onData: () => {}, stallMs: 5000, WebSocketImpl: WS });
    FakeWs.all[0].open();
    vi.advanceTimersByTime(6000);
    expect(FakeWs.all[0].readyState).toBe(3);
    vi.advanceTimersByTime(500);
    expect(FakeWs.all).toHaveLength(2);
    h.stop();
  });

  it("without stallMs, a quiet socket is left open (accounts that change rarely)", () => {
    const h = watchAccounts({ url: "wss://x", accounts: ACCTS, onData: () => {}, WebSocketImpl: WS });
    FakeWs.all[0].open();
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.all[0].readyState).toBe(1);
    expect(FakeWs.all).toHaveLength(1);
    h.stop();
  });

  it("stop closes the socket and never reconnects", () => {
    const h = watchAccounts({ url: "wss://x", accounts: ACCTS, onData: () => {}, WebSocketImpl: WS });
    FakeWs.all[0].open();
    h.stop();
    expect(FakeWs.all[0].readyState).toBe(3);
    vi.advanceTimersByTime(10_000);
    expect(FakeWs.all).toHaveLength(1);
  });
});

describe("wsUrlOf", () => {
  it("turns an RPC's http(s) URL into its websocket URL, path and key kept (web3.js's rule)", () => {
    expect(wsUrlOf("https://solana-mainnet.example.com/v2/abc")).toBe("wss://solana-mainnet.example.com/v2/abc");
    expect(wsUrlOf("http://127.0.0.1:8899")).toBe("ws://127.0.0.1:8900"); // an explicit port: the socket is on the next one
    expect(wsUrlOf("wss://already")).toBe("wss://already");
  });
});
