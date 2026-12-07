/**
 * Race-level skins. Each WorldTheme is a self-contained descriptor of everything a level shows —
 * sky, celestial body, stars, horizon scenery, the neon grid/road, AND the lights (lamp colours +
 * the point-lights that catch the car). `world.ts` builds the race world from one of these and
 * `setTheme(key)` swaps to another; the crate-reward system will later call the same setter.
 *
 * New skins are added here (a data descriptor) + a scenery/celestial builder in world.ts, one by one.
 */
export type SceneryKind = "mountains" | "city" | "mesa" | "ice" | "volcano";
export type CelestialKind = "slicedSun" | "moon" | "eclipse";
export type LampStyle = "arm" | "cityDouble" | "utility" | "crystal" | "brazier" | "deco";

export interface WorldTheme {
  key: string;
  name: string;
  /** sky dome gradient [top, bottom(horizon)] */
  sky: [string, string];
  celestial: CelestialKind;
  /** 3-stop gradient / disc tints for the celestial body [hi, mid, lo] */
  celestialColors: [string, string, string];
  star: string;
  scenery: SceneryKind;
  /** horizon scenery palette — base (dark foot), peak (top), rim (silhouette glow), accent (windows/lava) */
  sceneryColors: { base: string; peak: string; rim: string; accent: string };
  /** neon floor grid [colourA(right), colourB(left)] */
  grid: [string, string];
  /** road-edge neon */
  roadEdge: string;
  /** lamp + car point-light colours [left, right] — the whole level relights from these */
  lights: [string, string];
  /** the roadside street-lamp fixture design for this level */
  lampStyle: LampStyle;
  /** ice: add drifting aurora curtains to the sky */
  aurora?: boolean;
  /** PaperCars: the same level cut from paper (used while the paper render style is live) */
  paper: PaperPalette;
}

/** a level's paper palette — every colour the paper world builds from (horizon = the shared paper fog) */
export interface PaperPalette {
  /** sky dome top; it blends down to the paper fog colour at the horizon */
  skyTop: string;
  /** stacked-disc sun / moon [outer, mid, inner] */
  sun: [string, string, string];
  /** cut-paper horizon ridges [far, mid, near] — the scenery kind sets their outline */
  ridges: [string, string, string];
  /** graph-paper ground + its ruled lines */
  ground: string;
  groundLine: string;
  /** kraft road, its shoulders, and the centre dashes */
  road: string;
  shoulder: string;
  dash: string;
  /** lamp body, side trims [left, right], and the warm point-light tints [left, right] */
  lamp: string;
  trim: [string, string];
  lights: [string, string];
  /** extruded paper clouds */
  cloud: string;
}

export const DEFAULT_KEY = "synthwave";
const STORAGE_KEY = "raider.raceSkin";

