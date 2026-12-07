import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { connectErFeed, decodeErPrice } from "./er-feed";

// The BTC feed account (71wtTRDY…) as eu.magicblock.app served it on 2026-10-11:
// raw 8295894981601, exponent +8, publish_time 1791700017.
const BTC_B64 = "6qEOJKzvD+gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFZZC7DkGo40SZ9Sq+sNqXipH5tOO1+W1hD3Sh+XiGrZeGb34mLBwAAAAAAAAAAAAAIAAAAMSzLagAAAAAxLMtqAAAAAAAAAAAAAAAAAAAAAAAAAAAxDUI2AAAAAAA=";
const bytes = (b64: string) => Uint8Array.from(Buffer.from(b64, "base64"));

/** A PriceUpdateV2 with the given verification tag, raw price and exponent. */
function update(tag: 0 | 1, raw: bigint, expo: number, publishTime = 1791700000): Uint8Array {
  const b = new Uint8Array(134);
  const v = new DataView(b.buffer);
  let o = 40;
  b[o] = tag; o += tag === 0 ? 2 : 1;
  o += 32;
  v.setBigInt64(o, raw, true); o += 16;
  v.setInt32(o, expo, true); o += 4;
  v.setBigInt64(o, BigInt(publishTime), true);
  return b;
}

describe("decodeErPrice", () => {
  it("decodes a real ER account (positive exponent)", () => {
    expect(decodeErPrice(bytes(BTC_B64))).toEqual({ price: 82958.94981601, publishTime: 1791700017 });
  });

  it("skips the extra byte of a Partial verification level", () => {
    expect(decodeErPrice(update(0, 17250000000n, 8))?.price).toBe(172.5);
    expect(decodeErPrice(update(1, 17250000000n, 8))?.price).toBe(172.5);
  });

  it("reads a standard negative exponent the same way", () => {
    expect(decodeErPrice(update(1, 17250000000n, -8))?.price).toBe(172.5);
  });

  it("rejects short buffers and non-positive prices", () => {
    expect(decodeErPrice(new Uint8Array(60))).toBeNull();
    expect(decodeErPrice(update(1, 0n, 8))).toBeNull();
    expect(decodeErPrice(update(1, -5n, 8))).toBeNull();
  });
});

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
  push(sub: number, b64: string) {
    this.recv({ jsonrpc: "2.0", method: "accountNotification", params: { subscription: sub, result: { value: { data: [b64, "base64"] } } } });
  }
}

const FEEDS = { BTC: "71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr", SOL: "ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu" };
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

beforeEach(() => { vi.useFakeTimers(); FakeWs.all = []; });
afterEach(() => vi.useRealTimers());

describe("connectErFeed", () => {
  it("subscribes to every feed and routes updates by subscription", () => {
    const got: [string, number][] = [];
    const h = connectErFeed({ url: "wss://eu.magicblock.app", feeds: FEEDS, onPrice: (k, p) => got.push([k, p]), WebSocketImpl: FakeWs as any });
    const ws = FakeWs.all[0];
    expect(ws.url).toBe("wss://eu.magicblock.app");
    ws.open();
    expect(ws.sent.map((r) => [r.method, r.params[0], r.params[1].encoding])).toEqual([
      ["accountSubscribe", FEEDS.BTC, "base64"],
      ["accountSubscribe", FEEDS.SOL, "base64"],
    ]);
    ws.ack();
    ws.push(101, BTC_B64);
    ws.push(102, b64(update(1, 17250000000n, 8)));
    ws.push(999, BTC_B64); // unknown subscription: ignored
    expect(got).toEqual([["BTC", 82958.94981601], ["SOL", 172.5]]);
    h.stop();
  });

  it("reconnects after the socket drops and resubscribes", () => {
    const got: string[] = [];
    const h = connectErFeed({ url: "wss://x", feeds: FEEDS, onPrice: (k) => got.push(k), WebSocketImpl: FakeWs as any });
    FakeWs.all[0].open();
    FakeWs.all[0].close();
    expect(FakeWs.all).toHaveLength(1);
    vi.advanceTimersByTime(500);
    expect(FakeWs.all).toHaveLength(2);
    const ws = FakeWs.all[1];
    ws.open(); ws.ack(); ws.push(102, BTC_B64);
    expect(got).toEqual(["SOL"]);
    h.stop();
  });

  it("drops a socket that stops sending and opens a fresh one", () => {
    const h = connectErFeed({ url: "wss://x", feeds: FEEDS, onPrice: () => {}, WebSocketImpl: FakeWs as any });
    FakeWs.all[0].open();
    vi.advanceTimersByTime(6000);
    expect(FakeWs.all[0].readyState).toBe(3);
    vi.advanceTimersByTime(500);
    expect(FakeWs.all).toHaveLength(2);
    h.stop();
  });

  it("stop closes the socket and never reconnects", () => {
    const h = connectErFeed({ url: "wss://x", feeds: FEEDS, onPrice: () => {}, WebSocketImpl: FakeWs as any });
    FakeWs.all[0].open();
    h.stop();
    expect(FakeWs.all[0].readyState).toBe(3);
    vi.advanceTimersByTime(10_000);
    expect(FakeWs.all).toHaveLength(1);
  });
});
