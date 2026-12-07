// PaperCars: the main road's backdrop cut from paper — a sky that fades into the paper fog at the
// horizon, a stacked-disc sun, three cut-paper ridges whose outline follows the level's scenery kind
// (peaks / mesas / skyline / ice spikes / volcanoes), and slowly drifting extruded clouds.
// Every layer reads as a hand-cut sheet: scissor-wobbled (deckled) outlines, a cut edge that catches
// the light on its upper-left side and darkens on its lower-right, and a soft shadow on whatever sheet
// sits behind it (the next ridge, or the sky sheet itself).
// world.ts builds this INSTEAD of the neon sky / celestial / stars / scenery / aurora while the paper
// render style is live. Static except the clouds; seeded, so a level looks the same every visit.
import * as THREE from "three";
import type { SceneryKind, WorldTheme } from "./world-themes";
import { PAPER, paperSolid } from "./paper-material";

type Junk = Array<{ dispose(): void }>;
export type RidgePt = [number, number];

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

/** ridge half-width — wide enough for every lane and the Helmet barrel-roll */
const RIDGE_W = 820;
/** ridges run well below the ground, so a climbing road never shows their foot */
const RIDGE_BASE = -40;

/** a ridge's top outline from x = -RIDGE_W to past +RIDGE_W, x never decreasing, heights in [~0, hi] */
export function ridgeProfile(kind: SceneryKind, rnd: () => number, lo: number, hi: number): RidgePt[] {
  const pts: RidgePt[] = [];
  const h = () => lo + rnd() * (hi - lo);
  let x = -RIDGE_W;
  switch (kind) {
    case "mesa": // flat-topped buttes with steep cliffs
      while (x < RIDGE_W) {
        const top = h(), low = lo * (0.25 + rnd() * 0.2);
        const plateau = 60 + rnd() * 90, cliff = 8 + rnd() * 10, gap = 30 + rnd() * 60;
        pts.push([x, low], [x + cliff, top], [x + cliff + plateau, top], [x + 2 * cliff + plateau, low]);
        x += 2 * cliff + plateau + gap;
      }
      break;
    case "city": // a stepped skyline, the odd low gap
      while (x < RIDGE_W) {
        const w = 14 + rnd() * 30, top = rnd() < 0.15 ? lo * 0.4 : h();
        pts.push([x, top], [x + w, top]);
        x += w;
      }
      break;
    case "ice": // sharp leaning spikes
      while (x < RIDGE_W) {
        const w = 16 + rnd() * 34;
        pts.push([x, lo * (0.2 + rnd() * 0.3)], [x + w * (0.35 + rnd() * 0.3), h()]);
        x += w;
      }
      break;
    case "volcano": // a few big cones with a notched crater, low rubble between
      while (x < RIDGE_W) {
        if (rnd() < 0.4) {
          const w = 150 + rnd() * 120, top = hi * (0.85 + rnd() * 0.25), crater = w * 0.07;
          pts.push([x, lo * 0.3], [x + w / 2 - crater, top], [x + w / 2, top - 5], [x + w / 2 + crater, top]);
          x += w;
          pts.push([x, lo * 0.3]);
        } else {
          pts.push([x, lo * (0.25 + rnd() * 0.35)]);
          x += 40 + rnd() * 70;
        }
      }
      break;
    default: { // mountains: alternating peaks and saddles
      let up = rnd() < 0.5;
      while (x < RIDGE_W) {
        pts.push([x, up ? h() : lo * (0.35 + rnd() * 0.3)]);
        up = !up;
        x += 40 + rnd() * 70;
      }
      pts.push([x, lo * 0.5]);
    }
  }
  return pts;
}

/** scissor wobble: split every segment into ~`step`-long pieces and nudge the new points across it
 *  by up to ±`amp` (the corners stay put, so cliffs and rooftops keep their shape) */
export function deckle(pts: RidgePt[], rnd: () => number, step: number, amp: number): RidgePt[] {
  const out: RidgePt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    const n = Math.max(1, Math.round(len / step));
    const nx = len ? -dy / len : 0, ny = len ? dx / len : 0;
    for (let k = 1; k < n; k++) {
      const t = k / n, j = (rnd() * 2 - 1) * amp;
      out.push([ax + dx * t + nx * j, ay + dy * t + ny * j]);
    }
    out.push(pts[i]);
  }
  return out;
}

/** each outline point's outward normal (left of the direction of travel = up for a left→right
 *  outline), mitred at corners and capped so sharp spikes don't throw long needles */
function outlineNormals(pts: RidgePt[]): RidgePt[] {
  const seg = (i: number): RidgePt => {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    return [-(by - ay) / l, (bx - ax) / l];
  };
  return pts.map((_, i) => {
    const a = seg(Math.max(0, i - 1)), b = seg(Math.min(pts.length - 2, i));
    let nx = a[0] + b[0], ny = a[1] + b[1];
    const l = Math.hypot(nx, ny);
    if (l < 1e-3) return a;
    nx /= l; ny /= l;
    const miter = Math.min(2, 1 / Math.max(0.5, nx * a[0] + ny * a[1]));
    return [nx * miter, ny * miter];
  });
}

