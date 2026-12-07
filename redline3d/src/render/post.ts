import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { EdgeOutlinePass } from "./edge-outline-pass";
import { PaperPass } from "./paper-pass";
import { pNum } from "../config/visual-presets";

export interface Post {
  render(): void;
  setSize(w: number, h: number): void;
  /** the toon depth-edge pass. App wires `.exclude` (car groups) + `.enabled`. */
  edge: EdgeOutlinePass;
  /** bloom pass, exposed for the DEV Light Lab (strength / radius / threshold). */
  bloom: UnrealBloomPass;
  /** PaperCars screen grain + vignette. App wires `.enabled` (paper style only). */
  paper: PaperPass;
}

export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, bloomScale = 1, samples = 4): Post {
  const composer = new EffectComposer(renderer);
  // The composer renders into its own targets and bypasses the renderer's MSAA. Multisampling
  // those targets anti-aliases the scene before the bloom threshold: the high tier uses 4x. The
  // low tier uses none: every pass that writes into these targets (scene, ink, paper) pays its
  // own color+depth resolve, and on the Seeker's Mali 2x held uncapped fps near 41, off it ~115.
  composer.renderTarget1.samples = samples;
  composer.renderTarget2.samples = samples;
  // The scene's depth stays readable after the beauty pass, so the paper edge pass inks from it
  // instead of re-drawing the scene for depth (edge-outline-pass.ts). With MSAA the resolve
  // already copied depth and this only makes the copy a texture; without it, depth lands here directly.
  for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
    rt.depthTexture = new THREE.DepthTexture(1, 1);
    rt.depthTexture.type = THREE.UnsignedIntType;
  }
  composer.addPass(new RenderPass(scene, camera));
  // The scene renders at full resolution; the bloom blur chain is scaled by bloomScale —
  // 1 on the high tier (devices that earn it match desktop exactly), 0.5 on the low tier
  // (same glow, ~¼ the blurred fragments — the Mali-class win; see platform/perf.ts).
  // main-game bloom defaults live in the perps-road preset (this is the perps-driving composer)
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth * bloomScale, window.innerHeight * bloomScale),
    pNum("perps-road", "bloomStrength", 0.9), pNum("perps-road", "bloomRadius", 0.6), pNum("perps-road", "bloomThreshold", 0.85),
  );
  composer.addPass(bloom);
  // toon depth-edge pass AFTER bloom → crisp ink over the bloomed beauty. Disabled by default; the
  // app enables it (toon style + kill-switch) and fills its car-exclusion list. When disabled the
  // composer routes bloom straight to screen (three ≥0.169 isLastEnabledPass), so it's a clean bypass.
  const edge = new EdgeOutlinePass(scene, camera);
  edge.setSize(window.innerWidth, window.innerHeight);
  edge.enabled = false;
  composer.addPass(edge);
  // paper sheet grain + vignette over the inked frame (paper style only; off = clean bypass)
  const paper = new PaperPass();
  paper.setSize(window.innerWidth, window.innerHeight);
  paper.enabled = false;
  composer.addPass(paper);
  // OutputPass LAST — applies tone mapping + linear→sRGB, the conversion the bloom pass used to do via
  // its MeshBasic screen-blit when it was last. Without this, the edge pass (a raw ShaderMaterial) would
  // ship the linear buffer to the sRGB canvas → the whole frame ~2-4x too dark. Correct whether the edge
  // pass is enabled or not (bloom now always renders into the buffer, never straight to screen).
  composer.addPass(new OutputPass());
  return {
    render: () => composer.render(),
    setSize: (w, h) => { composer.setSize(w, h); bloom.setSize(w * bloomScale, h * bloomScale); edge.setSize(w, h); paper.setSize(w, h); },
    edge,
    bloom,
    paper,
  };
}
