import { PAPER } from "../render/paper-material";
import { pickLiqExit, playLiqExit, renderLiqStamp, type ExitRun, type LiqExit } from "./liq-stamp";

// paper colours for the canvas (it can't read CSS vars); gold isn't in PAPER
const GOLD = "#B7862F";

export interface Fx {
  /** win / cash-out — a paper confetti burst */
  confetti(): void;
  /** liquidation — red flash, gray engine smoke, a LIQUIDATED stamp that thuds onto the screen (shake),
   *  holds, then leaves one of six ways (random, never the same twice running; pass one to force it) */
  liquidate(exit?: LiqExit): void;
  /** Nitro Overdrive — a warp-speed ink streak burst + warm wash + kick */
  nitro(): void;
  /** Vaporwave — a floating "×N" multiplier that rises from screen point (x,y) ≈ above the car */
  coinPop(mult: number, x?: number, y?: number): void;
}

type P = {
  x: number; y: number; vx: number; vy: number;
  rot: number; vr: number; r: number; color: string;
  life: number; max: number; grav: number; kind: "rect" | "smoke" | "streak" | "text";
  text?: string;
};

/**
 * Lightweight end-of-round effects on a transparent full-screen overlay canvas
 * (above the HUD, never intercepts input). The RAF loop only runs while
 * particles are alive, so it costs nothing between rounds.
 */
