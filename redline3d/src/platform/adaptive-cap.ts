// Adaptive frame cap for the low tier: start at 60fps and fall back to 30 for the rest of the
// session once the phone shows it can't hold 60, so a weak or thermally throttled GPU presents
// a steady 30 instead of an uneven 35–45. The Seeker (Mali-G615) held 60 while steering once
// the HUD's paper noise was baked into PNGs (ui/paper-textures.ts); the 30 cap had been there
// for phones that couldn't.
//
// Decisions come from the MEDIAN gap between presented frames over each ~1s window, so one-off
// hitches (GC, a shader link) never count, only a whole second of slow frames does. Two slow
// seconds in a row drop the cap; it never climbs back, so it can't sawtooth.

export interface AdaptiveCap {
  /** feed one presented frame's rAF timestamp; returns the new cap when it changes, else null */
  tick(nowMs: number): number | null;
  /** drop the window in progress (mode switch) so a transition stall can't count */
  reset(): void;
  readonly fps: number;
}

const WINDOW_MS = 1000;
/** a window is slow when its median gap is this many budgets long: at 60, over ~23ms (under ~43fps).
 *  A 90Hz screen presents a 60 cap every 2nd refresh (22.2ms), which must not count as slow. */
const SLOW_BUDGETS = 1.4;
const SLOW_WINDOWS_TO_DROP = 2;
/** a gap this long is a hidden tab or a blocked thread, not a frame — restart the window */
const IGNORE_GAP_MS = 250;

export function createAdaptiveCap(opts: { fps: number; fallback: number }): AdaptiveCap {
  let fps = opts.fps;
  let last = 0, start = 0;
  let gaps: number[] = [];
  let slow = 0;

  const clearWindow = () => { last = 0; start = 0; gaps = []; };
  const reset = () => { clearWindow(); slow = 0; };

  const median = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y);
    return s[s.length >> 1];
  };

  return {
    get fps() { return fps; },
    reset,
    tick(now) {
      if (fps === opts.fallback) return null;
      if (!last) { last = now; start = now; return null; }
      const gap = now - last;
      last = now;
      if (gap > IGNORE_GAP_MS) { clearWindow(); last = now; start = now; return null; }
      gaps.push(gap);
      if (now - start < WINDOW_MS) return null;

      const m = median(gaps);
      gaps = []; start = now;
      slow = m > (SLOW_BUDGETS * 1000) / fps ? slow + 1 : 0;
      if (slow < SLOW_WINDOWS_TO_DROP) return null;
      fps = opts.fallback;
      reset();
      return fps;
    },
  };
}
