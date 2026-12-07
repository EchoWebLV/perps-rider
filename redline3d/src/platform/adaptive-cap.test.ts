import { describe, expect, test } from "vitest";
import { createAdaptiveCap } from "./adaptive-cap";

/** feed `seconds` of frames `gapMs` apart; returns every cap change, in order */
function run(a: ReturnType<typeof createAdaptiveCap>, clock: { t: number }, gapMs: number, seconds: number): number[] {
  const changes: number[] = [];
  const end = clock.t + seconds * 1000;
  while (clock.t < end) {
    clock.t += gapMs;
    const r = a.tick(clock.t);
    if (r !== null) changes.push(r);
  }
  return changes;
}

describe("createAdaptiveCap", () => {
  test("a steady 60 keeps the 60 cap", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    expect(run(a, clock, 16.7, 60)).toEqual([]);
    expect(a.fps).toBe(60);
  });

  test("a 90Hz screen's every-other-refresh cadence (22.2ms) is not slow", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    expect(run(a, clock, 1000 / 45, 60)).toEqual([]);
  });

  test("two slow seconds in a row drop to the fallback, for good", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    expect(run(a, clock, 25, 3)).toEqual([30]);
    expect(run(a, clock, 16.7, 120)).toEqual([]);
    expect(a.fps).toBe(30);
  });

  test("one slow second between smooth ones does not drop", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    for (let i = 0; i < 10; i++) {
      run(a, clock, 16.7, 2);
      run(a, clock, 33.3, 1);
    }
    expect(a.fps).toBe(60);
  });

  test("a few long hitches inside an otherwise smooth second do not count as slow", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    for (let s = 0; s < 10; s++) {
      run(a, clock, 16.7, 0.9);
      clock.t += 120; a.tick(clock.t); // one GC / shader-link stall per second
    }
    expect(a.fps).toBe(60);
  });

  test("a hidden tab's huge rAF gap is ignored", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    run(a, clock, 16.7, 1);
    clock.t += 5000; expect(a.tick(clock.t)).toBeNull();
    expect(run(a, clock, 16.7, 5)).toEqual([]);
  });

  test("reset drops a half-filled slow streak (mode switch)", () => {
    const a = createAdaptiveCap({ fps: 60, fallback: 30 });
    const clock = { t: 0 };
    run(a, clock, 33.3, 1.5);
    a.reset();
    expect(run(a, clock, 16.7, 10)).toEqual([]);
    expect(a.fps).toBe(60);
  });
});
