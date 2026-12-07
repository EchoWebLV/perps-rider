import { PAPER } from "../render/paper-material";

// LIQUIDATED stamp: drawn once per liquidation onto a canvas (crisp, ink-specked), slammed onto the
// screen by fx.ts, then sent off one of six ways: it melts (it "liquidates"), crumbles to dust,
// burns up in cut-paper flames, goes through a shredder, rips in half, or is crumpled and tossed.
// The exit animates the same bitmap the slam showed, so the hand-over has no pop.

/** rubber-stamp red: a touch brighter than PAPER.neg so it reads at a glance over the scene */
export const STAMP = "#B3241E";

export const LIQ_EXITS = ["melt", "dust", "burn", "shred", "rip", "crumple"] as const;
export type LiqExit = (typeof LIQ_EXITS)[number];

/** a random exit, never the same one twice in a row */
export function pickLiqExit(last: LiqExit | null, rand: () => number = Math.random): LiqExit {
  const pool = LIQ_EXITS.filter((e) => e !== last);
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/** the stamp bitmap: `w`×`h` CSS px, backed at `s` device px per CSS px */
export interface StampArt { canvas: HTMLCanvasElement; w: number; h: number; s: number }

function rrect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** draw the stamp: double inked frame, spaced caps, rubber-stamp knock-outs (same proportions as the
 *  old CSS stamp: padding .16/.42/.14em, border .085em, outline .035em at .07em) */
export function renderLiqStamp(em: number, family: string, dpr: number): StampArt {
  const text = "LIQUIDATED";
  const spacing = 0.07 * em, border = 0.085 * em, outline = 0.035 * em, offset = 0.07 * em, radius = 0.08 * em;
  const font = `800 ${em}px ${family}`;
  const m = document.createElement("canvas").getContext("2d")!;
  m.font = font;
  const widths = [...text].map((ch) => m.measureText(ch).width);
  const textW = widths.reduce((a, b) => a + b, 0) + spacing * text.length;
  const boxW = textW + 0.84 * em + 2 * border, boxH = 1.3 * em + 2 * border;
  const ring = offset + outline;
  const w = Math.ceil(boxW + 2 * ring + 4), h = Math.ceil(boxH + 2 * ring + 4);

  const cv = document.createElement("canvas");
  cv.width = Math.ceil(w * dpr);
  cv.height = Math.ceil(h * dpr);
  const g = cv.getContext("2d")!;
  g.scale(dpr, dpr);
  const x0 = (w - boxW) / 2, y0 = (h - boxH) / 2;
  g.strokeStyle = g.fillStyle = STAMP;
  g.lineWidth = border;
  rrect(g, x0 + border / 2, y0 + border / 2, boxW - border, boxH - border, radius);
  g.stroke();
  g.lineWidth = outline;
  rrect(g, x0 - offset - outline / 2, y0 - offset - outline / 2, boxW + 2 * offset + outline, boxH + 2 * offset + outline, radius + offset);
  g.stroke();
  g.font = font;
  const mm = g.measureText(text);
  const mid = y0 + border + 0.16 * em + em / 2; // centre of the 1em line box
  const base = mid + (mm.actualBoundingBoxAscent - mm.actualBoundingBoxDescent) / 2;
  let x = x0 + border + 0.42 * em;
  [...text].forEach((ch, i) => { g.fillText(ch, x, base); x += widths[i] + spacing; });

  // knock-outs: specks of missing ink plus a few thin patches, like a real rubber stamp
  g.globalCompositeOperation = "destination-out";
  const specks = Math.round((w * h) / 70);
  for (let i = 0; i < specks; i++) {
    const r = 0.5 + Math.random() ** 3 * 2.4;
    g.globalAlpha = 0.55 + Math.random() * 0.45;
    g.beginPath();
    g.ellipse(Math.random() * w, Math.random() * h, r * (0.7 + Math.random() * 0.8), r, Math.random() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 7; i++) {
    g.globalAlpha = 0.18 + Math.random() * 0.2;
    g.beginPath();
    g.ellipse(Math.random() * w, Math.random() * h, 8 + Math.random() * 22, 3 + Math.random() * 8, Math.random() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
  return { canvas: cv, w, h, s: dpr };
}

/** where the stamp sits on screen: centre (CSS px), rotation (rad) and ink opacity */
export interface StampPose { x: number; y: number; rot: number; alpha: number }
export interface ExitRun { cancel(): void }

/** draws frame `t` (seconds since the exit began); false once nothing is left on screen */
type Step = (g: CanvasRenderingContext2D, t: number, dt: number) => boolean;
type ExitFactory = (art: StampArt, at: StampPose, W: number, H: number) => Step;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);

/** copy a region of the stamp (CSS px of the stamp) to the context */
function slice(g: CanvasRenderingContext2D, art: StampArt, sx: number, sy: number, sw: number, sh: number,
  dx: number, dy: number, dw: number, dh: number): void {
  const s = art.s;
  g.drawImage(art.canvas, sx * s, sy * s, sw * s, sh * s, dx, dy, dw, dh);
}

/** an editable copy of the stamp (dust and burn eat into it) */
function workCopy(art: StampArt): { cv: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const cv = document.createElement("canvas");
  cv.width = art.canvas.width;
  cv.height = art.canvas.height;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(art.canvas, 0, 0);
  return { cv, g };
}

// 1. MELT — the ink runs: each 2px column slides down and stretches on its own delay (a smooth wave,
//    so it sags in lobes), while drops fall from the bottom edge.
const melt: ExitFactory = (art, at) => {
  const { w, h } = art;
  const CW = 2, n = Math.ceil(w / CW);
  const p1 = Math.random() * 6.3, p2 = Math.random() * 6.3;
  const cols = Array.from({ length: n }, (_, i) => {
    const u = i / n;
    const wave = 0.5 + 0.3 * Math.sin(u * 9 + p1) + 0.2 * Math.sin(u * 23 + p2);
    return { d: wave * 0.45 + Math.random() * 0.04, a: 500 + wave * 700 };
  });
  const drops = Array.from({ length: 12 }, () => ({
    x: (Math.random() - 0.5) * w * 0.9, d: 0.12 + Math.random() * 0.5, r: 2 + Math.random() * 3, a: 900 + Math.random() * 600,
  }));
  return (g, t) => {
    let alive = false;
    g.save();
    g.translate(at.x, at.y);
    g.rotate(at.rot);
    for (let i = 0; i < n; i++) {
      const c = cols[i], tt = Math.max(0, t - c.d);
      const fade = 1 - clamp01(tt / 1.1);
      if (fade <= 0) continue;
      alive = true;
      g.globalAlpha = at.alpha * fade;
      const sx = i * CW;
      slice(g, art, sx, 0, Math.min(CW, w - sx), h, sx - w / 2, -h / 2 + 0.5 * c.a * tt * tt, CW + 0.5, h * (1 + tt * 1.8));
    }
    g.fillStyle = STAMP;
    for (const d of drops) {
      const tt = t - d.d;
      if (tt < 0) continue;
      const fade = 1 - clamp01(tt / 1.2);
      if (fade <= 0) continue;
      alive = true;
      const y = h * 0.35 + 0.5 * d.a * tt * tt, r = d.r;
      g.globalAlpha = at.alpha * fade;
      g.beginPath(); // a drop: pointed top, round bottom
      g.moveTo(d.x, y - r * 2.6);
      g.quadraticCurveTo(d.x + r * 1.2, y - r * 0.2, d.x, y + r);
      g.quadraticCurveTo(d.x - r * 1.2, y - r * 0.2, d.x, y - r * 2.6);
      g.fill();
    }
    g.restore();
    return alive || t < 0.1;
  };
};

// 2. DUST — the stamp crumbles into grains from left to right; each grain drifts off on the wind,
//    shrinking and fading. The still-whole part stays the crisp bitmap (grains are cut out of it).
const dust: ExitFactory = (art, at) => {
  const { w, h, s } = art;
  const work = workCopy(art);
  const data = work.g.getImageData(0, 0, work.cv.width, work.cv.height).data;
  const STEP = Math.max(2, w / 260);
  const SWEEP = 0.95, JITTER = 0.3;
  const grains: { x: number; y: number; a: number; d: number; vx: number; vy: number; ph: number; life: number }[] = [];
  for (let y = 0; y < h; y += STEP) {
    for (let x = 0; x < w; x += STEP) {
      const px = Math.min(work.cv.width - 1, Math.floor((x + STEP / 2) * s));
      const py = Math.min(work.cv.height - 1, Math.floor((y + STEP / 2) * s));
      const a = data[(py * work.cv.width + px) * 4 + 3];
      if (a < 24) continue;
      grains.push({
        x, y, a: a / 255, d: (x / w) * SWEEP + Math.random() * JITTER,
        vx: 30 + Math.random() * 90, vy: -(20 + Math.random() * 70), ph: Math.random() * 6.3, life: 0.8 + Math.random() * 0.6,
      });
    }
  }
  grains.sort((p, q) => p.d - q.d);
  let next = 0, cleared = 0;
  return (g, t) => {
    while (next < grains.length && grains[next].d <= t) {
      const p = grains[next++];
      work.g.clearRect(Math.floor(p.x * s), Math.floor(p.y * s), Math.ceil(STEP * s) + 1, Math.ceil(STEP * s) + 1);
    }
    // behind the sweep nothing is left (catches faint edge ink no grain sampled)
    const sweep = clamp01((t - JITTER) / SWEEP) * w;
    if (sweep > cleared) { work.g.clearRect(Math.floor(cleared * s), 0, Math.ceil((sweep - cleared) * s) + 1, work.cv.height); cleared = sweep; }
    g.save();
    g.translate(at.x, at.y);
    g.rotate(at.rot);
    g.globalAlpha = at.alpha;
    g.drawImage(work.cv, -w / 2, -h / 2, w, h);
    g.fillStyle = STAMP;
    let alive = next < grains.length;
    for (let k = 0; k < next; k++) {
      const p = grains[k], tt = t - p.d, u = tt / p.life;
      if (u >= 1) continue;
      alive = true;
      const sz = STEP * (1 - u * 0.6);
      g.globalAlpha = at.alpha * p.a * (1 - u);
      g.fillRect(p.x - w / 2 + p.vx * tt + 10 * Math.sin(tt * 4 + p.ph) * u, p.y - h / 2 + p.vy * tt - 40 * tt * tt, sz, sz);
    }
    g.restore();
    return alive;
  };
};

/** a cut-paper flame (orange card, yellow heart, ink edge) standing on (x, y) */
function paperFlame(g: CanvasRenderingContext2D, x: number, y: number, sz: number, flick: number): void {
  const tip = sz * (1.7 + 0.25 * flick);
  const shape = (k: number) => {
    const s = sz * k, t = tip * k;
    g.beginPath();
    g.moveTo(x, y - t);
    g.bezierCurveTo(x + s * 0.95, y - t * 0.45, x + s * 0.8, y, x, y);
    g.bezierCurveTo(x - s * 0.8, y, x - s * 0.95, y - t * 0.45, x, y - t);
  };
  shape(1);
  g.fillStyle = "#E8742A";
  g.fill();
  g.lineWidth = 1.1;
  g.strokeStyle = PAPER.ink;
  g.stroke();
  shape(0.5);
  g.fillStyle = "#F6C945";
  g.fill();
}

// 3. BURN — a spark lands on the bottom edge and a ragged burn front eats across the stamp: ink ahead
//    of the front glows orange→yellow, behind it chars dark and crumbles away; cut-paper flames and
//    embers ride the front.
const burn: ExitFactory = (art, at) => {
  const { w, h, s } = art;
  const work = workCopy(art);
  const PW = work.cv.width, PH = work.cv.height;
  const img = work.g.getImageData(0, 0, PW, PH);
  const out = img.data, src = new Uint8ClampedArray(out);
  const EDGE = 0.08, CHAR = 0.14, SPAN = 1.15, NOISE = 0.3;
  const ox = (0.2 + Math.random() * 0.6) * PW, oy = PH;
  const GX = 24, GY = 6;
  const grid = Float32Array.from({ length: (GX + 1) * (GY + 1) }, () => Math.random());
  const noise = (px: number, py: number) => {
    const fx = (px / PW) * GX, fy = (py / PH) * GY;
    const ix = Math.min(GX - 1, fx | 0), iy = Math.min(GY - 1, fy | 0), ux = fx - ix, uy = fy - iy;
    const v = (a: number, b: number) => grid[b * (GX + 1) + a];
    return (v(ix, iy) * (1 - ux) + v(ix + 1, iy) * ux) * (1 - uy) + (v(ix, iy + 1) * (1 - ux) + v(ix + 1, iy + 1) * ux) * uy;
  };
  const maxD = Math.hypot(Math.max(ox, PW - ox), PH);
  const bt = new Float32Array(PW * PH);
  const inkList: number[] = [];
  for (let p = 0; p < PW * PH; p++) {
    if (src[p * 4 + 3] === 0) continue;
    const x = p % PW, y = (p / PW) | 0;
    bt[p] = (Math.hypot(x - ox, y - oy) / maxD) * SPAN + noise(x, y) * NOISE;
    inkList.push(p);
  }
  const ink = Int32Array.from(inkList);
  const byTime = Int32Array.from(inkList).sort((a, b) => bt[a] - bt[b]);
  const END = SPAN + NOISE + CHAR;
  const cos = Math.cos(at.rot), sin = Math.sin(at.rot);
  const toScreen = (p: number): [number, number] => {
    const lx = (p % PW) / s - w / 2, ly = ((p / PW) | 0) / s - h / 2;
    return [at.x + lx * cos - ly * sin, at.y + lx * sin + ly * cos];
  };
  type Bit = { x: number; y: number; vx: number; vy: number; sz: number; age: number; life: number; ph: number };
  const flames: Bit[] = [], embers: Bit[] = [];
  let lo = 0, spawnAcc = 0;
  return (g, t, dt) => {
    for (let k = 0; k < ink.length; k++) {
      const p = ink[k], b = bt[p];
      if (t < b - EDGE) continue;
      const i = p * 4;
      if (t > b + CHAR) { out[i + 3] = 0; continue; }
      if (t >= b) { // charred, crumbling away
        const u = (t - b) / CHAR;
        out[i] = 42; out[i + 1] = 26; out[i + 2] = 18; out[i + 3] = src[i + 3] * (1 - u * u);
      } else { // the glowing edge
        const u = (t - (b - EDGE)) / EDGE;
        out[i] = 240 + 15 * u; out[i + 1] = 120 + 90 * u; out[i + 2] = 30 + 40 * u; out[i + 3] = src[i + 3];
      }
    }
    work.g.putImageData(img, 0, 0);
    g.save();
    g.translate(at.x, at.y);
    g.rotate(at.rot);
    g.globalAlpha = at.alpha;
    g.drawImage(work.cv, -w / 2, -h / 2, w, h);
    g.restore();

    // flames + embers spawn on ink that is burning right now
    while (lo < byTime.length && bt[byTime[lo]] < t - 0.03) lo++;
    let hi = lo;
    while (hi < byTime.length && bt[byTime[hi]] < t + 0.03) hi++;
    if (hi > lo && t < END) {
      spawnAcc += dt * 80;
      while (spawnAcc >= 1) {
        spawnAcc--;
        const [x, y] = toScreen(byTime[lo + Math.floor(Math.random() * (hi - lo))]);
        if (flames.length < 110) flames.push({ x, y, vx: (Math.random() - 0.5) * 16, vy: -(30 + Math.random() * 45), sz: (0.16 + Math.random() * 0.2) * h, age: 0, life: 0.45 + Math.random() * 0.35, ph: Math.random() * 6.3 });
        if (Math.random() < 0.5 && embers.length < 120) embers.push({ x, y, vx: (Math.random() - 0.5) * 70, vy: -(60 + Math.random() * 90), sz: 1.5 + Math.random() * 2, age: 0, life: 0.6 + Math.random() * 0.5, ph: 0 });
      }
    }
    g.save();
    for (const list of [embers, flames]) {
      for (let k = list.length - 1; k >= 0; k--) {
        const b = list[k];
        b.age += dt;
        if (b.age >= b.life) { list.splice(k, 1); continue; }
        b.x += b.vx * dt; b.y += b.vy * dt;
        const u = b.age / b.life;
        if (list === flames) {
          g.globalAlpha = 1;
          paperFlame(g, b.x, b.y, b.sz * Math.sin(Math.PI * Math.min(1, u * 1.2 + 0.1)), Math.sin(b.age * 22 + b.ph));
        } else {
          g.globalAlpha = 1 - u;
          g.fillStyle = u < 0.5 ? "#F6C945" : "#E8742A";
          g.fillRect(b.x, b.y, b.sz, b.sz);
        }
      }
    }
    g.restore();
    return t < END || flames.length > 0 || embers.length > 0;
  };
};

// 4. SHRED — fed through a shredder: the stamp is cut into strips that part with a clear gap, then
//    drop one by one, each turning a little as it falls.
const shred: ExitFactory = (art, at) => {
  const { w, h } = art;
  const SW = Math.max(8, w / 24), n = Math.ceil(w / SW), GAP = Math.max(2, SW * 0.16);
  const cos = Math.cos(at.rot), sin = Math.sin(at.rot);
  const strips = Array.from({ length: n }, (_, i) => ({
    i, sw: Math.min(SW, w - i * SW), lx: -w / 2 + i * SW + SW / 2, jut: (Math.random() - 0.5) * SW * 0.5,
    d: 0.2 + Math.random() * 0.3, vx: (Math.random() - 0.5) * 50, vy: -Math.random() * 40, vr: (Math.random() - 0.5) * 2,
  }));
  return (g, t) => {
    let alive = false;
    const part = easeInOut(clamp01(t / 0.16));
    for (const st of strips) {
      const tt = Math.max(0, t - st.d);
      const fade = 1 - clamp01((tt - 0.45) / 0.55);
      if (fade <= 0) continue;
      alive = true;
      // the cut: strips part from the middle out with a clear gap and jut up/down a little
      const lx = st.lx + part * (st.i - (n - 1) / 2) * GAP, ly = part * st.jut;
      const x = at.x + lx * cos - ly * sin + st.vx * tt, y = at.y + lx * sin + ly * cos + st.vy * tt + 750 * tt * tt;
      g.save();
      g.translate(x, y);
      g.rotate(at.rot + st.vr * tt);
      g.globalAlpha = at.alpha * fade;
      slice(g, art, st.i * SW, 0, st.sw, h, -SW / 2, -h / 2, st.sw, h);
      g.restore();
    }
    return alive || t < 0.15;
  };
};

// 5. RIP — torn down the middle along a jagged line: the halves hinge apart from the top, then fall
//    away to either side, a cream paper edge showing along each tear.
const rip: ExitFactory = (art, at) => {
  const { w, h } = art;
  const x0 = (Math.random() - 0.5) * w * 0.12, slope = (Math.random() - 0.5) * 0.3;
  const tear: [number, number][] = [];
  for (let y = -h / 2 - 8; y <= h / 2 + 8; y += 5) tear.push([x0 + y * slope + (Math.random() - 0.5) * 10, y]);
  const piv = tear[tear.length - 1];
  const halves = [-1, 1].map((side) => ({
    side, vx: side * (90 + Math.random() * 60), vy: -(140 + Math.random() * 80), vr: side * (1.3 + Math.random() * 0.8),
  }));
  const OPEN = 0.28;
  return (g, t) => {
    let alive = false;
    const open = 1 - (1 - clamp01(t / OPEN)) ** 2;
    const tt = Math.max(0, t - OPEN);
    for (const hf of halves) {
      const fade = 1 - clamp01((tt - 0.55) / 0.5);
      if (fade <= 0) continue;
      alive = true;
      g.save();
      g.translate(at.x + hf.vx * tt, at.y + hf.vy * tt + 800 * tt * tt);
      g.rotate(at.rot);
      g.translate(piv[0], piv[1]);
      g.rotate(hf.side * 0.08 * open + hf.vr * tt);
      g.translate(-piv[0], -piv[1]);
      const edge = hf.side * (w / 2 + 12);
      g.beginPath();
      g.moveTo(edge, -h / 2 - 12);
      for (const [x, y] of tear) g.lineTo(x, y);
      g.lineTo(edge, h / 2 + 12);
      g.closePath();
      g.clip();
      g.globalAlpha = at.alpha * fade;
      g.drawImage(art.canvas, -w / 2, -h / 2, w, h);
      // the torn paper edge, only where there is ink
      g.globalCompositeOperation = "source-atop";
      g.beginPath();
      tear.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.lineWidth = 3;
      g.strokeStyle = PAPER.raised;
      g.stroke();
      g.restore();
    }
    return alive || t < OPEN;
  };
};

// 6. CRUMPLE — scrunched into a paper ball (its pieces fold in onto a cream ball), then tossed off
//    the side of the screen with a spin.
const crumple: ExitFactory = (art, at, W, H) => {
  const { w, h } = art;
  const C = 10, R = 3, cw = w / C, ch = h / R;
  const ballR = Math.max(18, h * 0.42);
  const cells = Array.from({ length: C * R }, (_, k) => {
    const c = k % C, r = (k / C) | 0;
    return {
      sx: c * cw, sy: r * ch, lx: -w / 2 + c * cw + cw / 2, ly: -h / 2 + r * ch + ch / 2,
      tx: (Math.random() - 0.5) * ballR * 1.1, ty: (Math.random() - 0.5) * ballR * 1.1,
      tr: (Math.random() - 0.5) * 2.6, ts: 0.2 + Math.random() * 0.14,
    };
  });
  const ball = Array.from({ length: 12 }, (_, k) => {
    const a = (k / 12) * Math.PI * 2, r = ballR * (0.84 + Math.random() * 0.24);
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  });
  const creases = Array.from({ length: 5 }, () => {
    const a = Math.random() * 6.3, b = a + 1.2 + Math.random() * 2;
    return [Math.cos(a) * ballR * 0.8, Math.sin(a) * ballR * 0.8, Math.cos(b) * ballR * 0.7, Math.sin(b) * ballR * 0.7] as const;
  });
  const side = Math.random() < 0.5 ? -1 : 1;
  const vx = side * (520 + Math.random() * 200), vy = -(620 + Math.random() * 160), spin = side * (7 + Math.random() * 4);
  const CR = 0.5, HOLD = 0.12;
  return (g, t) => {
    const u = easeInOut(clamp01(t / CR));
    const tt = Math.max(0, t - CR - HOLD);
    const x = at.x + vx * tt, y = at.y + vy * tt + 1000 * tt * tt;
    if (t > 3 || (tt > 0 && (y - ballR > H + 20 || x + ballR < -20 || x - ballR > W + 20))) return false;
    g.save();
    g.translate(x, y);
    g.rotate(at.rot * (1 - u) + spin * tt);
    const k = 1 - 0.3 * clamp01(tt / 0.8);
    g.scale(k, k);
    const ba = clamp01((u - 0.55) / 0.4);
    if (ba > 0) {
      g.globalAlpha = ba;
      g.beginPath();
      ball.forEach(([bx, by], i) => (i ? g.lineTo(bx, by) : g.moveTo(bx, by)));
      g.closePath();
      g.fillStyle = PAPER.raised;
      g.fill();
      g.lineWidth = 1.4;
      g.strokeStyle = PAPER.ink;
      g.stroke();
      g.lineWidth = 1;
      g.strokeStyle = PAPER.border;
      for (const [a1, b1, a2, b2] of creases) { g.beginPath(); g.moveTo(a1, b1); g.lineTo(a2, b2); g.stroke(); }
    }
    g.globalAlpha = at.alpha;
    for (const c of cells) {
      const sc = lerp(1, c.ts, u);
      g.save();
      g.translate(lerp(c.lx, c.tx, u), lerp(c.ly, c.ty, u));
      g.rotate(c.tr * u);
      g.scale(sc, sc);
      slice(g, art, c.sx, c.sy, cw, ch, -cw / 2, -ch / 2, cw + 0.5, ch + 0.5);
      g.restore();
    }
    g.restore();
    return true;
  };
};

const EXITS: Record<LiqExit, ExitFactory> = { melt, dust, burn, shred, rip, crumple };

/** play one exit on its own full-screen overlay (above the HUD, no input); removes itself when done */
export function playLiqExit(kind: LiqExit, art: StampArt, at: StampPose): ExitRun {
  const W = window.innerWidth, H = window.innerHeight, dpr = art.s;
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:30;pointer-events:none";
  cv.width = Math.round(W * dpr);
  cv.height = Math.round(H * dpr);
  document.body.appendChild(cv);
  const g = cv.getContext("2d")!;
  const step = EXITS[kind](art, at, W, H);
  const t0 = performance.now();
  let last = t0, raf = 0;
  const stop = () => { cancelAnimationFrame(raf); cv.remove(); };
  const frame = (now: number) => {
    const t = Math.max(0, (now - t0) / 1000), dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, W, H);
    if (step(g, t, dt)) raf = requestAnimationFrame(frame);
    else stop();
  };
  raf = requestAnimationFrame(frame);
  return { cancel: stop };
}
