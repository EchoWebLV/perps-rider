import * as THREE from "three";
import type { BuiltBuilding, Track } from "./types";
import { mutedHex } from "../paper-material";
import { isPaperStyle } from "../toon";

/** Shipping-container yard with a hero loot crate and a gantry crane. Front (+Z) is the yard opening. */
export function buildCrates(color: number, track: Track): BuiltBuilding {
  // ---- shared materials (create once, reuse across meshes) ----
  const body: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({
      color: 0x120a28,
      emissive: color,
      emissiveIntensity: 0.16,
      metalness: 0.4,
      roughness: 0.55,
    }),
  );
  const darkTrim: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x0a0820, metalness: 0.5, roughness: 0.5 }),
  );
  const neon: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5 }),
  );
  const metal: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0xaab2bd, metalness: 0.9, roughness: 0.4 }),
  );
  const darkMetal: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x222233, metalness: 0.7, roughness: 0.5 }),
  );
  // Shipping-container bodies: two mid-tone steel-violet shades (with a faint self-glow) so the
  // stacked boxes actually read against the near-black lot instead of collapsing into dark voids.
  const containerA: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x33264d, emissive: color, emissiveIntensity: 0.12, metalness: 0.5, roughness: 0.5 }),
  );
  const containerB: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color: 0x4a3663, emissive: color, emissiveIntensity: 0.12, metalness: 0.5, roughness: 0.5 }),
  );
  // dedicated seam material for the hero crate so its pulse can be tuned independent of `neon`
  const seam: THREE.MeshStandardMaterial = track(
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.5 }),
  );

  const group = new THREE.Group();

  // PaperWheels: in the paper style the yard is cardboard — kraft boxes with packing tape, a
  // gift-wrapped hero crate (ribbons in the shop colour), hazard tape on the ground, a card crane.
  // `paperColor` only applies while paper is live; classic/toon keep the neon yard.
  const BOX_A = "#B9925A", BOX_B = "#A7834D", FLAP = "#8A6A3A", TAPE = "#DCC8A0", WALL = "#CDB892";
  const ribbon = mutedHex(color);
  const paper = <T extends THREE.Object3D>(o: T, c: string): T => { o.userData.paperColor = c; return o; };

  const HALF_X = 13;
  const HALF_Z = 9;
  const WALL_H = 11;
  const WALL_T = 0.6;

  // ---- floor slab ----
  const floorGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(26, 0.1, 18));
  const floor = paper(new THREE.Mesh(floorGeo, darkTrim), "#D9CDB2");
  floor.position.set(0, 0.05, 0);
  group.add(floor);

  // ---- back warehouse wall (−Z) ----
  const backWallGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(26, WALL_H, WALL_T));
  const backWall = paper(new THREE.Mesh(backWallGeo, body), WALL);
  backWall.position.set(0, WALL_H / 2, -HALF_Z + WALL_T / 2);
  group.add(backWall);

  // ---- partial side wall (+X only — the −X side stays open to the yard) ----
  const sideWallGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(WALL_T, WALL_H, 18));
  const sideWallPX = paper(new THREE.Mesh(sideWallGeo, body), WALL);
  sideWallPX.position.set(HALF_X - WALL_T / 2, WALL_H / 2, 0);
  group.add(sideWallPX);

  // roofline neon strip along the back wall top edge, reads as a warehouse silhouette
  const backStripGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(25.6, 0.15, 0.2));
  const backStrip = paper(new THREE.Mesh(backStripGeo, neon), FLAP);
  backStrip.position.set(0, WALL_H, -HALF_Z + WALL_T);
  group.add(backStrip);

  // ---- shared container geometries ----
  const containerGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(6, 4, 4));
  const ribGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.08, 3.6, 0.3));
  const trimEdgeGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(6.05, 0.12, 0.12));

  /** Places one container box with corrugation ribs + a neon trim edge along its +Z face. */
  function placeContainer(cx: number, cy: number, cz: number, mat: THREE.MeshStandardMaterial): void {
    const box = paper(new THREE.Mesh(containerGeo, mat), mat === containerA ? BOX_A : BOX_B);
    box.position.set(cx, cy, cz);
    group.add(box);

    // a couple of thin vertical corrugation ribs on the +Z face (dark grooves on the lit box)
    const ribOffsets = [-1.6, 1.6];
    for (const rx of ribOffsets) {
      const rib = paper(new THREE.Mesh(ribGeo, darkTrim), FLAP);
      rib.position.set(cx + rx, cy, cz + 2.02);
      group.add(rib);
    }

    // neon trim edge along the bottom of the +Z face
    const trim = paper(new THREE.Mesh(trimEdgeGeo, neon), TAPE);
    trim.position.set(cx, cy - 1.94, cz + 2.05);
    group.add(trim);
  }

  // ---- container pile 1: two on the ground + one stacked on top, toward −X ----
  placeContainer(-8, 2, -3, containerA);
  placeContainer(-8, 2, 2, containerB);
  placeContainer(-8, 6, -0.5, containerB);

  // ---- container pile 2: two on the ground + one stacked on top, toward +X (under the crane beam) ----
  placeContainer(4, 2, -4, containerB);
  placeContainer(4, 2, 0.5, containerA);
  placeContainer(4, 6, -1.75, containerA);

  // ---- hero loot crate, near front-center — one group so it can hover + spin as a unit ----
  const heroCx = 0;
  const heroCy = 2;
  const heroCz = 5;
  const heroSize = 4;
  const hero = new THREE.Group();
  hero.position.set(heroCx, heroCy, heroCz);
  group.add(hero);

  const heroCrateGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(heroSize, heroSize, heroSize));
  const heroCrate = paper(new THREE.Mesh(heroCrateGeo, body), "#C29B5F");
  hero.add(heroCrate);

  // cross-straps: thin neon boxes forming an X across the +Z face
  const strapLen = Math.SQRT2 * heroSize + 0.2;
  const strapGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.3, strapLen, 0.15));
  const strapZ = heroSize / 2 + 0.08;
  const strapA = paper(new THREE.Mesh(strapGeo, neon), ribbon);
  strapA.rotation.z = Math.PI / 4;
  strapA.position.set(0, 0, strapZ);
  hero.add(strapA);
  const strapB = paper(new THREE.Mesh(strapGeo, neon), ribbon);
  strapB.rotation.z = -Math.PI / 4;
  strapB.position.set(0, 0, strapZ);
  hero.add(strapB);

  // bands over the top of the crate, running +X/−Z to +X/+Z (front-to-back over the roofline)
  const topBandGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.3, 0.15, heroSize + 0.2));
  const topBandOffsets = [-1.2, 1.2];
  for (const ox of topBandOffsets) {
    const band = paper(new THREE.Mesh(topBandGeo, neon), ribbon);
    band.position.set(ox, heroSize / 2 + 0.08, 0);
    hero.add(band);
  }

  // glowing neon seam line around the crate's middle (four edge boxes forming a ring)
  const seamHGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(heroSize + 0.1, 0.2, 0.2));
  const seamVGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.2, 0.2, heroSize + 0.1));
  const seamFront = paper(new THREE.Mesh(seamHGeo, seam), TAPE);
  seamFront.position.set(0, 0, heroSize / 2);
  hero.add(seamFront);
  const seamBack = paper(new THREE.Mesh(seamHGeo, seam), TAPE);
  seamBack.position.set(0, 0, -heroSize / 2);
  hero.add(seamBack);
  const seamLeft = paper(new THREE.Mesh(seamVGeo, seam), TAPE);
  seamLeft.position.set(-heroSize / 2, 0, 0);
  hero.add(seamLeft);
  const seamRight = paper(new THREE.Mesh(seamVGeo, seam), TAPE);
  seamRight.position.set(heroSize / 2, 0, 0);
  hero.add(seamRight);

  // vertical light beam rising off the crate — the "there's loot here" column
  const beamUpMat: THREE.MeshBasicMaterial = track(
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.14,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }),
  );
  const beamUpGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(0.8, 1.5, 12, 14, 1, true));
  const beamUp = new THREE.Mesh(beamUpGeo, beamUpMat);
  beamUp.position.set(0, heroSize / 2 + 6, 0);
  hero.add(beamUp);

  // ---- gantry crane over the yard ----
  const postGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.6, 12, 0.6));
  const postPX = paper(new THREE.Mesh(postGeo, darkMetal), "#6B6358");
  postPX.position.set(10, 6, -1);
  group.add(postPX);
  const postNX = paper(new THREE.Mesh(postGeo, darkMetal), "#6B6358");
  postNX.position.set(-10, 6, -1);
  group.add(postNX);

  // diagonal cross-brace on each post for an industrial-truss look
  const braceGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.15, 6.5, 0.15));
  const bracePX = paper(new THREE.Mesh(braceGeo, metal), "#A39686");
  bracePX.rotation.z = Math.PI / 5;
  bracePX.position.set(10, 8.5, -1);
  group.add(bracePX);
  const braceNX = paper(new THREE.Mesh(braceGeo, metal), "#A39686");
  braceNX.rotation.z = -Math.PI / 5;
  braceNX.position.set(-10, 8.5, -1);
  group.add(braceNX);

  const beamGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(20.6, 0.8, 0.8));
  const beam = paper(new THREE.Mesh(beamGeo, darkMetal), "#6B6358");
  beam.position.set(0, 12, -1);
  group.add(beam);

  // beam-edge neon strip so the crane silhouette reads at night
  const beamStripGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(20.6, 0.1, 0.1));
  const beamStrip = paper(new THREE.Mesh(beamStripGeo, neon), ribbon);
  beamStrip.position.set(0, 12.42, -1);
  group.add(beamStrip);

  // hanging hook: a group so it can be bobbed as one unit in animate()
  const hookGroup = new THREE.Group();
  hookGroup.position.set(0, 0, -1);
  group.add(hookGroup);

  const cableGeo: THREE.CylinderGeometry = track(new THREE.CylinderGeometry(0.06, 0.06, 4.5, 8));
  const cable = paper(new THREE.Mesh(cableGeo, darkMetal), "#2A2520");
  cable.position.set(0, 9.35, 0);
  hookGroup.add(cable);

  const hookTipGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(0.4, 0.4, 0.4));
  const hookTip = paper(new THREE.Mesh(hookTipGeo, neon), ribbon);
  hookTip.position.set(0, 6.9, 0);
  hookGroup.add(hookTip);

  // ---- hazard stripes on the ground near the front, alternating neon / darkTrim ----
  const stripeGeo: THREE.BoxGeometry = track(new THREE.BoxGeometry(3, 0.06, 0.7));
  const stripeCount = 5;
  for (let i = 0; i < stripeCount; i++) {
    const mat = i % 2 === 0 ? neon : darkTrim;
    const stripe = paper(new THREE.Mesh(stripeGeo, mat), i % 2 === 0 ? "#D9A441" : "#2A2520");
    stripe.rotation.y = Math.PI / 5;
    stripe.position.set(-4.8 + i * 2.4, 0.06, HALF_Z - 1.2);
    group.add(stripe);
  }

  // ---- animation: bob the crane hook, levitate + spin the hero crate, pulse its seam + beam ----
  const seamMat = seam;
  const hookBaseY = hookGroup.position.y;
  const animate = (t: number): void => {
    hookGroup.position.y = hookBaseY + Math.sin(t * 1.1) * 0.6;
    seamMat.emissiveIntensity = 1.5 + 0.9 * Math.sin(t * 2.4);
    hero.position.y = heroCy + 0.9 + 0.4 * Math.sin(t * 1.2); // hovers clear of the ground
    hero.rotation.y = t * 0.5;
    beamUpMat.opacity = 0.12 + 0.07 * Math.sin(t * 2.4);
    beamUp.visible = !isPaperStyle(); // paper doesn't glow: no loot light column over the gift box
  };

  return { group, signY: 15, frontZ: 9, animate };
}
