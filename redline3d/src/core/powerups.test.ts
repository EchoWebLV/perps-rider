import { describe, expect, test } from "vitest";
import {
  COIN_RUSH_SECS, createPowerups, POWERUP_ODDS, POWERUP_SECS, rollKind, SPAWN_MAX, SPAWN_MIN, SPAWN_STOP,
  type PowerUpKind,
} from "./powerups";
import { FLUX_ACTIVE } from "../ui/flux";
import { MAGNET_ACTIVE } from "../ui/magnet";
import { NITRO_ACTIVE, NITRO_MULT } from "../ui/nitro";

const DT = 1 / 60;

/** run `secs` of live frames; returns the time (s) of every spawn */
function spawnTimes(p: ReturnType<typeof createPowerups>, secs: number, secsLeft = 999): number[] {
  const out: number[] = [];
  for (let t = DT; t <= secs + 1e-9; t += DT) if (p.tick(DT, true, secsLeft)) out.push(t);
  return out;
}

describe("road power-up odds", () => {
  test("the odds add up to 100", () => {
    expect(Object.values(POWERUP_ODDS).reduce((s, w) => s + w, 0)).toBe(100);
  });

  test("rollKind walks the table in order: flip 5, maxSpeed 18, freeze 17, magnet 30, coinRush 30", () => {
    expect(rollKind(0)).toBe("flip");
    expect(rollKind(0.0499)).toBe("flip");
    expect(rollKind(0.05)).toBe("maxSpeed");
    expect(rollKind(0.2299)).toBe("maxSpeed");
    expect(rollKind(0.23)).toBe("freeze");
    expect(rollKind(0.4)).toBe("magnet");
    expect(rollKind(0.7)).toBe("coinRush");
    expect(rollKind(0.9999)).toBe("coinRush");
  });

  test("with flip off, the whole range lands on the other four", () => {
    const seen = new Set<PowerUpKind>();
    for (let i = 0; i < 1000; i++) seen.add(rollKind(i / 1000, false));
    expect(seen.has("flip")).toBe(false);
    expect(seen.size).toBe(4);
  });
});

describe("road power-up spawn clock", () => {
  test("first spawn and every gap fall inside 7 to 10 s", () => {
    for (const r of [0, 0.5, 0.999]) {
      const p = createPowerups(() => r);
      const times = spawnTimes(p, 60);
      expect(times.length).toBeGreaterThan(0);
      expect(times[0]).toBeGreaterThanOrEqual(SPAWN_MIN - DT);
      expect(times[0]).toBeLessThanOrEqual(SPAWN_MAX + DT);
      for (let i = 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        expect(gap).toBeGreaterThanOrEqual(SPAWN_MIN - DT);
        expect(gap).toBeLessThanOrEqual(SPAWN_MAX + DT);
      }
    }
  });

  test("a 60 s round gets 5 to 7 spawns", () => {
    expect(spawnTimes(createPowerups(() => 0), 60 - SPAWN_STOP).length).toBe(7);
    expect(spawnTimes(createPowerups(() => 0.999), 60 - SPAWN_STOP).length).toBe(5);
  });

  test("nothing spawns while not live", () => {
    const p = createPowerups(() => 0.5);
    for (let i = 0; i < 60 * 30; i++) expect(p.tick(DT, false, 999)).toBeNull();
  });

  test("nothing spawns with under 5 s left", () => {
    const p = createPowerups(() => 0.5);
    expect(spawnTimes(p, 30, SPAWN_STOP - 0.01)).toEqual([]);
  });

  test("a round ending resets the clock, so the next round waits the full first gap again", () => {
    const p = createPowerups(() => 0);
    spawnTimes(p, SPAWN_MIN - 1);
    p.tick(DT, false, 999);
    expect(spawnTimes(p, SPAWN_MIN - 0.5)).toEqual([]);
  });
});

describe("road power-up effects", () => {
  test("Max speed is the Nitro multiplier for the Nitro length", () => {
    const p = createPowerups();
    p.hit("maxSpeed");
    expect(p.update(DT).levMult).toBe(NITRO_MULT);
    expect(p.update(NITRO_ACTIVE - 2 * DT).levMult).toBe(NITRO_MULT);
    expect(p.update(2 * DT).levMult).toBe(1);
  });

  test("Freeze runs for the Flux length", () => {
    const p = createPowerups();
    p.hit("freeze");
    expect(p.update(FLUX_ACTIVE - DT).frozen).toBe(true);
    expect(p.update(2 * DT).frozen).toBe(false);
  });

  test("Max speed and Freeze replace each other: the newest wins", () => {
    const p = createPowerups();
    p.hit("maxSpeed");
    p.hit("freeze");
    let s = p.update(DT);
    expect(s.frozen).toBe(true);
    expect(s.levMult).toBe(1);
    p.hit("maxSpeed");
    s = p.update(DT);
    expect(s.frozen).toBe(false);
    expect(s.levMult).toBe(NITRO_MULT);
  });

  test("Magnet and Coin Rush stack with everything", () => {
    const p = createPowerups();
    p.hit("magnet"); p.hit("coinRush"); p.hit("maxSpeed");
    const s = p.update(DT);
    expect(s.magnet).toBe(true);
    expect(s.rainbow).toBe(true);
    expect(s.levMult).toBe(NITRO_MULT);
    expect(s.chips.map((c) => c.kind)).toEqual(["maxSpeed", "magnet", "coinRush"]);
  });

  test("a repeat Magnet restarts its timer", () => {
    const p = createPowerups();
    p.hit("magnet");
    p.update(MAGNET_ACTIVE - 0.5);
    p.hit("magnet");
    expect(p.update(MAGNET_ACTIVE - 0.1).magnet).toBe(true);
    expect(p.update(0.2).magnet).toBe(false);
  });

  test("Coin Rush lasts 8 s and the chip counts it down", () => {
    const p = createPowerups();
    p.hit("coinRush");
    const s = p.update(1);
    expect(s.chips).toEqual([{ kind: "coinRush", secs: COIN_RUSH_SECS - 1 }]);
    expect(p.update(COIN_RUSH_SECS - 1 + DT).rainbow).toBe(false);
    expect(p.update(DT).chips).toEqual([]);
  });

  test("Flip has no timer", () => {
    const p = createPowerups();
    p.hit("flip");
    const s = p.update(DT);
    expect(s.chips).toEqual([]);
    expect(s.levMult).toBe(1);
  });

  test("every timed kind has a length", () => {
    expect(POWERUP_SECS).toEqual({ maxSpeed: NITRO_ACTIVE, freeze: FLUX_ACTIVE, magnet: MAGNET_ACTIVE, coinRush: COIN_RUSH_SECS });
  });

  test("the round ending clears every effect", () => {
    const p = createPowerups();
    p.hit("maxSpeed"); p.hit("magnet"); p.hit("coinRush");
    p.tick(DT, false, 999);
    const s = p.update(DT);
    expect(s.levMult).toBe(1);
    expect(s.magnet || s.rainbow || s.frozen).toBe(false);
    expect(s.chips).toEqual([]);
  });

  test("no Flip spawns while flip is turned off", () => {
    const p = createPowerups(() => 0); // r = 0 rolls Flip when it's allowed
    p.setFlipAllowed(false);
    const kinds: (PowerUpKind | null)[] = [];
    for (let t = 0; t < 60; t += DT) { const k = p.tick(DT, true, 999); if (k) kinds.push(k); }
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds).not.toContain("flip");
  });
});
