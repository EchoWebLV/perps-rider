import { FLUX_ACTIVE, FLUX_LEV } from "../ui/flux";
import { MAGNET_ACTIVE } from "../ui/magnet";
import { NITRO_ACTIVE, NITRO_MULT } from "../ui/nitro";

/**
 * Road power-ups: tiles that spawn on the race road and fire the moment the car drives through
 * one. Three reuse a car ability as a single use (Max speed = Orion's Nitro, Freeze = DeLorean's
 * Flux Brake, Magnet = the Magnet car's burst), Flip reverses the trade like Helmet's Barrel Roll,
 * and Coin Rush is Vaporwave's rainbow coins for a while. The car's own ability is untouched: the
 * road version runs on its own timer here. Pure (no DOM, no three.js); the random source is passed
 * in. Spec: docs/superpowers/specs/2026-11-11-road-power-ups-design.md.
 */
export type PowerUpKind = "flip" | "maxSpeed" | "freeze" | "magnet" | "coinRush";
type TimedKind = Exclude<PowerUpKind, "flip">;

/** odds per spawn, out of 100: Flip is the rare one */
export const POWERUP_ODDS: Record<PowerUpKind, number> = { flip: 5, maxSpeed: 18, freeze: 17, magnet: 30, coinRush: 30 };
const KINDS: readonly PowerUpKind[] = ["flip", "maxSpeed", "freeze", "magnet", "coinRush"];
const TIMED: readonly TimedKind[] = ["maxSpeed", "freeze", "magnet", "coinRush"];

export const SPAWN_MIN = 7;       // s between spawns (and from GO to the first), uniform 7–10
export const SPAWN_MAX = 10;
export const SPAWN_STOP = 5;      // no spawn once fewer than this many seconds remain in the round
export const COIN_RUSH_SECS = 8;

export const POWERUP_SECS: Record<TimedKind, number> = {
  maxSpeed: NITRO_ACTIVE, freeze: FLUX_ACTIVE, magnet: MAGNET_ACTIVE, coinRush: COIN_RUSH_SECS,
};
export const POWERUP_NAMES: Record<PowerUpKind, string> = {
  flip: "Flip", maxSpeed: "Max speed", freeze: "Freeze", magnet: "Magnet", coinRush: "Coin Rush",
};
/** the HUD status line on a hit (Flip writes its own: it names the new side) */
export const POWERUP_STATUS: Record<TimedKind, string> = {
  maxSpeed: `Max speed: ${NITRO_MULT}× leverage for ${NITRO_ACTIVE}s.`,
  freeze: `Freeze: leverage pinned at ${FLUX_LEV}× for ${FLUX_ACTIVE}s.`,
  magnet: `Magnet: coins pull in to you for ${MAGNET_ACTIVE}s.`,
  coinRush: `Coin Rush: coins worth up to ×5 for ${COIN_RUSH_SECS}s.`,
};

/** pick a kind from a uniform r∈[0,1) by POWERUP_ODDS; allowFlip=false spreads r over the other four */
export function rollKind(r: number, allowFlip = true): PowerUpKind {
  const total = allowFlip ? 100 : 100 - POWERUP_ODDS.flip;
  let x = r * total;
  for (const k of KINDS) {
    if (k === "flip" && !allowFlip) continue;
    if ((x -= POWERUP_ODDS[k]) < 0) return k;
  }
  return "coinRush";
}

export interface PowerUpChip { kind: TimedKind; secs: number; }
/** reused across update() calls (hot rAF path): read it right away, never keep it across frames */
export interface PowerUpState {
  /** leverage multiplier (Max speed), 1 when off */
  levMult: number;
  frozen: boolean;
  magnet: boolean;
  rainbow: boolean;
  /** every running timed effect with its seconds left, in a fixed order */
  chips: PowerUpChip[];
}

export function createPowerups(rand: () => number = Math.random) {
  let flipAllowed = true;
  let next = -1; // seconds to the next spawn; -1 = the round's clock hasn't started
  const left: Record<TimedKind, number> = { maxSpeed: 0, freeze: 0, magnet: 0, coinRush: 0 };
  const pool: PowerUpChip[] = TIMED.map((kind) => ({ kind, secs: 0 }));
  const state: PowerUpState = { levMult: 1, frozen: false, magnet: false, rainbow: false, chips: [] };
  const gap = () => SPAWN_MIN + rand() * (SPAWN_MAX - SPAWN_MIN);
  const reset = () => {
    next = -1;
    for (const k of TIMED) left[k] = 0;
  };

  return {
    /** Clown Car: the lane is the bet, so a Flip would be steered straight back. No Flip tiles. */
    setFlipAllowed(on: boolean) { flipAllowed = on; },
    /** advance the spawn clock; returns the kind to put on the road this frame, or null.
     *  A frame that isn't live (round over, settling, parked) clears the clock and every effect. */
    tick(dt: number, live: boolean, secsLeft: number): PowerUpKind | null {
      if (!live) { reset(); return null; }
      if (next < 0) next = gap();
      next -= dt;
      if (next > 0) return null;
      next = gap();
      return secsLeft >= SPAWN_STOP ? rollKind(rand(), flipAllowed) : null;
    },
    /** the car drove through a tile: start (or restart) its timer. Max speed and Freeze replace
     *  each other; Flip has no timer (the caller flips the trade). */
    hit(kind: PowerUpKind) {
      if (kind === "flip") return;
      left[kind] = POWERUP_SECS[kind];
      if (kind === "maxSpeed") left.freeze = 0;
      if (kind === "freeze") left.maxSpeed = 0;
    },
    /** count the timers down; returns what the frame loop applies this frame */
    update(dt: number): PowerUpState {
      state.chips.length = 0;
      for (let i = 0; i < TIMED.length; i++) {
        const k = TIMED[i];
        if (left[k] <= 0) continue;
        left[k] = Math.max(0, left[k] - dt);
        if (left[k] > 0) { pool[i].secs = left[k]; state.chips.push(pool[i]); }
      }
      state.levMult = left.maxSpeed > 0 ? NITRO_MULT : 1;
      state.frozen = left.freeze > 0;
      state.magnet = left.magnet > 0;
      state.rainbow = left.coinRush > 0;
      return state;
    },
    reset,
  };
}
