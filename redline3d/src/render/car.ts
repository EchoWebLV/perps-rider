import * as THREE from "three";
import { createGltfLoader } from "./gltf-loader";
import { buildWheelRig, type WheelRig } from "./wheels";
import { toonify, reclaimToonVariants } from "./toon";
import { makeBlobShadow } from "./blob-shadow";
import { finishById } from "../core/paint";
import type { ModelLoadOutcome } from "../core/boot-reveal";
import { carNormScale } from "./car-scale";

export interface Car {
  group: THREE.Group;
  /** color by equity state: idle blue, winning green, losing red */
  setEquity(phase: "idle" | "live", equity: number): void;
  /** advance animations; speed = world units/sec (road speed / lobby drive speed) */
  update(dt: number, speed?: number): void;
  /** swap the GLB model (car picker); scale multiplies the footprint, yaw adds to the facing */
  setModel(url: string, scale?: number, yaw?: number): void;
  /** turn the front wheels for steering (−1 full left … 0 straight … +1 full right) */
  setSteer(angle: number): void;
  /** apply a cosmetic paint finish (id from core/paint), or null to leave the model's own colors */
  setFinish(finishId: string | null): void;
  /** invalidate pending loads and release every GPU resource owned by this car */
  dispose(): void;
}

export interface CarOptions {
  /** Remote fallback cars opt out so an untrusted or unknown id never starts a model request. */
  loadDefault?: boolean;
}

const IDLE = "#4da6ff";
const WIN = "#2ee6a6";
const LOSE = "#ff5067";

const MODEL_URL = "/models/delorean.glb"; // boot car; renaming the file busts the browser cache
const TARGET_LEN = 11.23;     // scale the model so its longest horizontal axis ≈ our footprint (+30% then +20%)
const MODEL_YAW = Math.PI;    // spin so the car faces down the road (-Z); tune in π/2 steps if needed
const MAX_STEER = 0.5;        // radians the front wheels swing at full lock (~28°)

function disposeObject(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const collectMaterial = (material: THREE.Material | null | undefined) => {
    if (!material) return;
    materials.add(material);
    for (const value of Object.values(material)) {
      if ((value as THREE.Texture | undefined)?.isTexture) textures.add(value as THREE.Texture);
    }
  };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of meshMaterials) collectMaterial(material);
  });
  // toonify swapped each mesh to a cel variant and stashed the original; mesh.material only exposes
  // whichever is active, so also reclaim the INACTIVE variant (Set dedups the shared textures → each
  // frees once) and drop the disposed roots from the toon style registry so styleRoots keeps none.
  for (const material of reclaimToonVariants(root)) collectMaterial(material);
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

/**
 * The player car. Loads the real GLB model and normalizes it (scale → our
 * footprint, center, sit on the road). A procedural stainless wedge shows
 * instantly and stays as a fallback if the model is slow or fails to load.
 * Either way the body tints blue→green→red with equity, and an underglow
 * PointLight carries the color cue onto the road.
 */
