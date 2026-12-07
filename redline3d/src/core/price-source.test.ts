import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFile } from "node:fs/promises";
import { createPriceSource } from "./price-source";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("price source", () => {
  it("exposes the last real price and marks live", () => {
    const ps = createPriceSource({ connect: (cb) => { cb(172.5); return () => {}; } });
    expect(ps.price()).toBe(172.5);
    expect(ps.live()).toBe(true);
  });

  it("never invents a price: no tick means price 0 and not live, however long it waits", () => {
    const ps = createPriceSource({ connect: () => () => {}, staleMs: 2500 });
    expect(ps.price()).toBe(0);
    expect(ps.live()).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(ps.price()).toBe(0);
    expect(ps.live()).toBe(false);
  });

  it("holds the last real price, unchanged, once the feed goes quiet", () => {
    let emit: ((p: number) => void) | null = null;
    const ps = createPriceSource({ connect: (cb) => { emit = cb; return () => {}; }, staleMs: 2500 });
    emit!(172.5);
    vi.advanceTimersByTime(10_000);
    expect(ps.live()).toBe(false);
    expect(ps.price()).toBe(172.5); // frozen at the last real tick: no drift, no random walk
  });

  it("goes stale if real ticks stop", () => {
    let emit: ((p: number) => void) | null = null;
    const ps = createPriceSource({ connect: (cb) => { emit = cb; return () => {}; }, staleMs: 2500 });
    emit!(172);
    expect(ps.live()).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(ps.live()).toBe(false);
  });

  it("restart() re-subscribes and reports NOT live until a fresh real tick (bfcache-frozen guard)", () => {
    // On bfcache restore the feed was stop()'d on pagehide, but the last real tick may still be
    // recent — live() would lie true on a frozen price and let a money round open. restart() must
    // resubscribe AND force not-live until a genuinely fresh tick lands.
    let emit: ((p: number) => void) | null = null;
    let connects = 0;
    const ps = createPriceSource({ connect: (cb) => { connects++; emit = cb; return () => {}; }, staleMs: 2500 });
    emit!(172);
    expect(ps.live()).toBe(true);
    ps.restart();                       // page restored from bfcache — feed suspended then resumed
    expect(connects).toBe(2);           // re-subscribed to the transport
    expect(ps.live()).toBe(false);      // frozen/just-restored → NOT live until a fresh tick
    emit!(173);                         // a real tick arrives on the new subscription
    expect(ps.live()).toBe(true);       // live again
  });

  it("stop() then no ticks → not live and the price never moves", () => {
    let emit: ((p: number) => void) | null = null;
    const ps = createPriceSource({ connect: (cb) => { emit = cb; return () => {}; }, staleMs: 2500 });
    emit!(172);
    expect(ps.live()).toBe(true);
    ps.stop();
    vi.advanceTimersByTime(5000);
    const frozen = ps.price();
    vi.advanceTimersByTime(5000);
    expect(ps.price()).toBe(frozen);    // no drift once stopped
    expect(ps.live()).toBe(false);
  });

  it("atomically switches to a cached real asset price or invalidates the old asset", () => {
    const ps = createPriceSource({ connect: (cb) => { cb(65_000); return () => {}; } });

    ps.switchTo(172.5);
    expect(ps.price()).toBe(172.5);
    expect(ps.live()).toBe(true);

    ps.switchTo(null);
    expect(ps.price()).toBe(0);
    expect(ps.live()).toBe(false);
  });

  it("snaps asset switches and removes price-driven world elevation and shock effects", async () => {
    const main = await readFile(new URL("../main.ts", import.meta.url), "utf8");

    expect(main).toContain("latestAssetPrices.set(key, v)");
    expect(main).toContain("priceSource.switchTo(selectedPrice)");
    expect(main).toContain("lastLivePrice = selectedPrice ?? 0");
    expect(main).toContain("w.update(dt, speed, 0)"); // `w` is the non-null world alias in the race branch (Task 8 deferred-worlds); the load-bearing check is the 3rd arg `0` — no price-driven terrain grade
    expect(main).not.toContain("createMarketPulse");
    expect(main).not.toContain("createMarketShock");
    expect(main).not.toContain("terrainGrade({");
    expect(main).not.toContain("__marketPulse");
  });
});
