import { PAPER } from "../render/paper-material";

export interface MiniState {
  hist: number[];
  inRun: boolean;
  equity: number;
  entryPx: number;
  liqPx: number; // 0 when n/a
  dir: 1 | -1;
}

export interface Minimap {
  draw(s: MiniState): void;
}

const MINI_N = 300;
// canvas can't read CSS vars: paper ink rgb triplets (for rgba()) + an Inter label face
const POS = "45,95,58", NEG = "139,32,32", INK2 = "79,71,61";
const LABEL_FONT = "800 8px Inter, system-ui, sans-serif";

/**
 * Port of the prototype minimap: SOL price line, scaled to history, with entry/liq overlays during a run.
 * `pixelRatioCap` bounds the backing-store DPR (default 2 = the original web behavior); the perf
 * tier passes its own cap so the low tier renders the chart at a cheaper resolution.
 */
export function createMinimap(canvas: HTMLCanvasElement, pixelRatioCap = 2): Minimap {
  const c = canvas.getContext("2d")!;
  const DPR = Math.min(pixelRatioCap, window.devicePixelRatio || 1);
  // Change-detection cache: frame() calls draw() every rAF, but the price line only moves when a
  // new sample lands. `lastSig` is a cheap fingerprint of the actually-drawn inputs + the CSS box;
  // an unchanged signature skips the whole repaint (clearRect + min/max scan + polyline + text).
  let lastSig = "";

  return {
    draw(s) {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      // (a) hidden gate: an unlaid-out canvas (0 CSS box — a display:none ancestor, or detached)
      // bails before touching the 2D context at all. The lobby menus / garage hide the HUD.
      if (!w || !h) return;

      // (b) skip the repaint when nothing that gets drawn has changed since the last paint. The
      // CSS size (w,h) is in the signature so a resize invalidates; the backing-store DPR derives
      // from w so it's covered too. hist is append/shift only, so (length, last value) tracks it.
      const hist = s.hist, n = hist.length;
      const sig = w + "x" + h + "|" + n + "|" + (n ? hist[n - 1] : 0) + "|" +
        (s.inRun ? 1 : 0) + "|" + s.equity + "|" + s.entryPx + "|" + s.liqPx + "|" + s.dir;
      if (sig === lastSig) return;
      lastSig = sig;

      if (canvas.width !== ((w * DPR) | 0) || canvas.height !== ((h * DPR) | 0)) {
        canvas.width = w * DPR; canvas.height = h * DPR; c.setTransform(DPR, 0, 0, DPR, 0, 0);
      }
      c.clearRect(0, 0, w, h);
      if (n < 2) return;

      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) { const v = hist[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const pad = (hi - lo) * 0.18 || hi * 0.0008 || 1;
      lo -= pad; hi += pad;
      const rng = hi - lo || 1;
      const off = MINI_N - n;
      const X = (k: number) => (k / (MINI_N - 1)) * (w - 30);
      const Y = (v: number) => h - ((v - lo) / rng) * h;
      const col = s.inRun ? (s.equity >= 1 ? POS : NEG) : INK2;

      if (s.inRun) {
        if (s.liqPx > 0) {
          const ly = Y(s.liqPx);
          if (ly >= 0 && ly <= h) {
            c.fillStyle = "rgba(" + NEG + ",.10)";
            if (s.dir > 0) c.fillRect(0, ly, w, h - ly); else c.fillRect(0, 0, w, ly);
            c.strokeStyle = "rgba(" + NEG + ",.6)"; c.setLineDash([2, 3]); c.lineWidth = 1;
            c.beginPath(); c.moveTo(0, ly); c.lineTo(w, ly); c.stroke(); c.setLineDash([]);
            c.fillStyle = PAPER.neg; c.font = LABEL_FONT;
            c.fillText("LIQ " + s.liqPx.toFixed(2), w - 78, ly + (s.dir > 0 ? 11 : -4));
          }
        }
        const ey = Y(s.entryPx);
        if (ey >= 0 && ey <= h) {
          c.strokeStyle = "rgba(42,37,32,.45)"; c.setLineDash([4, 4]); c.lineWidth = 1;
          c.beginPath(); c.moveTo(0, ey); c.lineTo(w, ey); c.stroke(); c.setLineDash([]);
          c.fillStyle = PAPER.ink2; c.font = LABEL_FONT;
          c.fillText("ENTRY", 6, ey < 14 ? ey + 11 : ey - 4);
        }
      }

      c.beginPath();
      for (let i = 0; i < n; i++) { const x = X(off + i), y = Y(hist[i]); i ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.strokeStyle = "rgb(" + col + ")"; c.lineWidth = 2.4; c.lineJoin = "round";
      c.stroke(); // inked line, no glow (paper)
      c.lineTo(X(off + n - 1), h); c.lineTo(X(off), h); c.closePath();
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "rgba(" + col + ",.14)"); g.addColorStop(1, "rgba(" + col + ",0)");
      c.fillStyle = g; c.fill();

      // 2D DeLorean riding the latest price point, tilted to the local slope (port of the OG HTML)
      const lx = X(off + n - 1), ly = Y(hist[n - 1]);
      let ang = 0;
      if (n >= 2) ang = Math.atan2(ly - Y(hist[n - 2]), lx - X(off + n - 2));
      ang = Math.max(-0.5, Math.min(0.5, ang));
      c.save();
      c.translate(lx, ly);
      c.rotate(ang);
      // body — low wedge silhouette, printed in the P&L ink colour (no glow)
      c.fillStyle = "rgb(" + col + ")";
      c.beginPath();
      c.moveTo(-12, -3); c.lineTo(-11, -8); c.lineTo(-3, -9.2); c.lineTo(5, -8.2); c.lineTo(10, -4.6); c.lineTo(13, -3.6); c.lineTo(13, -3);
      c.closePath(); c.fill();
      // cabin glass — a cream window cut out of the ink body
      c.fillStyle = PAPER.raised;
      c.beginPath(); c.moveTo(-2.5, -7.6); c.lineTo(-2, -8.8); c.lineTo(3.8, -8.1); c.lineTo(4.6, -7.3); c.closePath(); c.fill();
      // wheels (ink tyre + P&L-colour hub)
      c.fillStyle = PAPER.ink;
      c.beginPath(); c.arc(-6.5, -2.6, 3, 0, 7); c.fill();
      c.beginPath(); c.arc(7, -2.6, 3, 0, 7); c.fill();
      c.fillStyle = "rgb(" + col + ")";
      c.beginPath(); c.arc(-6.5, -2.6, 1.3, 0, 7); c.fill();
      c.beginPath(); c.arc(7, -2.6, 1.3, 0, 7); c.fill();
      c.restore();
      // no price label on the canvas: the HUD's #pxchip prints it over the strip's top-right
    },
  };
}
