// PaperCars "Folded" paper look for lit solids. `paperMaterial(src, { car })` builds a MeshToonMaterial
// on a soft 4-band paper ramp that keeps the source's map / colour / alpha, and injects (onBeforeCompile):
//  · triplanar world-space paper fibre (one tiling grain texture, so every surface reads as paper)
//  · for CARS only: posterize → desaturate → wash toward the panel tint, so glossy GLB paint reads as
//    printed card instead of plastic.
// Emissive is dropped on purpose — paper doesn't glow. All paper materials share ONE uniform object
// (`paperUniforms`), so the Light Lab / style tuning updates every material live with no rebuilds.
import * as THREE from "three";
import { pNum, pColor } from "../config/visual-presets";

/** the paper palette (papertrade-inspired): shared by 3D + UI so both read as one sheet */
export const PAPER = {
  page: "#EDE5D0", panel: "#F4ECD8", raised: "#FAF6ED", sunken: "#E8DEC8", border: "#D4CBBA",
  ink: "#2A2520", ink2: "#4F473D", muted: "#7A7060", faint: "#A39686",
  kraft: "#7A6235", pos: "#2D5F3A", neg: "#8B2020", warm: "#A55230",
} as const;

// deterministic PRNG so the grain texture is identical every boot (no shimmer between sessions)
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

