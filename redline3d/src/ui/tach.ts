import { CONFIG } from "../core/config";
import { PAPER } from "../render/paper-material";

const GOLD = "#B7862F"; // paper gold (not in PAPER)

export interface Tach {
  /** drive the gauge from the throttle (0..1) + current leverage */
  setThrottle(frac: number, lev: number): void;
  /** redraw the rim ticks + red-zone arc for the effective max leverage. Pass the effective RMAX
   *  (upgrade-driven CONFIG.RMAX, or a car's higher base); omit to fall back to CONFIG.RMAX. */
  rebuild(rmax?: number): void;
}

const CX = 160, CY = 170, R = 132;
// read CONFIG live (not destructured) so a Turbo Kit RMAX bump rescales the gauge

function lf(l: number, rmax: number = CONFIG.RMAX): number {
  return Math.log(l / CONFIG.RMIN) / Math.log(rmax / CONFIG.RMIN);
}
function pt(f: number, rad: number): [number, number] {
  const a = Math.PI * (1 - f);
  return [CX + rad * Math.cos(a), CY - rad * Math.sin(a)];
}
function arc(f0: number, f1: number, rad: number, n: number): string {
  let d = "";
  for (let i = 0; i <= n; i++) {
    const f = f0 + (f1 - f0) * (i / n);
    const p = pt(f, rad);
    d += (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1);
  }
  return d;
}
function gcol(f: number, rmax: number = CONFIG.RMAX): string {
  return f >= lf(CONFIG.REDLINE, rmax) ? PAPER.neg : f >= 0.42 ? GOLD : PAPER.pos;
}
/** graduation marks around the rim — hot (red) inside the redline zone */
function ticks(rmax: number = CONFIG.RMAX): string {
  const red = lf(CONFIG.REDLINE, rmax);
  let s = "";
  for (let i = 0; i <= 10; i++) {
    const f = i / 10;
    const major = i % 5 === 0;
    const [x1, y1] = pt(f, R + 3);
    const [x2, y2] = pt(f, R + (major ? 14 : 9));
    const hot = f >= red - 0.001;
    s += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${hot ? PAPER.neg : PAPER.muted}" stroke-width="${major ? 3 : 2}" stroke-linecap="round" opacity="${hot ? 0.95 : 0.7}"/>`;
  }
  return s;
}

/** Curved redline tachometer — a live, inked paper readout of the throttle/leverage. */
export function createTach(mount: HTMLElement): Tach {
  let rmax = CONFIG.RMAX; // effective max leverage the gauge is scaled to (upgrade or car base)
  mount.innerHTML = `
    <svg viewBox="0 0 320 190" style="width:100%;display:block;overflow:visible">
      <defs>
        <linearGradient id="trev" gradientUnits="userSpaceOnUse" x1="${CX - R}" y1="0" x2="${CX + R}" y2="0">
          <stop offset="0" stop-color="${PAPER.pos}"/>
          <stop offset="0.5" stop-color="${GOLD}"/>
          <stop offset="0.78" stop-color="${PAPER.warm}"/>
          <stop offset="1" stop-color="${PAPER.neg}"/>
        </linearGradient>
      </defs>
      <g id="tticks">${ticks(rmax)}</g>
      <path d="${arc(0, 1, R, 56)}" fill="none" stroke="${PAPER.sunken}" stroke-width="16" stroke-linecap="round"/>
      <path d="${arc(0, 1, R, 56)}" fill="none" stroke="url(#trev)" stroke-width="16" stroke-linecap="round" opacity="0.13"/>
      <circle cx="${CX}" cy="${CY}" r="16" fill="${PAPER.raised}" stroke="${PAPER.border}" stroke-width="2"/>
      <g>
        <path id="tredzone" d="${arc(lf(CONFIG.REDLINE, rmax), 1, R, 22)}" fill="none" stroke="${PAPER.neg}" stroke-width="16" stroke-linecap="round" opacity="0.5"/>
        <path id="tfill" fill="none" stroke="url(#trev)" stroke-width="16" stroke-linecap="round"/>
        <line id="tneedle" x1="${CX}" y1="${CY}" x2="${CX}" y2="46" stroke="${PAPER.ink}" stroke-width="4.5" stroke-linecap="round"/>
        <circle id="thub" cx="${CX}" cy="${CY}" r="7" fill="${PAPER.pos}"/>
        <text id="tval" x="${CX}" y="146" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="48" font-weight="800" fill="${PAPER.pos}" style="font-variant-numeric:tabular-nums">50×</text>
      </g>
    </svg>`;
  const fill = mount.querySelector("#tfill") as SVGPathElement;
  const needle = mount.querySelector("#tneedle") as SVGLineElement;
  const hub = mount.querySelector("#thub") as SVGCircleElement;
  const val = mount.querySelector("#tval") as SVGTextElement;
  const tticks = mount.querySelector("#tticks") as SVGGElement;
  const redzone = mount.querySelector("#tredzone") as SVGPathElement;

  // Called every rAF frame, but the gauge only MOVES while the throttle does — at idle the
  // (frac, lev, rmax) triple is constant, so skip the whole redraw (the fill `d` alone is a
  // ~56-segment path string rebuilt per call — real churn in a throttled WebView).
  let lastF = -1, lastLev = -1, lastRmax = -1;
  // the readout and colour change far less often than the needle: a same-value textContent write
  // still replaces the text node and re-lays out the SVG text
  let lastVal = "", lastCol = "";
  return {
    setThrottle(frac, lev) {
      const f = Math.max(0, Math.min(1, frac));
      if (f === lastF && lev === lastLev && rmax === lastRmax) return;
      lastF = f; lastLev = lev; lastRmax = rmax;
      const c = gcol(f, rmax);
      fill.setAttribute("d", arc(0, Math.max(0.001, f), R, Math.max(2, Math.round(f * 56))));
      const tip = pt(f, R - 30);
      needle.setAttribute("x2", tip[0].toFixed(1));
      needle.setAttribute("y2", tip[1].toFixed(1));
      if (c !== lastCol) { lastCol = c; hub.setAttribute("fill", c); val.setAttribute("fill", c); }
      const v = lev + "×";
      if (v !== lastVal) { lastVal = v; val.textContent = v; }
    },
    rebuild(newRmax?: number) {
      rmax = newRmax ?? CONFIG.RMAX;
      tticks.innerHTML = ticks(rmax);
      redzone.setAttribute("d", arc(lf(CONFIG.REDLINE, rmax), 1, R, 22));
    },
  };
}
