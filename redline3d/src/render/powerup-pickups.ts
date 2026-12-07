// Road power-up tiles: up to 2 big paper cards on the race road, each a solid colour of its own with
// its mark in white, a soft halo of the same colour behind it and a tall beam of light above it, so
// it reads from far up the road while the card itself is still a dot.
// They ride the road like the coins (z += speed·dt, same surface height) and use the coins' swept
// car box for the catch, but never bend toward the car: steering around one is how a player says no.
// Which kind spawns and what it does live in core/powerups.ts; this file is looks and the catch.
import * as THREE from "three";
import type { PowerUpKind } from "../core/powerups";
import { paperSolid } from "./paper-material";
import { CATCH_X, DEFAULT_CAR_Z, glowTexture, LANES, pickupHitsCar, RECYCLE, type PickupCarPose } from "./pickups";

export const TILE_SPAWN_Z = -320; // far up the road: ~7.6 s out at the slowest road speed, ~1.2 s flat out
const TILES = 2;
const SIZE = 3.6;  // lanes are 4 apart: as wide as a tile can be without reaching the next lane
const LIFT = 2.4;  // centre height over the road (bottom edge ~0.6 up)
const KINDS: readonly PowerUpKind[] = ["flip", "maxSpeed", "freeze", "magnet", "coinRush"];
/** one colour per kind, far apart in hue so they tell apart at a glance; Flip keeps the coins' gold */
export const POWERUP_COLORS: Record<PowerUpKind, string> = {
  flip: "#F2B705", maxSpeed: "#E63946", freeze: "#2FA4E7", magnet: "#2BAE66", coinRush: "#EF5DA8",
};

export interface PowerupPickups {
  group: THREE.Group;
  /** put a `kind` tile far up the road in a random coin lane; false when both tiles are out */
  spawn(kind: PowerUpKind): boolean;
  /** move the tiles with the road; returns the kind the car drove through this frame, or null.
   *  live=false clears the road. */
  update(dt: number, speed: number, carX: number, surfaceY: (z: number) => number, live: boolean, carPose?: PickupCarPose): PowerUpKind | null;
  clear(): void;
  /** tiles on the road now */
  readonly active: number;
  /** show every tile for a renderer.compile() pass (the halo and beam sprites are the programs the
   *  road hasn't compiled yet); returns the call that puts them back */
  showForCompile(): () => void;
}