/** 256² tiling paper-fibre greyscale (value noise + scattered fibres). null outside a DOM. */
function makeGrainTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const rand = mulberry(7);
  const N = 256, G = 16;
  const c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d")!;
  const grid = Array.from({ length: G * G }, () => rand());
  const at = (x: number, y: number) => grid[(((y % G) + G) % G) * G + (((x % G) + G) % G)];
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = (x / N) * G, fy = (y / N) * G, ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const v = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
    const val = Math.max(0, Math.min(255, 205 + v * 40 + (rand() - 0.5) * 22));
    const i = (y * N + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 300; i++) {
    const x = rand() * N, y = rand() * N, a = rand() * Math.PI * 2, l = 5 + rand() * 20;
    g.strokeStyle = rand() < 0.55 ? "rgba(255,255,255,.4)" : "rgba(0,0,0,.16)";
    g.lineWidth = 0.4 + rand() * 0.9;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.beginPath(); g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + Math.cos(a + 0.7) * l * 0.5, y + oy + Math.sin(a + 0.7) * l * 0.5, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
/** 256² tiling crumpled-paper shading: a ridged-noise height field (sharp creases), lit from the
 *  upper left by finite differences → grey around 0.5 (0.5 = flat). null outside a DOM. */
function makeCrinkleTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const rand = mulberry(29);
  const N = 256;
  const octs = [8, 16, 32].map((G) => ({ G, grid: Array.from({ length: G * G }, () => rand()) }));
  const noise = (x: number, y: number, G: number, grid: number[]) => {
    const fx = (x / N) * G, fy = (y / N) * G, ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const at = (i: number, j: number) => grid[(((j % G) + G) % G) * G + (((i % G) + G) % G)];
    return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
  };
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, amp = 1;
    for (const o of octs) { v += amp * (1 - Math.abs(noise(x, y, o.G, o.grid) * 2 - 1)); amp *= 0.5; } // ridged → creases
    h[y * N + x] = v;
  }
  const c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d")!;
  const img = g.createImageData(N, N);
  const H = (x: number, y: number) => h[(((y + N) % N) * N) + ((x + N) % N)];
  const L = [-0.55, -0.65, 0.52]; // light from upper left, a little above
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * 3.2, dy = (H(x, y + 1) - H(x, y - 1)) * 3.2;
    const inv = 1 / Math.hypot(dx, dy, 1);
    const lit = (-dx * L[0] - dy * L[1] + L[2]) * inv; // n·l with n = (-dx,-dy,1)/|…|
    const val = Math.max(0, Math.min(255, 128 + (lit - L[2]) * 150));
    const i = (y * N + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
let _crinkle: THREE.CanvasTexture | null | undefined;
export function paperCrinkleTexture(): THREE.CanvasTexture | null {
  if (_crinkle === undefined) { try { _crinkle = makeCrinkleTexture(); } catch { _crinkle = null; } }
  return _crinkle;
}

let _grain: THREE.CanvasTexture | null | undefined;
/** the shared paper-fibre texture (lazy singleton) — also used by the screen-space PaperPass.
 *  null where there's no real 2D canvas (node / stubbed test DOMs): paper then renders grain-free. */
export function paperGrainTexture(): THREE.CanvasTexture | null {
  if (_grain === undefined) { try { _grain = makeGrainTexture(); } catch { _grain = null; } }
  return _grain;
}

// soft 4-band paper ramp: a lifted floor so shadowed paper stays cream, never grey-black
function makeRamp(bands: number[]): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(bands), bands.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
let _ramp: THREE.DataTexture | null = null;
export function paperRamp(): THREE.DataTexture {
  return (_ramp ??= makeRamp([
    pNum("paper", "rampFloor", 150), pNum("paper", "rampBand2", 185), pNum("paper", "rampBand3", 222), 255,
  ]));
}

/** ONE uniform object shared by every paper material (assigned by reference in onBeforeCompile) */
export const paperUniforms = {
  uGrainTex: { value: null as THREE.Texture | null },
  uGrain: { value: pNum("paper", "grain", 0.3) },
  uGrainScale: { value: 0.32 },
  uCrinkleTex: { value: null as THREE.Texture | null },
  uCrinkle: { value: pNum("paper", "crinkle", 0.55) },
  uCrinkleScale: { value: 0.07 },
  uPoster: { value: pNum("paper", "carPoster", 6) },
  uDesat: { value: pNum("paper", "carDesat", 0.15) },
  uWash: { value: pNum("paper", "carWash", 0.1) },
  uCarPaper: { value: pNum("paper", "carPaper", 0.45) },
  uTint: { value: new THREE.Color(pColor("paper", "tint", PAPER.panel)) },
};

const HEAD = /* glsl */`
uniform sampler2D uGrainTex; uniform float uGrain; uniform float uGrainScale; uniform float uPoster;
uniform float uDesat; uniform float uWash; uniform vec3 uTint; uniform float uIsCar;
uniform sampler2D uCrinkleTex; uniform float uCrinkle; uniform float uCrinkleScale;
uniform float uGrainMul; uniform float uCrinkleMul; uniform float uCarPaper;
varying vec3 vPaperW; varying vec3 vPaperN;
`;
const BODY = /* glsl */`
{
  vec3 pc = diffuseColor.rgb;
  if (uIsCar > 0.5) {
    if (uPoster > 0.5) { vec3 s = pow(max(pc, vec3(0.0)), vec3(1.0/2.2)); s = floor(s * uPoster + 0.5) / uPoster; pc = pow(s, vec3(2.2)); }
    float l = dot(pc, vec3(0.2126, 0.7152, 0.0722));
    pc = mix(pc, vec3(l), uDesat);
    pc = mix(pc, uTint, uWash);
  }
  // cars keep their own paint and only take a light coat of fibre + creases (uCarPaper of the world's)
  float pk = uIsCar > 0.5 ? uCarPaper : 1.0;
  vec3 bw = pow(abs(normalize(vPaperN)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z + 1e-4);
  float gs = uGrainScale * uGrainMul;
  float gx = texture2D(uGrainTex, vPaperW.zy * gs).r;
  float gy = texture2D(uGrainTex, vPaperW.xz * gs).r;
  float gz = texture2D(uGrainTex, vPaperW.xy * gs).r;
  float gr = gx * bw.x + gy * bw.y + gz * bw.z;
  pc *= mix(1.0, gr * 1.12, uGrain * pk);
  // crumpled sheet: creases lit from the upper left (0.5 = flat); world-space, so it never swims
  float cs = uCrinkleScale * uCrinkleMul;
  float cx = texture2D(uCrinkleTex, vPaperW.zy * cs).r;
  float cy = texture2D(uCrinkleTex, vPaperW.xz * cs).r;
  float cz = texture2D(uCrinkleTex, vPaperW.xy * cs).r;
  float cr = cx * bw.x + cy * bw.y + cz * bw.z;
  pc *= 1.0 + (cr - 0.5) * uCrinkle * pk;
  diffuseColor.rgb = pc;
}
`;

/** per-material texture scale: `far` scenery (sky ridges, clouds ~500 units out) needs fibre + creases
 *  blown up or they average away to flat colour; cars get tighter creases (a car is ~4 units long) */
export type PaperScale = { grain: number; crinkle: number };
const SCALE_NEAR: PaperScale = { grain: 1, crinkle: 1 };
const SCALE_CAR: PaperScale = { grain: 1, crinkle: 2.2 };
export const SCALE_FAR: PaperScale = { grain: 0.07, crinkle: 0.09 };

/** attach the paper shader injection to any MeshToon/Lambert-style material (mutates + returns it) */
export function applyPaperShader<M extends THREE.Material>(mat: M, car: boolean, scale: PaperScale = car ? SCALE_CAR : SCALE_NEAR): M {
  paperUniforms.uGrainTex.value ??= paperGrainTexture();
  paperUniforms.uCrinkleTex.value ??= paperCrinkleTexture();
  const isCar = car ? 1 : 0;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, paperUniforms);
    sh.uniforms.uIsCar = { value: isCar };
    sh.uniforms.uGrainMul = { value: scale.grain };
    sh.uniforms.uCrinkleMul = { value: scale.crinkle };
    sh.vertexShader = "varying vec3 vPaperW;\nvarying vec3 vPaperN;\n" + sh.vertexShader.replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nvPaperW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvPaperN = normalize(mat3(modelMatrix) * objectNormal);",
    );
    sh.fragmentShader = HEAD + sh.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\n" + BODY);
  };
  // distinct program cache key per car/world flavour (uIsCar is a per-material constant)
  mat.customProgramCacheKey = () => `paper-${isCar}`;
  return mat;
}