export function createFx(): Fx {
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:9;pointer-events:none";
  document.body.appendChild(cv);
  const g = cv.getContext("2d")!;

  let W = 0, H = 0;
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);

  const parts: P[] = [];
  let flash = 0, flashMax = 18, flashCol: string = PAPER.neg;
  let raf = 0;

  const loop = () => {
    g.clearRect(0, 0, W, H);
    let alive = false;

    if (flash > 0) {
      g.save();
      g.globalAlpha = (flash / flashMax) * 0.4;
      g.fillStyle = flashCol;
      g.fillRect(0, 0, W, H);
      g.restore();
      flash--;
      alive = true;
    }

    for (const p of parts) {
      if (p.life <= 0) continue;
      alive = true;
      p.life--;
      p.vy += p.grav;
      p.vx *= 0.99;
      p.x += p.vx; p.y += p.vy;
      p.rot += p.vr;
      const fade = Math.min(1, p.life / 28);
      g.save();
      g.globalAlpha = fade * (p.kind === "smoke" ? 0.45 : 1);
      g.translate(p.x, p.y);
      if (p.kind === "rect") {
        g.rotate(p.rot);
        g.shadowColor = "rgba(42,37,32,.28)"; // hard paper offset, no glow
        g.shadowOffsetY = 1.5;
        g.fillStyle = p.color;
        g.fillRect(-p.r * 0.5, -p.r * 0.8, p.r, p.r * 1.6);
      } else if (p.kind === "streak") {
        g.rotate(Math.atan2(p.vy, p.vx)); // orient along motion → a trailing speed line
        g.strokeStyle = p.color;
        g.lineWidth = 3;
        g.lineCap = "round";
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(-p.r, 0);
        g.stroke();
      } else if (p.kind === "text") {
        g.font = `800 ${p.r}px Inter,system-ui,sans-serif`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.shadowColor = "rgba(42,37,32,.3)"; // hard paper offset under the cut-out, no glow
        g.shadowOffsetY = 3;
        g.lineWidth = 4;
        g.lineJoin = "round";
        g.strokeStyle = PAPER.raised;       // cream sticker edge round the ink
        g.strokeText(p.text || "", 0, 0);
        g.shadowColor = "transparent";     // the ink face sits flat on its edge
        g.fillStyle = p.color;
        g.fillText(p.text || "", 0, 0);
      } else {
        const rad = p.r * (1 + (1 - p.life / p.max) * 2.4);
        g.fillStyle = p.color;
        g.beginPath();
        g.arc(0, 0, rad, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    if (alive) {
      raf = requestAnimationFrame(loop);
    } else {
      g.clearRect(0, 0, W, H);
      parts.length = 0;
      raf = 0;
    }
  };
  const start = () => { if (!raf) raf = requestAnimationFrame(loop); };

  // LIQUIDATED — a red rubber stamp (drawn to a canvas by liq-stamp.ts) drops onto the screen, thuds
  // (shake), holds, then leaves one of six ways: melts, crumbles to dust, burns, shredded, ripped in
  // half, or crumpled and tossed. The exit plays on the same bitmap, so the hand-over has no pop.
  const STAMP_ROT = (-8 * Math.PI) / 180, STAMP_ALPHA = 0.94, HOLD_MS = 1650;
  let stampCss = false;
  let stamp: HTMLDivElement | null = null;
  let stampTimer = 0;
  let exitRun: ExitRun | null = null;
  let lastExit: LiqExit | null = null;
  const stampLiquidated = (forced?: LiqExit) => {
    if (!stampCss) {
      stampCss = true;
      const st = document.createElement("style");
      st.textContent =
        `.liqstamp{position:fixed;left:50%;top:45%;z-index:30;pointer-events:none;transform:translate(-50%,-50%);opacity:${STAMP_ALPHA}}` +
        `.liqstamp canvas{display:block;animation:liqSlam .62s forwards}` +
        `.liqstamp.fade canvas{animation:liqFade .5s forwards}` +
        `@keyframes liqSlam{` +
        `0%{opacity:0;transform:rotate(-15deg) scale(2.9);animation-timing-function:cubic-bezier(.55,0,1,.45)}` +
        `54%{opacity:1;transform:rotate(-8deg) scale(.93);animation-timing-function:ease-out}` +
        `77%{transform:rotate(-8deg) scale(1.03)}` +
        `100%{opacity:1;transform:rotate(-8deg) scale(1)}}` +
        `@keyframes liqFade{from{opacity:1;transform:rotate(-8deg)}to{opacity:0;transform:rotate(-8deg)}}`;
      document.head.appendChild(st);
    }
    // a new liquidation replaces whatever is still on screen from the last one
    clearTimeout(stampTimer);
    stamp?.remove();
    exitRun?.cancel();
    exitRun = null;

    const em = Math.min(92, Math.max(38, window.innerWidth * 0.09));
    const art = renderLiqStamp(em, getComputedStyle(document.body).fontFamily || "system-ui, sans-serif", Math.min(2, window.devicePixelRatio || 1));
    art.canvas.style.width = art.w + "px";
    art.canvas.style.height = art.h + "px";
    const el = document.createElement("div");
    el.className = "liqstamp";
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", "Liquidated");
    el.appendChild(art.canvas);
    document.body.appendChild(el);
    stamp = el;
    setTimeout(shake, 330); // the thud as it lands

    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    stampTimer = window.setTimeout(() => {
      if (stamp !== el) return;
      if (calm) { // reduced motion: no exit show, the stamp just fades
        el.classList.add("fade");
        stampTimer = window.setTimeout(() => { el.remove(); if (stamp === el) stamp = null; }, 520);
        return;
      }
      const kind = forced ?? pickLiqExit(lastExit);
      lastExit = kind;
      // the exit canvas draws its first frame on the next rAF; drop the DOM stamp in that same frame
      exitRun = playLiqExit(kind, art, { x: window.innerWidth / 2, y: window.innerHeight * 0.45, rot: STAMP_ROT, alpha: STAMP_ALPHA });
      requestAnimationFrame(() => { el.remove(); if (stamp === el) stamp = null; });
    }, HOLD_MS);
  };

  const shake = () => {
    const gl = document.getElementById("gl");
    if (!gl) return;
    gl.classList.remove("fxshake");
    void gl.offsetWidth; // restart the animation
    gl.classList.add("fxshake");
    setTimeout(() => gl.classList.remove("fxshake"), 460);
  };

  const api: Fx = {
    confetti() {
      const cols = [PAPER.pos, PAPER.warm, PAPER.kraft, GOLD, PAPER.neg];
      const cx = W / 2, cy = H * 0.4;
      for (let i = 0; i < 150; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 4 + Math.random() * 12;
        parts.push({
          x: cx + (Math.random() - 0.5) * 70, y: cy + (Math.random() - 0.5) * 40,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 5,
          rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.6,
          r: 6 + Math.random() * 6, color: cols[i % cols.length],
          life: 80 + Math.random() * 70, max: 150, grav: 0.2, kind: "rect",
        });
      }
      start();
    },
    liquidate(exit) {
      flash = 18; flashMax = 18; flashCol = PAPER.neg; // muted red-ink wash
      const cx = W / 2, cy = H * 0.46;
      for (let i = 0; i < 16; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 0.4 + Math.random() * 1.8;
        const v = 58 + Math.floor(Math.random() * 46);
        parts.push({
          x: cx + (Math.random() - 0.5) * 60, y: cy + (Math.random() - 0.5) * 30,
          vx: Math.cos(ang) * sp, vy: -0.6 - Math.random() * 1.2,
          rot: 0, vr: 0, r: 14 + Math.random() * 16,
          color: `rgb(${v + 8},${v + 2},${v - 6})`, // warm graphite smoke
          life: 50 + Math.random() * 40, max: 90, grav: -0.01, kind: "smoke",
        });
      }
      stampLiquidated(exit); // shakes when the stamp lands
      start();
    },
    nitro() {
      flash = 14; flashMax = 14; flashCol = PAPER.warm; // brief warm whoosh
      const cx = W / 2, cy = H / 2;
      for (let i = 0; i < 48; i++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 15 + Math.random() * 24;       // fast outward warp lines
        const d0 = 30 + Math.random() * 110;       // start spread out from centre
        const c = i % 3 === 0 ? PAPER.ink : i % 3 === 1 ? GOLD : PAPER.warm; // inked speed lines
        parts.push({
          x: cx + Math.cos(ang) * d0, y: cy + Math.sin(ang) * d0,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
          rot: 0, vr: 0, r: 34 + Math.random() * 64, color: c,
          life: 15 + Math.random() * 12, max: 27, grav: 0, kind: "streak",
        });
      }
      shake();
      start();
    },
    coinPop(mult, x, y) {
      const col = mult >= 5 ? PAPER.warm : mult >= 3 ? PAPER.pos : GOLD;
      parts.push({
        x: (x ?? W / 2) + (Math.random() - 0.5) * 18, y: y ?? H * 0.45,
        vx: (Math.random() - 0.5) * 0.6, vy: -1.7,
        rot: 0, vr: 0, r: mult >= 5 ? 54 : mult >= 3 ? 44 : 36,
        color: col, life: 46, max: 46, grav: 0.02, kind: "text", text: "×" + mult,
      });
      start();
    },
  };
  // dev only: preview an exit from the console — __liq("burn"), or __liq() for a random one
  if (import.meta.env.DEV) (window as unknown as { __liq?: (k?: LiqExit) => void }).__liq = (k) => api.liquidate(k);
  return api;
}