/** a strip along `pts` from the outline (offset 0) to `width` along the normals (negative = inward),
 *  with an RGBA colour per outline point at each side */
function bandGeometry(
  pts: RidgePt[], width: number, colorAt: (i: number, n: RidgePt) => [THREE.Color, number, THREE.Color, number],
): THREE.BufferGeometry {
  const ns = outlineNormals(pts);
  const pos: number[] = [], col: number[] = [], nrm: number[] = [], idx: number[] = [];
  pts.forEach(([x, y], i) => {
    const n = ns[i];
    const [c0, a0, c1, a1] = colorAt(i, n);
    pos.push(x, y, 0, x + n[0] * width, y + n[1] * width, 0);
    col.push(c0.r, c0.g, c0.b, a0, c1.r, c1.g, c1.b, a1);
    nrm.push(0, 0, 1, 0, 0, 1);
    // counter-clockwise from the front: an outward band (left of travel) winds one way, an inward one the other
    if (i > 0) { const b = (i - 1) * 2; idx.push(...(width > 0 ? [b, b + 2, b + 1, b + 1, b + 2, b + 3] : [b, b + 1, b + 2, b + 1, b + 3, b + 2])); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** light comes from the upper left (the paper key light), in the backdrop's 2D plane */
const LIGHT_2D: RidgePt = [-0.5, 0.866];
const CUT_LIGHT = new THREE.Color("#FFFDF6");
const CUT_DARK = new THREE.Color(PAPER.ink);
const SHADOW = new THREE.Color(PAPER.ink);

/** a soft shadow the sheet casts on what's behind it: a band fading out from the outline, biased
 *  down-right (away from the light) — drawn behind the sheet, so only the part past its edge shows */
function shadowBand(pts: RidgePt[], width: number, alpha: number, junk: Junk): THREE.Mesh {
  const clear = new THREE.Color(0, 0, 0);
  const geo = bandGeometry(pts, width, (_, n) => {
    const away = 1 - Math.max(0, n[0] * LIGHT_2D[0] + n[1] * LIGHT_2D[1]) * 0.55;
    return [SHADOW, alpha * away, clear, 0];
  });
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  junk.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/** the paper's cut edge: a thin band just inside the outline, pale where it faces the light and
 *  a touch darker where it faces away — paper thickness catching the light */
function cutEdge(pts: RidgePt[], width: number, color: string, junk: Junk): THREE.Mesh {
  const base = new THREE.Color(color);
  const geo = bandGeometry(pts, -width, (_, n) => {
    const k = n[0] * LIGHT_2D[0] + n[1] * LIGHT_2D[1];
    const c = k > 0 ? base.clone().lerp(CUT_LIGHT, 0.2 + 0.55 * k) : base.clone().lerp(CUT_DARK, 0.22 * -k);
    return [c, 1, c, 1];
  });
  const mat = paperSolid("#ffffff", { fog: false, far: true, side: THREE.DoubleSide });
  mat.vertexColors = true;
  junk.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

/** one ridge sheet (depth 6, front face at z + 6) with its cut edge and the shadow it casts */
function ridgeMesh(raw: RidgePt[], color: string, z: number, rnd: () => number, junk: Junk): THREE.Group {
  const pts = deckle(raw, rnd, 5, 0.45);
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], RIDGE_BASE);
  for (const [x, y] of pts) s.lineTo(x, y);
  s.lineTo(pts[pts.length - 1][0], RIDGE_BASE);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: 6, bevelEnabled: false, curveSegments: 1 });
  const mat = paperSolid(color, { fog: false, far: true });
  junk.push(geo, mat);
  const g = new THREE.Group();
  g.position.z = z;
  g.add(new THREE.Mesh(geo, mat));
  const edge = cutEdge(pts, 1.1, color, junk);
  edge.position.z = 6.05;
  const shadow = shadowBand(pts.map(([x, y]) => [x + 1.8, y - 1.2] as RidgePt), 12, 0.42, junk);
  shadow.position.z = -0.5;
  shadow.renderOrder = -1;
  g.add(edge, shadow);
  return g;
}

/** a cloud outline 1 unit wide: the upper envelope of a few overlapping bumps over a flat bottom */
function cloudShape(rnd: () => number): THREE.Shape {
  const n = 3 + Math.floor(rnd() * 2);
  const bumps: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const big = i === Math.floor(n / 2) ? 1.35 : 1;
    bumps.push([-0.32 + t * 0.64, (0.16 + rnd() * 0.08) * (1 - Math.abs(t - 0.5) * 0.6) * big]);
  }
  const s = new THREE.Shape();
  const N = 48;
  s.moveTo(-0.5, 0);
  for (let k = 0; k <= N; k++) {
    const x = -0.5 + k / N;
    let y = 0;
    for (const [cx, r] of bumps) { const d = r * r - (x - cx) * (x - cx); if (d > 0) y = Math.max(y, Math.sqrt(d)); }
    s.lineTo(x, y > 0 ? y + (rnd() * 2 - 1) * 0.004 : y); // scissor wobble along the puffs
  }
  s.closePath();
  return s;
}

/** the paper backdrop for `theme`; `tick(t)` drifts the clouds (t = seconds since the world began) */
export function buildPaperEnv(
  theme: WorldTheme, junk: Junk, opts: { horizon: string; clouds: number; sides?: number },
): { obj: THREE.Group; tick: (t: number) => void } {
  const p = theme.paper;
  const g = new THREE.Group();

  // sky dome: the level's tint overhead, fading to the paper fog at the horizon (so fogged ground meets it seamlessly)
  const skyGeo = new THREE.SphereGeometry(900, 24, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, fog: false,
    uniforms: { top: { value: new THREE.Color(p.skyTop) }, bot: { value: new THREE.Color(opts.horizon) } },
    vertexShader: `varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} `,
    fragmentShader: `varying float h; uniform vec3 top; uniform vec3 bot; void main(){ gl_FragColor = vec4(mix(bot, top, smoothstep(0.02, 0.5, h)), 1.0);} `,
  });
  junk.push(skyGeo, skyMat);
  g.add(new THREE.Mesh(skyGeo, skyMat));

  // sun: three stacked card discs, each a step in front and a touch down-right (folded layers)
  const radii = [54, 42, 29];
  radii.forEach((r, i) => {
    const geo = new THREE.CylinderGeometry(r, r, 2, 48);
    geo.rotateX(Math.PI / 2);
    const mat = paperSolid(p.sun[i], { fog: false, far: true });
    junk.push(geo, mat);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(90 + i * 1.5, 95 - i * 1.5, -640 + i * 3);
    g.add(m);
    // each disc's cut edge + the shadow it drops on the disc (or sky) behind it
    const ring: RidgePt[] = Array.from({ length: 65 }, (_, k) => {
      const a = -(k / 64) * Math.PI * 2; // clockwise, so "left of travel" points out of the disc
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    const edge = cutEdge(ring, 0.9, p.sun[i], junk);
    const shadow = shadowBand(ring.map(([x, y]) => [x + 1.4, y - 1.2] as RidgePt), 5, 0.22, junk);
    edge.position.set(m.position.x, m.position.y, m.position.z + 1.05);
    shadow.position.set(m.position.x, m.position.y, m.position.z - 1.3);
    shadow.renderOrder = -1;
    g.add(edge, shadow);
  });

  // three cut-paper ridges, far (light, tall) → near (dark, low); `sides` > 1 rings them round (a
  // quarter turn per side) for scenes you can drive around in every direction, like the lobby
  const rnd = seeded(theme.key.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const rows: [number, number, number][] = [[-580, 45, 87], [-500, 30, 60], [-420, 15, 36]];
  for (let s = 0; s < (opts.sides ?? 1); s++) {
    const side = new THREE.Group();
    side.rotation.y = (s * Math.PI) / 2;
    rows.forEach(([z, lo, hi], i) => side.add(ridgeMesh(ridgeProfile(theme.scenery, rnd, lo, hi), p.ridges[i], z, rnd, junk)));
    g.add(side);
  }

  // clouds drifting slowly across the sky: two sheets each (a paler, smaller one pinned on the front)
  // and the shadow they drop on the sky sheet behind
  const cloudMat = paperSolid(p.cloud, { fog: false, far: true });
  const cloudTop = paperSolid("#" + new THREE.Color(p.cloud).lerp(CUT_LIGHT, 0.6).getHexString(), { fog: false, far: true });
  const cloudShadow = new THREE.MeshBasicMaterial({ color: PAPER.ink, transparent: true, opacity: 0.13, depthWrite: false, fog: false });
  junk.push(cloudMat, cloudTop, cloudShadow);
  const clouds: { m: THREE.Object3D; x0: number; v: number }[] = [];
  for (let i = 0; i < opts.clouds; i++) {
    const shape = cloudShape(rnd);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false, curveSegments: 1 });
    const flat = new THREE.ShapeGeometry(shape, 1);
    junk.push(geo, flat);
    const m = new THREE.Group();
    m.add(new THREE.Mesh(geo, cloudMat));
    const top = new THREE.Mesh(flat, cloudTop);
    top.scale.setScalar(0.78); top.position.set(-0.03, 0.035, 0.09);
    const sh = new THREE.Mesh(flat, cloudShadow);
    sh.position.set(0.035, -0.03, -0.12); sh.renderOrder = -1;
    m.add(top, sh);
    const w = 30 + rnd() * 40;
    m.scale.setScalar(w);
    const x0 = -420 + rnd() * 840;
    m.position.set(x0, 40 + rnd() * 40, -200 - rnd() * 250);
    g.add(m);
    clouds.push({ m, x0, v: 0.6 + rnd() * 1.0 });
  }
  const SPAN = 900;
  const tick = (t: number): void => {
    for (const c of clouds) c.m.position.x = ((((c.x0 + t * c.v + SPAN / 2) % SPAN) + SPAN) % SPAN) - SPAN / 2;
  };
  return { obj: g, tick };
}