/** paper twin of a lit source material (keeps map / colour / alpha / side; drops emissive) */
export function paperMaterial(src: THREE.Material, opts: { car: boolean }): THREE.MeshToonMaterial {
  const s = src as THREE.MeshStandardMaterial;
  const m = new THREE.MeshToonMaterial({ gradientMap: paperRamp() });
  if (s.map) m.map = s.map;
  if (s.color) m.color.copy(s.color);
  m.transparent = s.transparent; m.opacity = s.opacity; m.side = s.side;
  m.vertexColors = s.vertexColors; m.alphaTest = s.alphaTest;
  if (s.alphaMap) m.alphaMap = s.alphaMap;
  m.name = `${src.name || "mat"}~paper`;
  return applyPaperShader(m, opts.car);
}

/** a fresh flat-colour paper material (for paper-only scenery: sun discs, ridges, clouds, props) */
export function paperSolid(color: THREE.ColorRepresentation, opts: { side?: THREE.Side; fog?: boolean; far?: boolean } = {}): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({ color, gradientMap: paperRamp(), side: opts.side ?? THREE.FrontSide });
  if (opts.fog === false) m.fog = false;
  return applyPaperShader(m, false, opts.far ? SCALE_FAR : SCALE_NEAR);
}

/** one shared invisible material: in paper, additive glows / points / beams simply vanish */
export const PAPER_HIDDEN = new THREE.MeshBasicMaterial({ visible: false });
PAPER_HIDDEN.name = "paper-hidden";

const _hsl = { h: 0, s: 0, l: 0 };
/** a neon colour as printed card: same hue, about half the saturation, lightness held in a mid band */
export function mutedCard(c: THREE.Color): THREE.Color {
  const o = c.clone();
  o.getHSL(_hsl, THREE.SRGBColorSpace);
  return o.setHSL(_hsl.h, _hsl.s * 0.55, Math.min(0.72, Math.max(0.34, _hsl.l)), THREE.SRGBColorSpace);
}

/** the paper stand-in for a glow / neon slot that toon leaves alone:
 *  · ShaderMaterials, toon/paper materials + normal-blended sprites (labels, icons) → unchanged (each scene handles its shaders)
 *  · additive / non-normal blending, points → PAPER_HIDDEN (paper doesn't glow)
 *  · lines → the same lines in ink
 *  · opaque neon (MeshBasic, or a lit body glowing through emissive) → a muted printed card in its colour */
