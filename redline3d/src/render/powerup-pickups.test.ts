import { describe, expect, test } from "vitest";
import { createPowerupPickups, POWERUP_COLORS } from "./powerup-pickups";
import type { PowerUpKind } from "../core/powerups";

const flat = () => 0;
/** drive `frames` frames of 0.05 s at `speed`; returns every kind caught, in order */
function drive(t: ReturnType<typeof createPowerupPickups>, carX: number, frames: number, speed = 120): PowerUpKind[] {
  const got: PowerUpKind[] = [];
  for (let i = 0; i < frames; i++) {
    const k = t.update(0.05, speed, carX, flat, true, { previousX: carX, yaw: 0, z: -12 });
    if (k) got.push(k);
  }
  return got;
}

describe("road power-up tiles", () => {
  test("a tile in the car's lane is caught once", () => {
    const t = createPowerupPickups(() => 0.5); // middle lane, x = 0
    expect(t.spawn("magnet")).toBe(true);
    expect(drive(t, 0, 200)).toEqual(["magnet"]);
    expect(t.active).toBe(0);
  });

  test("a tile two lanes over passes by and leaves the road", () => {
    const t = createPowerupPickups(() => 0); // far-left lane, x = -8
    t.spawn("flip");
    expect(drive(t, 0, 200)).toEqual([]);
    expect(t.active).toBe(0);
  });

  test("at most 2 tiles on the road", () => {
    const t = createPowerupPickups(() => 0.5);
    expect(t.spawn("magnet")).toBe(true);
    expect(t.spawn("freeze")).toBe(true);
    expect(t.spawn("coinRush")).toBe(false);
    expect(t.active).toBe(2);
  });

  test("a frame that isn't live clears the road", () => {
    const t = createPowerupPickups(() => 0.5);
    t.spawn("maxSpeed");
    expect(t.update(0.05, 120, 0, flat, false)).toBeNull();
    expect(t.active).toBe(0);
    expect(t.group.children.every((c) => !c.visible)).toBe(true);
  });

  test("a fast car sweeping into the lane still catches it (swept test, no tunnelling)", () => {
    const t = createPowerupPickups(() => 0.5);
    t.spawn("coinRush");
    let got: PowerUpKind | null = null;
    for (let i = 0; i < 400 && !got; i++) got = t.update(1 / 60, 277, 0, flat, true, { previousX: 0, yaw: 0, z: -12 });
    expect(got).toBe("coinRush");
  });

  test("every kind has its own colour", () => {
    expect(new Set(Object.values(POWERUP_COLORS)).size).toBe(5);
  });

  test("showForCompile shows every tile and puts them back as they were", () => {
    const t = createPowerupPickups(() => 0.5);
    t.spawn("freeze");
    const restore = t.showForCompile();
    expect(t.group.children.every((c) => c.visible)).toBe(true);
    restore();
    expect(t.active).toBe(1);
  });
});
