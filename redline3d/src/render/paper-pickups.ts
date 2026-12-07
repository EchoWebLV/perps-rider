// PaperWheels pickups — the paper-style looks for the road pickups (visual only: what a pickup is
// worth, where it spawns and how it's caught all stay in pickups.ts). A coin is a gold card coin
// stamped "$"; scrap is PAPER: a crumpled ball (1 pt), a wad of balls and sheets (3), or a ream
// tied with a kraft band (5). Geometry is built from a seeded PRNG (never Math.random, so tests that
// mock it keep their exact draw sequence) and faceted (non-indexed normals) so creases read in the
// paper ramp.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PAPER, paperSolid } from "./paper-material";

/** sheet, band and coin colours (sRGB) */
export const PAPER_PICKUP = {
  sheet: PAPER.raised,
  band: PAPER.kraft,
  coinFace: "#D9AE52",
  coinEdge: "#A27A2C",
} as const;

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const n = g.index ? g.toNonIndexed() : g;
  if (n !== g) g.dispose();
  n.computeVertexNormals(); // non-indexed → one normal per facet → crisp folds
  return n;
};

/** a crumpled paper ball: an icosphere with each corner pushed in or out (shared corners move together) */
function crumpledBall(r: number, rand: () => number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const push = new Map<string, number>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
    let s = push.get(k);
    if (s === undefined) { s = 0.7 + rand() * 0.52; push.set(k, s); }
    v.multiplyScalar(s);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return flat(g);
}

/** a loose crumpled sheet: a gridded plane with every inner point lifted or dropped */
function crumpledSheet(w: number, h: number, rand: () => number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 4, 3);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, (rand() - 0.5) * 0.16);
  g.rotateX(-Math.PI / 2);
  return flat(g);
}

const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx: number, ry: number, rz: number) =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));

/** merge parts per material slot: slot 0 = sheet paper, slot 1 = kraft band (one draw group each) */
function mergeSlots(slots: THREE.BufferGeometry[][]): THREE.BufferGeometry {
  const merged = slots.filter((s) => s.length).map((parts) => {
    const m = mergeGeometries(parts, false) as THREE.BufferGeometry;
    parts.forEach((p) => p.dispose());
    return m;
  });
  const out = mergeGeometries(merged, true) as THREE.BufferGeometry;
  merged.forEach((m) => m.dispose());
  return out;
}

/** the paper pile for scrap grade `gi` (0 shard → one ball, 1 chunk → a wad, 2 hunk → a tied ream),
 *  in the same local units as the metal heaps (the pickup's grade scale blows it up) */
export function paperPileGeo(gi: number): THREE.BufferGeometry {
  const rand = mulberry(101 + gi * 17);
  const r = () => (rand() - 0.5) * 2;
  if (gi <= 0) return mergeSlots([[crumpledBall(0.36, rand)]]);
  if (gi === 1) {
    const a = crumpledBall(0.27, rand), b = crumpledBall(0.23, rand), c = crumpledBall(0.2, rand);
    place(a, -0.14, 0.1, 0.04, r(), r(), r());
    place(b, 0.2, 0.04, -0.08, r(), r(), r());
    place(c, 0.02, 0.3, -0.02, r(), r(), r());
    const s1 = crumpledSheet(0.62, 0.46, rand), s2 = crumpledSheet(0.54, 0.4, rand);
    place(s1, 0.02, -0.16, 0.08, 0.18, 0.5, -0.12);
    place(s2, 0.06, -0.1, -0.1, -0.3, -0.7, 0.35);
    return mergeSlots([[a, b, c, s1, s2]]);
  }
  // a ream: six slightly fanned sheets, a kraft band round the middle, a crumpled ball on top
  const sheets: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const s = new THREE.BoxGeometry(0.8, 0.045, 0.58);
    place(s, r() * 0.025, -0.14 + i * 0.05, r() * 0.025, 0, r() * 0.06, 0);
    sheets.push(flat(s));
  }
  const top = crumpledBall(0.2, rand);
  place(top, 0.22, 0.27, 0.06, r(), r(), r());
  sheets.push(top);
  const band = flat(new THREE.BoxGeometry(0.17, 0.33, 0.61));
  place(band, -0.12, -0.015, 0, 0, 0, 0);
  return mergeSlots([sheets, [band]]);
}

/** a card coin: a short cylinder stood up to face the road (spins on y); groups 0 edge, 1/2 faces */
export function paperCoinGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.86, 0.86, 0.16, 28);
  g.rotateX(Math.PI / 2);
  return g;
}

/** the coin's stamped face: a cream card with an inked rim, a perforated ring and "$" (white base —
 *  the material colour makes it gold, or a rainbow hue). `mirror` for the back cap, whose UVs run
 *  the other way. null without a 2D canvas (node tests): the coin is then plain gold card. */
function coinFaceTexture(mirror: boolean): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "rgba(42,37,32,.5)"; g.lineWidth = 6;
    g.beginPath(); g.arc(64, 64, 55, 0, Math.PI * 2); g.stroke();
    g.setLineDash([5, 6]); g.lineWidth = 3;
    g.beginPath(); g.arc(64, 64, 44, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    if (mirror) { g.translate(128, 0); g.scale(-1, 1); }
    g.fillStyle = PAPER.ink; g.font = "800 66px Inter, system-ui, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("$", 64, 68);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  } catch { return null; }
}
let _faces: [THREE.CanvasTexture | null, THREE.CanvasTexture | null] | undefined;

/** one coin's materials [edge, front, back] — per coin, so rainbow mode can hue each one */
export function paperCoinMats(): THREE.MeshToonMaterial[] {
  _faces ??= [coinFaceTexture(false), coinFaceTexture(true)];
  const edge = paperSolid(PAPER_PICKUP.coinEdge);
  const front = paperSolid(PAPER_PICKUP.coinFace), back = paperSolid(PAPER_PICKUP.coinFace);
  if (_faces[0]) front.map = _faces[0];
  if (_faces[1]) back.map = _faces[1];
  return [edge, front, back];
}

/** reset a coin's materials to gold card */
export function paintCoinGold(mats: THREE.MeshToonMaterial[]): void {
  mats[0].color.set(PAPER_PICKUP.coinEdge);
  mats[1].color.set(PAPER_PICKUP.coinFace);
  mats[2].color.set(PAPER_PICKUP.coinFace);
}

/** rainbow coin as printed card: hue `h`, a muted face and a darker edge */
export function paintCoinHue(mats: THREE.MeshToonMaterial[], h: number): void {
  mats[0].color.setHSL(h, 0.45, 0.42, THREE.SRGBColorSpace);
  mats[1].color.setHSL(h, 0.5, 0.64, THREE.SRGBColorSpace);
  mats[2].color.setHSL(h, 0.5, 0.64, THREE.SRGBColorSpace);
}

/** the shared pile materials [sheet, band] (double-sided: loose sheets show both faces) */
export function paperPileMats(): THREE.MeshToonMaterial[] {
  return [
    paperSolid(PAPER_PICKUP.sheet, { side: THREE.DoubleSide }),
    paperSolid(PAPER_PICKUP.band),
  ];
}
