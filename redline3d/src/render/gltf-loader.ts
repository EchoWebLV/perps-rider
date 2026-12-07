// The one way to make a GLTFLoader. Models in public/models are Draco-packed
// (scripts/pack-models.mjs), so every loader gets the shared DRACOLoader (decoder in
// public/draco/gltf/, decoding off the main thread in its worker pool). The fetched .glb files are
// kept in THREE.Cache (only .glb — images and blob URLs never are), so the garage card, the live
// preview, the garage room and the car itself share one download per model; FileLoader also
// merges requests for the same URL that are still in flight.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/** how many .glb files stay cached (oldest dropped first) */
const GLB_CACHE_MAX = 12;
const isGlb = (key: string) => /\.glb(?:[?#]|$)/i.test(key);

let draco: DRACOLoader | undefined;
let cacheReady = false;

function setupGlbCache(): void {
  if (cacheReady) return;
  cacheReady = true;
  const keys: string[] = [];
  const add = THREE.Cache.add.bind(THREE.Cache);
  THREE.Cache.add = (key: string, file: unknown) => {
    if (!isGlb(key)) return;
    add(key, file);
    const at = keys.indexOf(key);
    if (at >= 0) keys.splice(at, 1);
    keys.push(key);
    while (keys.length > GLB_CACHE_MAX) THREE.Cache.remove(keys.shift()!);
  };
  THREE.Cache.enabled = true;
}

export function createGltfLoader(): GLTFLoader {
  setupGlbCache();
  draco ??= new DRACOLoader().setDecoderPath("/draco/gltf/");
  return new GLTFLoader().setDRACOLoader(draco);
}