export function paperGlowMaterial(m: THREE.Material): THREE.Material {
  if (!m.visible || (m as THREE.ShaderMaterial).isShaderMaterial || (m as THREE.MeshToonMaterial).isMeshToonMaterial) return m; // toon = already card
  if ((m.blending !== THREE.NormalBlending && m.blending !== THREE.NoBlending) || (m as THREE.PointsMaterial).isPointsMaterial) return PAPER_HIDDEN;
  if ((m as THREE.SpriteMaterial).isSpriteMaterial) return m;
  if ((m as THREE.LineBasicMaterial).isLineBasicMaterial) {
    const l = (m as THREE.LineBasicMaterial).clone();
    l.color.set(PAPER.ink);
    l.name = `${m.name || "line"}~paper`;
    return l;
  }
  const s = m as THREE.MeshStandardMaterial;
  const glowsLit = !(m as THREE.MeshBasicMaterial).isMeshBasicMaterial && !!s.emissive && (s.emissive.r + s.emissive.g + s.emissive.b) > 0.001;
  const card = paperMaterial(m, { car: false });
  const base = glowsLit ? s.emissive : s.color;
  if (base && !s.map) card.color.copy(mutedCard(base));
  return card;
}

/** a slot forced to paper by `userData.paperColor`: whatever the source was (glow, neon, lit), an opaque
 *  card in `color`. Pulled a hair toward the camera so flat ground decals never z-fight what they sit on. */
export function paperCard(src: THREE.Material, color: THREE.ColorRepresentation): THREE.MeshToonMaterial {
  const c = paperMaterial(src, { car: false });
  c.color.set(color);
  c.transparent = false; c.opacity = 1; c.depthWrite = true; c.vertexColors = false;
  c.polygonOffset = true; c.polygonOffsetFactor = -1; c.polygonOffsetUnits = -1;
  return c;
}

/** a hex string for a muted card version of a neon colour (signs, door rings) */
export function mutedHex(c: THREE.ColorRepresentation): string {
  return "#" + mutedCard(new THREE.Color(c)).getHexString();
}

/** a neon colour as printed ink on cream: same hue, toned down and dark enough to read as text */
export function inkTone(c: THREE.ColorRepresentation): string {
  const o = new THREE.Color(c);
  o.getHSL(_hsl, THREE.SRGBColorSpace);
  return "#" + o.setHSL(_hsl.h, _hsl.s * 0.6, 0.32, THREE.SRGBColorSpace).getHexString();
}

/** a paper sign face: a raised card with an ink border and `text` printed in `css` (sized to fit) */
export function paperSignTexture(text: string, css: string, px = 72): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = PAPER.raised; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = PAPER.ink; g.lineWidth = 6; g.strokeRect(5, 5, 502, 118);
  g.font = `800 ${px}px Inter, system-ui, sans-serif`;
  const w = g.measureText(text).width;
  if (w > 440) g.font = `800 ${Math.floor((px * 440) / w)}px Inter, system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillStyle = css;
  g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** tiling graph paper (white, so the material colour sets the page tone): faint minor rules, a firmer
 *  major rule on the tile edge. One tile = `minor` cells a side. */
export function graphPaperTexture(minor = 4): THREE.CanvasTexture {
  const N = 256;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, N, N);
  g.strokeStyle = "rgba(42,37,32,0.10)"; g.lineWidth = 2;
  for (let i = 1; i < minor; i++) {
    const p = (i * N) / minor;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, N); g.moveTo(0, p); g.lineTo(N, p); g.stroke();
  }
  g.strokeStyle = "rgba(42,37,32,0.24)"; g.lineWidth = 3;
  for (const p of [0, N]) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, N); g.moveTo(0, p); g.lineTo(N, p); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** a scene's dark neon-era body colour as light card stock (toonifyWorld `paperLift`): hue kept,
 *  saturation softened, lightness lifted into the paper range (black → mid card, white stays white).
 *  Textured slots keep their colour (it only tints the map). Mutates + returns `m`. */
export function liftToCardStock(m: THREE.MeshToonMaterial): THREE.MeshToonMaterial {
  if (m.map) return m;
  m.color.getHSL(_hsl, THREE.SRGBColorSpace);
  m.color.setHSL(_hsl.h, _hsl.s * 0.55, 0.55 + _hsl.l * 0.4, THREE.SRGBColorSpace);
  return m;
}
