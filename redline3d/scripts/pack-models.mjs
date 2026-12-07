// pack-models.mjs — the last pass on every GLB in public/models: thin the heavy body meshes, drop
// unused data, then Draco-compress the geometry (the garage/lobby load fix).
//
//   node scripts/pack-models.mjs                   # all models, in place
//   node scripts/pack-models.mjs --model ramen     # one model
//   node scripts/pack-models.mjs --out /tmp/x      # write elsewhere (QA before swap)
//
// Per model:
//   1. simplify — only body primitives over SIMPLIFY_MIN_TRIS, never anything under a wheel rig
//      node (wheel_N / extras.perpsWheel — wheel QA needs those verts and pivots), never skinned
//      ones; error-bounded (SIMPLIFY_ERROR of the mesh size), so it stops before the shape changes.
//      Runs once per file: a packed GLB carries asset.extras.perpsPacked and is not thinned again.
//   2. dedup + prune — shared copies merged, unused nodes/materials/textures/attributes dropped.
//   3. Draco (edgebreaker) — geometry is ~90% of the bytes; decoded back to plain floats in a worker
//      by the DRACOLoader in src/render/gltf-loader.ts, so node transforms, names and the wheel
//      extras stay exactly as they were.
//
// Run after scripts/compress-models.mjs (texture resize + first simplify from the pristine GLBs).
import { readdirSync, statSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dedup, draco, prune, simplifyPrimitive, weldPrimitive } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import { createIO } from "./gltf-io.mjs";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = resolve(SCRIPTS, "../public/models");
const SIMPLIFY_MIN_TRIS = 20_000; // smaller primitives are cheap already
const SIMPLIFY_RATIO = 0.12;      // target; the error bound below usually stops it first
const SIMPLIFY_ERROR = 0.0006;    // max deviation, as a fraction of the mesh size

const args = process.argv.slice(2);
const argOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const only = argOf("--model");
const outDir = argOf("--out") ?? MODELS_DIR;
mkdirSync(outDir, { recursive: true });

const models = only ? [`${only}.glb`] : readdirSync(MODELS_DIR).filter((f) => f.endsWith(".glb"));

await MeshoptSimplifier.ready;
const io = await createIO();

const mb = (p) => statSync(p).size / 1e6;
const trisOf = (prim) => (prim.getIndices()?.getCount() ?? prim.getAttribute("POSITION").getCount()) / 3;
const isWheelNode = (n) => /^wheel_\d+$/.test(n.getName()) || !!n.getExtras()?.perpsWheel;

/** every mesh hanging under a wheel rig node (the wheel itself or any child) */
function wheelMeshes(root) {
  const out = new Set();
  const walk = (n, inWheel) => {
    const w = inWheel || isWheelNode(n);
    if (w && n.getMesh()) out.add(n.getMesh());
    n.listChildren().forEach((c) => walk(c, w));
  };
  root.listScenes().forEach((s) => s.listChildren().forEach((n) => walk(n, false)));
  return out;
}

const t0 = Date.now();
let totalBefore = 0, totalAfter = 0;
for (const f of models) {
  const src = join(MODELS_DIR, f);
  const before = mb(src);
  const doc = await io.read(src);
  const root = doc.getRoot();
  const asset = root.getAsset();
  const packed = !!asset.extras?.perpsPacked;

  let trisIn = 0, trisOut = 0;
  root.listMeshes().forEach((m) => m.listPrimitives().forEach((p) => { trisIn += trisOf(p); }));
  if (!packed) {
    const wheels = wheelMeshes(root);
    for (const mesh of root.listMeshes()) {
      if (wheels.has(mesh)) continue;
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4 /* TRIANGLES */ || prim.getAttribute("JOINTS_0") || prim.listTargets().length) continue;
        if (trisOf(prim) < SIMPLIFY_MIN_TRIS) continue;
        weldPrimitive(prim, {});
        simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio: SIMPLIFY_RATIO, error: SIMPLIFY_ERROR });
      }
    }
  }
  root.listMeshes().forEach((m) => m.listPrimitives().forEach((p) => { trisOut += trisOf(p); }));

  await doc.transform(
    dedup(),
    prune({ keepAttributes: false, keepExtras: true, keepLeaves: true }),
    draco({ method: "edgebreaker" }),
  );
  asset.extras = { ...(asset.extras ?? {}), perpsPacked: 1 }; // getAsset() is the live object

  const dst = join(outDir, f);
  await io.write(dst, doc);
  totalBefore += before; totalAfter += mb(dst);
  console.log(`${f.padEnd(20)} ${before.toFixed(1).padStart(6)}MB → ${mb(dst).toFixed(1).padStart(5)}MB  tris ${String(trisIn).padStart(7)} → ${String(trisOut).padStart(7)}${packed ? "  (already thinned)" : ""}`);
}
console.log(`\n${models.length} models: ${totalBefore.toFixed(1)}MB → ${totalAfter.toFixed(1)}MB in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${outDir}`);