/** the card face: the kind's colour edge to edge, its mark in white. null without a 2D canvas. */
function markTexture(kind: PowerUpKind): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    if (!g) return null;
    g.scale(2, 2); // drawn on a 128 grid
    const bg = POWERUP_COLORS[kind], fg = "#ffffff";
    g.fillStyle = bg; g.fillRect(0, 0, 128, 128);
    // border: a white rule, doubled on the rare Flip
    g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(10, 10, 108, 108);
    if (kind === "flip") { g.lineWidth = 3; g.strokeRect(18, 18, 92, 92); }
    g.strokeStyle = fg; g.fillStyle = fg;
    g.lineWidth = 10; g.lineCap = "round"; g.lineJoin = "round";
    const head = (x: number, y: number, a: number) => { // filled arrowhead pointing along angle a
      g.beginPath();
      g.moveTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14);
      g.lineTo(x + Math.cos(a + 2.4) * 12, y + Math.sin(a + 2.4) * 12);
      g.lineTo(x + Math.cos(a - 2.4) * 12, y + Math.sin(a - 2.4) * 12);
      g.closePath(); g.fill();
    };
    if (kind === "flip") { // two arrows chasing each other round a circle
      const r = 28;
      for (const a0 of [Math.PI * 1.1, Math.PI * 0.1]) {
        const a1 = a0 + Math.PI * 0.7;
        g.beginPath(); g.arc(64, 64, r, a0, a1); g.stroke();
        head(64 + Math.cos(a1) * r, 64 + Math.sin(a1) * r, a1 + Math.PI / 2);
      }
    } else if (kind === "maxSpeed") { // two chevrons pointing up the road
      for (const y of [34, 62]) {
        g.beginPath(); g.moveTo(36, y + 28); g.lineTo(64, y); g.lineTo(92, y + 28); g.stroke();
      }
    } else if (kind === "freeze") { // a snowflake: three bars with a V near each tip
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3 + Math.PI / 2;
        const dx = Math.cos(a), dy = Math.sin(a);
        g.beginPath(); g.moveTo(64 - dx * 38, 64 - dy * 38); g.lineTo(64 + dx * 38, 64 + dy * 38); g.stroke();
        g.lineWidth = 7;
        for (const s of [1, -1]) {
          const bx = 64 + dx * 24 * s, by = 64 + dy * 24 * s;
          for (const t of [0.7, -0.7]) {
            const ba = a + (s > 0 ? 0 : Math.PI) + t;
            g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(ba) * 13, by + Math.sin(ba) * 13); g.stroke();
          }
        }
        g.lineWidth = 10;
      }
    } else if (kind === "magnet") { // a horseshoe, poles up, with the pole caps cut out
      g.lineWidth = 18; g.lineCap = "butt";
      g.beginPath(); g.moveTo(40, 30); g.lineTo(40, 66); g.arc(64, 66, 24, Math.PI, 0, true); g.lineTo(88, 30); g.stroke();
      g.strokeStyle = bg; g.lineWidth = 4;
      g.beginPath(); g.moveTo(28, 44); g.lineTo(52, 44); g.moveTo(76, 44); g.lineTo(100, 44); g.stroke();
    } else { // coin rush: a stack of three coins
      g.lineWidth = 6;
      for (const y of [86, 66, 46]) {
        g.fillStyle = bg;
        g.beginPath(); g.ellipse(64, y + 8, 32, 11, 0, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillRect(32, y, 64, 8);
        g.beginPath(); g.moveTo(32, y); g.lineTo(32, y + 8); g.moveTo(96, y); g.lineTo(96, y + 8); g.stroke();
        g.beginPath(); g.ellipse(64, y, 32, 11, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  } catch { return null; }
}

/** the beam: white, opaque at the foot and fading to nothing at the top, soft at both sides
 *  (a DataTexture, so no canvas and safe in tests) */
function beamTexture(): THREE.DataTexture {
  const W = 16, H = 64, data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x - (W - 1) / 2) / ((W - 1) / 2), v = y / (H - 1); // row 0 is the foot
    const a = Math.max(0, 1 - u * u) * (1 - v) ** 1.5;
    const i = (y * W + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = Math.round(a * 255);
  }
  const tex = new THREE.DataTexture(data, W, H);
  tex.needsUpdate = true;
  return tex;
}

export function createPowerupPickups(rand: () => number = Math.random): PowerupPickups {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(SIZE, SIZE, 0.3); // groups: ±x, ±y edges, then the ±z faces
  // materials built once per kind and swapped on spawn: every one is a plain paperSolid (with or
  // without a map), the same programs the paper coins already compiled, so a spawn never compiles.
  // A little emissive in the kind's colour keeps the card bright on the toon ramp's shaded band.
  const glowTex = glowTexture(), beamTex = beamTexture();
  const mats = {} as Record<PowerUpKind, THREE.Material[]>;
  const halos = {} as Record<PowerUpKind, THREE.SpriteMaterial>;
  const beams = {} as Record<PowerUpKind, THREE.SpriteMaterial>;
  for (const k of KINDS) {
    const col = new THREE.Color(POWERUP_COLORS[k]);
    const edge = paperSolid(col);
    edge.emissive.copy(col).multiplyScalar(0.3);
    const map = markTexture(k);
    const face = paperSolid(map ? "#ffffff" : col); // the map carries the colour; tests get a flat card
    if (map) face.map = map;
    face.emissive.copy(col).multiplyScalar(0.3);
    mats[k] = [edge, edge, edge, edge, face, face];
    // the halo: normal blending, so it survives the paper style (which hides additive glows), and
    // no depth write, so the ink edge pass draws no square round it
    halos[k] = new THREE.SpriteMaterial({ map: glowTex, color: col, transparent: true, depthWrite: false });
    beams[k] = new THREE.SpriteMaterial({ map: beamTex, color: col, transparent: true, opacity: 0.85, depthWrite: false });
  }

  const tiles: THREE.Mesh[] = [];
  for (let i = 0; i < TILES; i++) {
    const m = new THREE.Mesh(geo, mats.magnet);
    const halo = new THREE.Sprite(halos.magnet);
    halo.scale.set(SIZE * 3, SIZE * 3, 1);
    halo.position.z = -0.5; // just behind the card: the card covers the halo's middle
    m.add(halo);
    m.userData.halo = halo;
    const beam = new THREE.Sprite(beams.magnet);
    beam.center.set(0.5, 0); // grows up from the card's top edge
    beam.scale.set(1.6, 26, 1);
    beam.position.set(0, SIZE / 2, -0.5);
    m.add(beam);
    m.userData.beam = beam;
    m.visible = false;
    m.userData.kind = null;
    group.add(m);
    tiles.push(m);
  }
  let time = 0;
  const off = (m: THREE.Mesh) => { m.visible = false; m.userData.kind = null; };
  const clear = () => { for (const m of tiles) off(m); };

  return {
    group,
    get active() { return tiles.reduce((n, m) => n + (m.visible ? 1 : 0), 0); },
    spawn(kind) {
      const m = tiles.find((t) => !t.visible);
      if (!m) return false;
      m.material = mats[kind];
      (m.userData.halo as THREE.Sprite).material = halos[kind];
      (m.userData.beam as THREE.Sprite).material = beams[kind];
      m.userData.kind = kind;
      m.position.set(LANES[Math.min(LANES.length - 1, (rand() * LANES.length) | 0)], LIFT, TILE_SPAWN_Z);
      m.visible = true;
      return true;
    },
    update(dt, speed, carX, surfaceY, live, carPose) {
      if (!live) { clear(); return null; }
      time += dt;
      let caught: PowerUpKind | null = null;
      for (let i = 0; i < tiles.length; i++) {
        const m = tiles[i];
        if (!m.visible) continue;
        const x = m.position.x, z0 = m.position.z;
        m.position.z += speed * dt;
        m.position.y = LIFT + surfaceY(m.position.z);
        m.rotation.y = Math.sin(time * 2.4 + i * 1.3) * 0.35; // a slight sway: reads as a card, mark stays square-on
        if (!caught && pickupHitsCar(
          x, z0, x, m.position.z,
          carPose?.previousX ?? carX, carX, carPose?.z ?? DEFAULT_CAR_Z, carPose?.yaw ?? 0, CATCH_X,
        )) {
          caught = m.userData.kind as PowerUpKind;
          off(m);
        } else if (m.position.z > RECYCLE) off(m);
      }
      return caught;
    },
    clear,
    showForCompile() {
      const before = tiles.map((m) => m.visible);
      for (const m of tiles) m.visible = true;
      return () => tiles.forEach((m, i) => { m.visible = before[i]; });
    },
  };
}