export const THEMES: WorldTheme[] = [
  {
    key: "synthwave",
    name: "Synthwave Sunset",
    sky: ["#160a2e", "#7a1d5e"],
    celestial: "slicedSun",
    celestialColors: ["#fff27a", "#ff7a3c", "#ff2d9a"],
    star: "#cfe0ff",
    scenery: "mountains",
    sceneryColors: { base: "#120620", peak: "#5d1c44", rim: "#c64f9e", accent: "#c64f9e" },
    grid: ["#ff39c0", "#27e7ff"],
    roadEdge: "#ff39c0",
    lights: ["#27e7ff", "#ff39c0"],
    lampStyle: "arm",
    paper: { skyTop: "#F3E1C7", sun: ["#F2DFB8", "#EBC791", "#D9893F"], ridges: ["#D3C9AC", "#BDB290", "#A39776"], ground: "#EFE7D3", groundLine: "#7A6235", road: "#C2A878", shoulder: "#D8C6A0", dash: "#FAF6ED", lamp: "#4F473D", trim: ["#5E8C8A", "#B0566F"], lights: ["#FFE7C4", "#FFD9C8"], cloud: "#FAF6ED" },
  },
  {
    key: "neon-city",
    name: "Neon City",
    sky: ["#050a24", "#123a6a"],
    celestial: "moon",
    celestialColors: ["#eaf2ff", "#9fc0ee", "#5a74a8"],
    star: "#bcd4ff",
    scenery: "city",
    sceneryColors: { base: "#0a1230", peak: "#1a2a55", rim: "#3a6ad0", accent: "#7fe3ff" },
    grid: ["#ff39c0", "#27e7ff"],
    roadEdge: "#27e7ff",
    lights: ["#27e7ff", "#cfe9ff"],
    lampStyle: "cityDouble",
    paper: { skyTop: "#E6E5DD", sun: ["#F6F2E6", "#E6E0CF", "#D2CAB5"], ridges: ["#CFCABC", "#B6B0A0", "#9C9585"], ground: "#ECE8DC", groundLine: "#5F5B52", road: "#B3AA96", shoulder: "#CFC7B4", dash: "#FAF6ED", lamp: "#3D3A35", trim: ["#5C7C8E", "#8E9AA6"], lights: ["#F3F1E8", "#FFF3DE"], cloud: "#F7F4EC" },
  },
  {
    key: "desert",
    name: "Desert Canyon",
    sky: ["#2a1030", "#ff7a3c"],
    celestial: "slicedSun",
    celestialColors: ["#ffe6a0", "#ff9a3d", "#ff5a2a"],
    star: "#ffdca8",
    scenery: "mesa",
    sceneryColors: { base: "#2a1410", peak: "#7a3a22", rim: "#ff9a4d", accent: "#ff7a3c" },
    grid: ["#ff8a3d", "#ffd27a"],
    roadEdge: "#ff9a4d",
    lights: ["#ffb020", "#ff7a2a"],
    lampStyle: "utility",
    paper: { skyTop: "#F4E2C2", sun: ["#F6E3B4", "#EDBE7E", "#C96A2E"], ridges: ["#DDBB94", "#C79A6C", "#AA7A52"], ground: "#F1E4CB", groundLine: "#8A5A2B", road: "#C9A06C", shoulder: "#DDC199", dash: "#FAF6ED", lamp: "#5A4330", trim: ["#C98A2E", "#B2602F"], lights: ["#FFE2B0", "#FFD4A8"], cloud: "#FBF5E8" },
  },
  {
    key: "ice",
    name: "Ice Aurora",
    sky: ["#03101c", "#0e3a44"],
    celestial: "moon",
    celestialColors: ["#eaf6ff", "#bcd8e8", "#7a9ab0"],
    star: "#dff0ff",
    scenery: "ice",
    sceneryColors: { base: "#0a2430", peak: "#2a6a80", rim: "#8fe8ff", accent: "#bfefff" },
    grid: ["#7fe8ff", "#eafcff"],
    roadEdge: "#7fe8ff",
    lights: ["#7fe8ff", "#b6ffe0"],
    lampStyle: "crystal",
    aurora: true,
    paper: { skyTop: "#E3EBEA", sun: ["#F6F7F2", "#E3E9E6", "#C9D5D6"], ridges: ["#D7E0E1", "#BAC8CC", "#9DAEB4"], ground: "#F0F1EC", groundLine: "#5D7A85", road: "#B9C3C2", shoulder: "#D3DAD8", dash: "#FFFFFF", lamp: "#4A5A62", trim: ["#6E9EAD", "#7FAF9A"], lights: ["#EEF6F4", "#F4F7EC"], cloud: "#FFFFFF" },
  },
  {
    key: "volcano",
    name: "Volcanic Inferno",
    sky: ["#12040a", "#5e0f16"],
    celestial: "eclipse",
    celestialColors: ["#ff5a2a", "#ffb020", "#2a0606"],
    star: "#ff9a6a",
    scenery: "volcano",
    sceneryColors: { base: "#180606", peak: "#3a1210", rim: "#ff6a1a", accent: "#ff7a1a" },
    grid: ["#ff5a1a", "#ffd24a"],
    roadEdge: "#ff6a1a",
    lights: ["#ff7a2a", "#ff2a1a"],
    lampStyle: "brazier",
    paper: { skyTop: "#E9D7C4", sun: ["#E8CDB0", "#B8735A", "#4F3A33"], ridges: ["#BBA592", "#9C8371", "#7E6657"], ground: "#EDE2D0", groundLine: "#7A3A22", road: "#A08A73", shoulder: "#BCA68E", dash: "#FAF6ED", lamp: "#2A2520", trim: ["#B5532E", "#8B2020"], lights: ["#FFD7B0", "#FFC8A8"], cloud: "#F4ECDF" },
  },
  {
    key: "miami",
    name: "Miami Sunset",
    sky: ["#241a72", "#ff5fa2"],
    celestial: "slicedSun",
    celestialColors: ["#fff0cf", "#ff9ad6", "#ff3d9e"],
    star: "#ffd9f0",
    scenery: "city",
    sceneryColors: { base: "#2a1a4a", peak: "#5a2f7a", rim: "#ff7ad0", accent: "#8fe6ff" },
    grid: ["#ff5fc0", "#27e7ff"],
    roadEdge: "#ff5fc0",
    lights: ["#27e7ff", "#ff5fc0"],
    lampStyle: "deco",
    paper: { skyTop: "#F4DCD6", sun: ["#F7E2C2", "#F0B3A6", "#D9707A"], ridges: ["#CDDCD0", "#A9C6B6", "#86AD9A"], ground: "#F3EADB", groundLine: "#3F7F78", road: "#D2B48C", shoulder: "#E3CDA9", dash: "#FAF6ED", lamp: "#4F473D", trim: ["#4E9A93", "#C9667E"], lights: ["#FFE9D2", "#FFDCD6"], cloud: "#FFFAF2" },
  },
];

export function themeKeys(): string[] {
  return THEMES.map((t) => t.key);
}

export function isThemeKey(key: string | null | undefined): boolean {
  return THEMES.some((t) => t.key === key);
}

/** the theme for a key, or the default when the key is unknown */
export function getTheme(key: string | null | undefined): WorldTheme {
  return THEMES.find((t) => t.key === key) ?? THEMES.find((t) => t.key === DEFAULT_KEY)!;
}

/** the next key in registration order, wrapping; an unknown key resolves to the first */
export function nextThemeKey(key: string): string {
  const keys = themeKeys();
  const i = keys.indexOf(key);
  return keys[(i + 1) % keys.length];
}

/** a valid stored key, or the default */
export function resolveThemeKey(stored: string | null | undefined): string {
  return isThemeKey(stored) ? (stored as string) : DEFAULT_KEY;
}

/** persisted active skin (dev switcher now; crate reward later) */
export function loadThemeKey(): string {
  try { return resolveThemeKey(localStorage.getItem(STORAGE_KEY)); } catch { return DEFAULT_KEY; }
}

export function saveThemeKey(key: string): void {
  try { localStorage.setItem(STORAGE_KEY, resolveThemeKey(key)); } catch { /* private mode — non-fatal */ }
}
