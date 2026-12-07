import * as THREE from "three";
import type { BuiltBuilding, Track } from "./types";
import { mutedHex, paperSolid } from "../paper-material";
import { paperPileGeo, paperPileMats } from "../paper-pickups";
import { isPaperStyle } from "../toon";

/** Junkyard: stacked crushed cars, a loose scrap heap, and a swaying magnet crane over the pile.
 *  Front (+Z) is the open yard gate. Coming soon — no interaction, just the look + a hazard beacon.
 *  PaperWheels: in the paper style it's the PAPER MILL — the wrecks are tied paper bales, the heap is
 *  crumpled paper, two big paper rolls (one unrolling) sit by the gate. */
export function buildScrapyard(color: number, track: Track): BuiltBuilding {
  // ---- shared materials (create once, reuse across meshes) ----
  const body: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({
      color: 0x1a0f0a,
      emissive: color,
      emissiveIntensity: 0.16,
      metalness: 0.4,
      roughness: 0.6,
    }),
  );
  const darkTrim: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x0f0a08, metalness: 0.5, roughness: 0.55 }),
  );
  const neon: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5 }),
  );
  const metal: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.45 }),
  );
  const darkMetal: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x2a2622, metalness: 0.75, roughness: 0.5 }),
  );
  // Crushed-car hulks: dull faded automotive paints with a faint rust self-glow so the wrecks read
  // against the near-black lot instead of collapsing into dark voids.
  const carMats: THREE.MeshStandardMaterial[] = [
    track(new THREE.MeshStandardMaterial({ color: 0x6b2f2a, emissive: color, emissiveIntensity: 0.12, metalness: 0.5, roughness: 0.6 })),
    track(new THREE.MeshStandardMaterial({ color: 0x2f4a5c, emissive: color, emissiveIntensity: 0.1, metalness: 0.5, roughness: 0.6 })),
    track(new THREE.MeshStandardMaterial({ color: 0x5c4a2a, emissive: color, emissiveIntensity: 0.1, metalness: 0.5, roughness: 0.6 })),
    track(new THREE.MeshStandardMaterial({ color: 0x3d4038, emissive: color, emissiveIntensity: 0.12, metalness: 0.5, roughness: 0.6 })),
  ];

  const group = new THREE.Group();

  // `paperColor` only applies while paper is live; classic/toon keep the neon junkyard
  const WALL = "#C9BFA8", RIB = "#A89C84", STEEL = "#6B6358", BRACE = "#A39686", TWINE = "#7A6235";
  const BALES = ["#EDE6D6", "#BFA77A", "#D6D0C2", "#C9B48A"]; // white stock, kraft, newsprint, manila
  const ribbon = mutedHex(color);
  const paper = <T extends THREE.Object3D>(o: T, c: string): T => { o.userData.paperColor = c; return o; };

  const HALF_X = 14;
  const HALF_Z = 8;
  const WALL_H = 10;
  const WALL_T = 0.6;

  // ---- floor slab ----
  const floorGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(28, 0.1, 16));
  const floor = paper(new THREE.Mesh(floorGeo, darkTrim), "#D9CDB2");
  floor.position.set(0, 0.05, 0);
  group.add(floor);

  // ---- back corrugated shed wall (−Z) ----
  const backWallGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(28, WALL_H, WALL_T));
  const backWall = paper(new THREE.Mesh(backWallGeo, body), WALL);
  backWall.position.set(0, WALL_H / 2, -HALF_Z + WALL_T / 2);
  group.add(backWall);

  // corrugation ribs down the back wall (dark grooves on the faintly-lit shed)
  const wallRibGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.25, WALL_H - 1, 0.12));
  for (let rx = -12; rx <= 12; rx += 2.4) {
    const rib = paper(new THREE.Mesh(wallRibGeo, darkTrim), RIB);
    rib.position.set(rx, WALL_H / 2, -HALF_Z + WALL_T + 0.08);
    group.add(rib);
  }

  // ---- partial side wall (+X only — the −X side stays open to the yard) ----
  const sideWallGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(WALL_T, WALL_H, 16));
  const sideWallPX = paper(new THREE.Mesh(sideWallGeo, body), WALL);
  sideWallPX.position.set(HALF_X - WALL_T / 2, WALL_H / 2, 0);
  group.add(sideWallPX);

  // roofline neon strip along the back wall top edge — reads as a shed silhouette at night
  const backStripGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(27.6, 0.15, 0.2));
  const backStrip = paper(new THREE.Mesh(backStripGeo, neon), TWINE);
  backStrip.position.set(0, WALL_H, -HALF_Z + WALL_T);
  group.add(backStrip);

  // ---- crushed-car hulks: flattened boxes with a neon trim edge, stacked into two haphazard piles ----
  const carGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(5, 1.7, 3));
  const carTrimGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(5.05, 0.1, 0.1));
  let carN = 0;
  function placeCar(cx: number, cy: number, cz: number, yaw: number): void {
    const car = paper(new THREE.Mesh(carGeo, carMats[carN % carMats.length]), BALES[carN % BALES.length]);
    carN++;
    car.position.set(cx, cy, cz);
    car.rotation.y = yaw;
    group.add(car);
    // faint neon rim along the +Z bottom edge so the wreck's silhouette catches the eye
    const trim = paper(new THREE.Mesh(carTrimGeo, neon), TWINE); // the bale's twine
    trim.position.set(cx, cy - 0.82, cz + 1.55);
    trim.rotation.y = yaw;
    group.add(trim);
  }
  // stack toward −X (deep in the yard)
  placeCar(-8, 0.95, -3, 0.16);
  placeCar(-8.4, 2.7, -3.3, -0.22);
  placeCar(-7.7, 4.45, -3, 0.1);
  // stack under the crane (toward +X, front-of-centre — looks freshly dropped)
  placeCar(3, 0.95, -3.5, -0.12);
  placeCar(3.4, 2.7, -3, 0.28);

  // ---- loose scrap heap near front-centre: a cluster of small tilted chunks + a couple of cones ----
  const chunkGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(1.3, 1.3, 1.3));
  const scrapChunks: Array<[number, number, number, number, number]> = [
    // x, y, z, yaw, pitch
    [-2.4, 0.7, 3.2, 0.5, 0.3],
    [-1.2, 0.6, 4.0, 1.1, -0.2],
    [-3.0, 0.6, 4.2, 0.2, 0.4],
    [-1.8, 1.5, 3.6, 0.8, 0.6],
  ];
  for (const [cx, cy, cz, yaw, pitch] of scrapChunks) {
    const chunk = paper(new THREE.Mesh(chunkGeo, carN % 2 ? metal : darkMetal), carN % 2 ? "#EFE8D8" : "#CBBE9F");
    carN++;
    chunk.position.set(cx, cy, cz);
    chunk.rotation.set(pitch, yaw, pitch * 0.5);
    group.add(chunk);
  }
  const coneGeo: THREE.ConeGeometry = track(new THREE.ConeGeometry(1.1, 2.2, 6));
  const cone = paper(new THREE.Mesh(coneGeo, darkMetal), "#E4D9C2");
  cone.position.set(-4.2, 1.1, 3.6);
  cone.rotation.z = 0.25;
  group.add(cone);

  // ---- magnet crane over the fresh pile ----
  const CRANE_X = 3;
  const postGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.6, 12, 0.6));
  const postPX = paper(new THREE.Mesh(postGeo, darkMetal), STEEL);
  postPX.position.set(11, 6, -2);
  group.add(postPX);
  const postNX = paper(new THREE.Mesh(postGeo, darkMetal), STEEL);
  postNX.position.set(-11, 6, -2);
  group.add(postNX);

  // diagonal cross-brace on each post for an industrial-truss look
  const braceGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.15, 6.5, 0.15));
  const bracePX = paper(new THREE.Mesh(braceGeo, metal), BRACE);
  bracePX.rotation.z = Math.PI / 5;
  bracePX.position.set(11, 8.5, -2);
  group.add(bracePX);
  const braceNX = paper(new THREE.Mesh(braceGeo, metal), BRACE);
  braceNX.rotation.z = -Math.PI / 5;
  braceNX.position.set(-11, 8.5, -2);
  group.add(braceNX);

  const beamGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(22.6, 0.8, 0.8));
  const beam = paper(new THREE.Mesh(beamGeo, darkMetal), STEEL);
  beam.position.set(0, 12, -2);
  group.add(beam);

  // beam-edge neon strip so the crane silhouette reads at night
  const beamStripGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(22.6, 0.1, 0.1));
  const beamStrip = paper(new THREE.Mesh(beamStripGeo, neon), ribbon);
  beamStrip.position.set(0, 12.42, -2);
  group.add(beamStrip);

  // hanging electromagnet — a group pivoting at the beam so animate() can swing it like a pendulum
  const magnetArm = new THREE.Group();
  magnetArm.position.set(CRANE_X, 12, -2);
  group.add(magnetArm);

  const cableGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(0.07, 0.07, 4, 8));
  const cable = paper(new THREE.Mesh(cableGeo, darkMetal), "#2A2520");
  cable.position.set(0, -2, 0);
  magnetArm.add(cable);

  // the magnet disc: a squat cylinder with a bright neon rim under it
  const magnetGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(1.7, 1.9, 1.1, 20));
  const magnet = paper(new THREE.Mesh(magnetGeo, darkMetal), STEEL);
  magnet.position.set(0, -4.6, 0);
  magnetArm.add(magnet);
  const magnetRimGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(1.95, 1.95, 0.25, 20));
  const magnetRim = paper(new THREE.Mesh(magnetRimGeo, neon), ribbon);
  magnetRim.position.set(0, -5.15, 0);
  magnetArm.add(magnetRim);

  // ---- hazard stripes on the ground near the front, alternating neon / darkTrim ----
  const stripeGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(3, 0.06, 0.7));
  const stripeCount = 7;
  for (let i = 0; i < stripeCount; i++) {
    const mat = i % 2 === 0 ? neon : darkTrim;
    const stripe = paper(new THREE.Mesh(stripeGeo, mat), i % 2 === 0 ? "#D9A441" : "#2A2520");
    stripe.rotation.y = Math.PI / 5;
    stripe.position.set(-7.2 + i * 2.4, 0.06, HALF_Z - 1.2);
    group.add(stripe);
  }

  // ---- slow-blinking hazard beacon on a pole by the front-corner gatepost ----
  const beaconMat: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xffb020, emissiveIntensity: 1.6 }),
  );
  const poleGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.25, 5, 0.25));
  const pole = paper(new THREE.Mesh(poleGeo, darkMetal), STEEL);
  pole.position.set(-11.5, 2.5, HALF_Z - 0.5);
  group.add(pole);
  const beaconGeo: THREE.SphereGeometry = track(new THREE.SphereGeometry(0.5, 12, 10));
  const beacon = paper(new THREE.Mesh(beaconGeo, beaconMat), "#D9A441");
  beacon.position.set(-11.5, 5.2, HALF_Z - 0.5);
  group.add(beacon);

  // ---- paper-only props (hidden in classic/toon): two paper rolls by the gate, one unrolling a sheet
  // across the yard, and a heap of crumpled paper by the bales. Already paper materials, so toonify
  // leaves them as they are.
  const paperOnly = new THREE.Group();
  group.add(paperOnly);
  const rollSide = track(paperSolid("#F1EADB"));
  const rollEnd = track(paperSolid("#E2D7C0"));
  const rollCore = track(paperSolid(TWINE));
  const rollGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(1.5, 1.5, 4.2, 28));
  const coreGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(0.42, 0.42, 4.3, 16));
  const rolls: Array<[number, number, number]> = [[7.2, 1.5, 3.4], [9.4, 1.5, 0.2]]; // x, y, z (lying along x)
  for (const [rx, ry, rz] of rolls) {
    const roll = new THREE.Mesh(rollGeo, [rollSide, rollEnd, rollEnd]);
    roll.rotation.z = Math.PI / 2;
    roll.position.set(rx, ry, rz);
    paperOnly.add(roll);
    const core = new THREE.Mesh(coreGeo, rollCore);
    core.rotation.z = Math.PI / 2;
    core.position.set(rx, ry, rz);
    paperOnly.add(core);
  }
  // the first roll's sheet runs off its front and lies flat toward the gate
  const sheetMat = track(paperSolid("#F1EADB", { side: THREE.DoubleSide }));
  const sheetGeo: THREE.PlaneGeometry = track(new THREE.PlaneGeometry(3.8, 3.4));
  const sheet = new THREE.Mesh(sheetGeo, sheetMat);
  sheet.rotation.x = -Math.PI / 2;
  sheet.position.set(7.2, 0.13, 3.4 + 1.5 + 1.7);
  paperOnly.add(sheet);
  // crumpled paper heap (the road pickup's wad, scaled up) where the loose scrap sits in the junkyard
  const heapGeo = track(paperPileGeo(1));
  const heapMats = paperPileMats().map((m) => track(m));
  const heaps: Array<[number, number, number, number]> = [[-2.3, 0.9, 3.7, 3.2], [-4.1, 0.6, 4.4, 2.2]]; // x, y, z, scale
  for (const [hx, hy, hz, hs] of heaps) {
    const heap = new THREE.Mesh(heapGeo, heapMats);
    heap.position.set(hx, hy, hz);
    heap.scale.setScalar(hs);
    heap.rotation.y = hx;
    paperOnly.add(heap);
  }
  // the junkyard's loose scrap chunks + cone give way to the heap in paper
  const junkOnly = group.children.filter((o) => (o as THREE.Mesh).geometry === chunkGeo || o === cone);

  // ---- animation: swing the magnet, pulse the roofline neon, blink the beacon ----
  const animate = (t: number): void => {
    const p = isPaperStyle();
    paperOnly.visible = p;
    for (const o of junkOnly) o.visible = !p;
    magnetArm.rotation.z = Math.sin(t * 0.8) * 0.13;        // gentle pendulum over the pile
    magnetArm.rotation.x = Math.cos(t * 0.55) * 0.05;
    neon.emissiveIntensity = 1.5 + 0.35 * Math.sin(t * 1.6); // shed/crane neon breathes
    beaconMat.emissiveIntensity = 0.5 + 1.6 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.2), 6); // sharp blink
  };

  return { group, signY: 15, frontZ: HALF_Z, animate };
}
