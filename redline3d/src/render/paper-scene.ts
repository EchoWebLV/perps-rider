// Main-scene paper look: on a style switch, swaps the perps scene's background, fog, ambient + key
// lights and environment fill to the PaperCars "Folded" values (presets `paper`), and the post chain
// to paper (bloom off, warm ink on world AND cars, screen grain + vignette). Leaving paper restores
// the exact values that were live before — so classic/toon stay byte-identical.
//
// Everything is mutated IN PLACE (the boot Fog / background Color objects are kept), because
// grandprix swaps scene.fog/background out and restores the SAME objects on exit.
//
// The DEV Light Lab's perps-road folder must keep editing the CLASSIC values while paper is live
// (or SAVE ALL would write paper numbers into perps-road): `classicGet`/`classicSet` route there.
import * as THREE from "three";
import type { Post } from "./post";
import { TOON_INK, edgePassEnabled } from "./edge-outline-pass";
import { PAPER } from "./paper-material";
import { getRenderStyle, onRenderStyleChanged, type RenderStyle } from "./toon";
import { pNum, pColor } from "../config/visual-presets";

export type LookKey = "ambient" | "ambientColor" | "key" | "keyColor" | "fogColor" | "fogNear" | "fogFar";
type Look = { ambient: number; ambientColor: string; key: number; keyColor: string; fogColor: string; fogNear: number; fogFar: number; bg: string; env: number };

/** the paper look's scene values (live-tunable from the Light Lab "paper" folder) */
export const paperLook: Look = {
  ambient: pNum("paper", "ambient", 1.85), ambientColor: pColor("paper", "ambientColor", "#FFF8EC"),
  key: pNum("paper", "key", 1.35), keyColor: pColor("paper", "keyColor", "#FFF4E0"),
  fogColor: pColor("paper", "fogColor", "#EFE6D1"), fogNear: pNum("paper", "fogNear", 80), fogFar: pNum("paper", "fogFar", 380),
  bg: pColor("paper", "fogColor", "#EFE6D1"), env: 0.15,
};
/** the paper key light's direction (demo: from [-9,15,7], i.e. upper-left-front) */
const PAPER_KEY_DIR = new THREE.Vector3(-9, 15, 7);
/** paper ink fades out over this view-distance range: the road, lot and buildings keep their lines,
 *  the cut-paper backdrop (ridges 420+ out, clouds 200+) reads by its own cut edges and shadows */
const PAPER_INK_FADE: [number, number] = [170, 230];

export interface PaperScene {
  /** read a perps-road (classic) value: the live one, or the stashed one while paper is up */
  classicGet(k: LookKey): number | string;
  classicSet(k: LookKey, v: number | string): void;
  /** re-apply `paperLook` after a Light Lab edit (no-op unless paper is live) */
  refresh(): void;
}

export function bindPaperScene(o: {
  scene: THREE.Scene; ambient: THREE.AmbientLight; key: THREE.DirectionalLight; post: Post | null;
}): PaperScene {
  const { scene, ambient, key, post } = o;
  const fog = scene.fog instanceof THREE.Fog ? scene.fog : null;
  const bg = scene.background instanceof THREE.Color ? scene.background : null;
  const hex = (c: THREE.Color) => "#" + c.getHexString();

  const readLive = (): Look & { keyPos: THREE.Vector3 } => ({
    ambient: ambient.intensity, ambientColor: hex(ambient.color), key: key.intensity, keyColor: hex(key.color),
    fogColor: fog ? hex(fog.color) : "#000000", fogNear: fog?.near ?? 0, fogFar: fog?.far ?? 0,
    bg: bg ? hex(bg) : "#000000", env: scene.environmentIntensity, keyPos: key.position.clone(),
  });
  const write = (l: Look, keyPos: THREE.Vector3): void => {
    ambient.intensity = l.ambient; ambient.color.set(l.ambientColor);
    key.intensity = l.key; key.color.set(l.keyColor); key.position.copy(keyPos);
    if (fog) { fog.color.set(l.fogColor); fog.near = l.fogNear; fog.far = l.fogFar; }
    if (bg) bg.set(l.bg);
    scene.environmentIntensity = l.env;
  };

  let stash: (Look & { keyPos: THREE.Vector3 }) | null = null; // classic values while paper is live
  const paperKeyPos = () => PAPER_KEY_DIR.clone().normalize().multiplyScalar(40);

  const apply = (style: RenderStyle): void => {
    const paper = style === "paper";
    if (paper && !stash) { stash = readLive(); write(paperLook, paperKeyPos()); }
    else if (!paper && stash) { write(stash, stash.keyPos); stash = null; }
    if (post) {
      post.bloom.enabled = !paper;                       // paper doesn't glow
      post.paper.enabled = paper;                        // sheet grain + vignette
      post.edge.ink = paper ? PAPER.ink : TOON_INK;      // warm ink on paper
      post.edge.useExclude = !paper;                     // no hulls in paper → cars get crease ink too
      post.edge.farFade = paper ? PAPER_INK_FADE : null; // the backdrop's cut layers aren't inked
      post.edge.enabled = style !== "classic" && edgePassEnabled();
    }
  };
  apply(getRenderStyle());
  onRenderStyleChanged(apply);

  return {
    classicGet: (k) => (stash ? stash[k] : readLive()[k]),
    classicSet: (k, v) => {
      if (stash) { (stash as Record<string, unknown>)[k] = v; return; }
      const l = readLive(); (l as Record<string, unknown>)[k] = v; write(l, l.keyPos);
    },
    refresh: () => { if (stash) write(paperLook, paperKeyPos()); },
  };
}