export function createCar(onReady?: (outcome: ModelLoadOutcome) => void, options: CarOptions = {}): Car {
  const group = new THREE.Group();
  let readinessSettled = false;
  const settleReadiness = (outcome: ModelLoadOutcome) => {
    if (readinessSettled) return;
    readinessSettled = true;
    onReady?.(outcome);
  };
  let disposed = false;

  // ---- instant procedural fallback (a DeLorean-style stainless wedge) ----
  const placeholder = new THREE.Group();
  group.add(placeholder);
  // Keep the fallback neutral under the lobby's pink directional light.
  const bodyMat = new THREE.MeshStandardMaterial({
    color: "#b5bbc4",
    metalness: 0.4,
    roughness: 0.76,
    emissive: "#59616d",
    emissiveIntensity: 0.32,
  });
  const accentMat = new THREE.MeshStandardMaterial({ color: "#0b0e18", emissive: IDLE, emissiveIntensity: 1.5 });
  const glassMat = new THREE.MeshStandardMaterial({ color: "#0a0f1f", metalness: 0.9, roughness: 0.12, emissive: "#10203a", emissiveIntensity: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({ color: "#0c0d11", metalness: 0.5, roughness: 0.7 });
  const tireMat = new THREE.MeshStandardMaterial({ color: "#070709", roughness: 0.9 });
  const brakeMat = new THREE.MeshStandardMaterial({ color: "#180408", emissive: "#ff2d55", emissiveIntensity: 1.7 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    placeholder.add(m);
  };
  add(new THREE.BoxGeometry(4.0, 0.45, 6.8), bodyMat, 0, 0.64, 0.1);
  add(new THREE.BoxGeometry(3.5, 0.34, 2.9), bodyMat, 0, 0.92, -2.0, 0.05);
  add(new THREE.BoxGeometry(3.0, 0.26, 1.1), bodyMat, 0, 0.74, -3.5);
  add(new THREE.BoxGeometry(3.7, 0.3, 0.45), trimMat, 0, 0.58, -3.55);
  add(new THREE.BoxGeometry(0.6, 0.18, 0.3), accentMat, 1.0, 0.98, -3.0);
  add(new THREE.BoxGeometry(0.6, 0.18, 0.3), accentMat, -1.0, 0.98, -3.0);
  add(new THREE.BoxGeometry(3.0, 0.6, 2.8), glassMat, 0, 1.28, -0.2);
  add(new THREE.BoxGeometry(2.7, 0.16, 2.2), bodyMat, 0, 1.64, -0.2);
  add(new THREE.BoxGeometry(0.06, 0.07, 2.1), accentMat, 1.27, 1.6, -0.2);
  add(new THREE.BoxGeometry(0.06, 0.07, 2.1), accentMat, -1.27, 1.6, -0.2);
  add(new THREE.BoxGeometry(3.6, 0.5, 2.4), bodyMat, 0, 1.0, 2.4);
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    add(new THREE.BoxGeometry(2.6, 0.05, 0.46), trimMat, 0, 1.5 - t * 0.42, 0.95 + t * 1.35, -0.32);
  }
  add(new THREE.BoxGeometry(3.7, 0.34, 0.3), brakeMat, 0, 1.0, 3.55);
  add(new THREE.BoxGeometry(3.7, 0.3, 0.45), trimMat, 0, 0.62, 3.6);
  add(new THREE.BoxGeometry(0.12, 0.18, 6.4), accentMat, 2.02, 0.72, 0.1);
  add(new THREE.BoxGeometry(0.12, 0.18, 6.4), accentMat, -2.02, 0.72, 0.1);
  const tireGeo = new THREE.CylinderGeometry(0.85, 0.85, 0.7, 16);
  const rimGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.74, 8);
  for (const wx of [-2.05, 2.05]) {
    for (const wz of [-2.4, 2.6]) {
      add(tireGeo, tireMat, wx, 0.78, wz, 0, 0, Math.PI / 2);
      add(rimGeo, accentMat, wx, 0.78, wz, 0, 0, Math.PI / 2);
    }
  }

  toonify(placeholder, { outlineWidth: 0.2 }); // cel-shade + outline the boot fallback wedge too

  // soft blob contact shadow so the cel-shaded car doesn't float on the unlit road (all drive modes;
  // a sibling of the model → never toonified/outlined; shown in both art styles)
  group.add(makeBlobShadow(6, 10.5));

  // underglow — colored by equity, casts the win/lose cue onto the road (stays for both fallback + model)
  const glow = new THREE.PointLight(IDLE, 9, 22, 2);
  glow.position.set(0, 0.4, 0);
  group.add(glow);

  // tint state, applied to whichever materials are currently active
  let phaseS: "idle" | "live" = "idle";
  let eqS = 1;
  let modelMats: THREE.MeshStandardMaterial[] | null = null;
  const applyTint = () => {
    const col = phaseS === "idle" ? IDLE : eqS >= 1 ? WIN : LOSE;
    glow.color.set(col);
    if (modelMats) {
      // keep the tint a faint hint so the stainless steel stays visible, not painted
      const intensity = phaseS === "idle" ? 0.03 : 0.06;
      for (const material of modelMats) {
        material.emissive.set(col);
        material.emissiveIntensity = intensity;
      }
    } else {
      bodyMat.emissive.set(phaseS === "idle" ? "#59616d" : col);
      bodyMat.emissiveIntensity = phaseS === "idle" ? 0.32 : 0.22;
      accentMat.emissive.set(col);
    }
  };

  // cosmetic paint (Scrap Yard). Recolors the model's standard materials; re-applied on each load
  // because modelMats is rebuilt when the GLB swaps. Coexists with the equity emissive tint.
  let finishS: string | null = null;
  const applyFinish = () => {
    if (!modelMats || !finishS) return;
    const f = finishById(finishS);
    if (!f) return;
    for (const m of modelMats) { m.color.set(f.swatch); m.metalness = 0.9; m.roughness = 0.3; }
  };

  // ---- model loading / swapping (car picker) ----
  const loader = createGltfLoader();
  let current: THREE.Object3D | null = null;
  // wheel rig (spin + front-axle steer) built from the wheel_N nodes the
  // offline rig script stamped into every car GLB
  let rig: WheelRig | null = null;
  let loadGen = 0; // 40MB GLBs race: only the LATEST pick may win, not the last to finish
  let lastReq = ""; // re-picking the shown car (incl. the picker's boot re-pick) must not re-fetch
  const loadModel = (url: string, scaleMul = 1, yawAdd = 0) => {
    if (disposed) return;
    const req = `${url}|${scaleMul}|${yawAdd}`;
    if (req === lastReq) return;
    lastReq = req;
    const gen = ++loadGen;
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        if (disposed || gen !== loadGen) {
          disposeObject(model);
          return;
        }
        // scale to our footprint (× per-model tweak), center horizontally, sit wheels on the ground
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        model.scale.setScalar(carNormScale(size, TARGET_LEN, scaleMul));
        model.rotation.y = MODEL_YAW + yawAdd; // per-model facing tweak (some GLBs point sideways)
        const box2 = new THREE.Box3().setFromObject(model);
        const c = box2.getCenter(new THREE.Vector3());
        model.position.set(-c.x, -box2.min.y, -c.z);

        // collect tintable materials
        if (current) {
          group.remove(current);
          disposeObject(current);
        }
        current = model;
        rig = buildWheelRig(model, model.scale.x); // uniform scalar → world-unit radii (before toon)
        toonify(model, { outlineWidth: 0.2 });      // cel-shade + cartoon outline (game-wide art direction)
        // collect the toon materials so the equity tint + paint finish still drive emissive/color
        // (MeshToonMaterial has .emissive/.color; the .metalness/.roughness sets become harmless no-ops)
        const mats: THREE.MeshStandardMaterial[] = [];
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh || mesh.name === "__outline") return;
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mm of list) {
            if ((mm as THREE.MeshToonMaterial).isMeshToonMaterial) mats.push(mm as unknown as THREE.MeshStandardMaterial);
          }
        });
        modelMats = mats.length ? mats : null;
        placeholder.visible = false;
        group.add(model);
        applyTint();
        applyFinish();
        settleReadiness("loaded");
      },
      undefined,
      (error) => {
        if (disposed || gen !== loadGen) return;
        lastReq = "";
        console.warn("[car] GLB failed to load:", url, error);
        settleReadiness("failed");
      }
    );
  };
  if (options.loadDefault ?? true) loadModel(MODEL_URL);

  let t = 0;
  const api: Car = {
    group,
    setEquity(phase, equity) {
      phaseS = phase;
      eqS = equity;
      applyTint();
    },
    update(dt, speed = 0) {
      t += dt;
      glow.intensity = 2 + Math.sin(t * 3) * 0.5; // faint underglow breathing
      rig?.spin(dt, speed);
    },
    setSteer(angle) {
      const a = Math.max(-1, Math.min(1, angle)) * MAX_STEER;
      rig?.steer(a);
    },
    setModel: loadModel,
    setFinish(finishId) { finishS = finishId; applyFinish(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      loadGen += 1;
      lastReq = "";
      disposeObject(group);
      group.clear();
      current = null;
      rig = null;
      modelMats = null;
    },
  };
  if (import.meta.env.DEV) (window as any).__car = api; // preview probe (Task 6 verification)
  return api;
}
