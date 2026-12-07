import * as THREE from "three";
import { buildTrack } from "../render/buildings/track";
import { buildGarage } from "../render/buildings/garage";
import { buildUpgrades } from "../render/buildings/upgrades";
import { buildCrates } from "../render/buildings/crates";
import type { BuiltBuilding, Track } from "../render/buildings/types";
import { BUILDINGS } from "../core/lobby-layout";
import { toonifyWorld, refreshToonStyle } from "../render/toon";
import { PAPER } from "../render/paper-material";

const WIDTH = 1024;
const HEIGHT = 720;
const requested = new URLSearchParams(location.search).get("building") ?? "track";
// the lobby's own colours (BUILDINGS): the paper materials mute them exactly as in the game
const lobbyColor = (kind: string) => BUILDINGS.find((b) => b.kind === kind)!.color;
const definitions: Record<string, { color: number; time: number; build: (color: number, track: Track) => BuiltBuilding }> = {
  track: { color: lobbyColor("track"), time: 2.7, build: buildTrack },
  garage: { color: lobbyColor("garage"), time: 1.2, build: buildGarage },
  upgrades: { color: lobbyColor("upgrades"), time: 0.5, build: buildUpgrades },
  crates: { color: lobbyColor("crates"), time: 1.6, build: buildCrates },
};
const definition = definitions[requested];
if (!definition) throw new Error(`Unknown building: ${requested}`);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-28.45, 28.45, 20, -20, 0.1, 200);
camera.position.set(38, 30, 42);
camera.lookAt(0, 10, 0);

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setPixelRatio(1);
renderer.setClearColor(0x000000, 0);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.append(renderer.domElement);

const resources: Array<{ dispose(): void }> = [];
const track: Track = (resource) => { resources.push(resource); return resource; };
const building = definition.build(definition.color, track);
const bounds = new THREE.Box3().setFromObject(building.group);
const center = bounds.getCenter(new THREE.Vector3());
building.group.position.set(-center.x, -bounds.min.y, -center.z);
building.group.traverse((object) => {
  if (object instanceof THREE.Mesh) { object.castShadow = true; object.receiveShadow = true; }
});
// the game's paper look: the same toonifyWorld options as the lobby, then the paper style swap
toonifyWorld(building.group, { outlineWidth: 0.28, outlineMinSize: 2.5, paperLift: true });
refreshToonStyle();
scene.add(building.group);

// warm paper studio light: cream sky / ink-brown bounce, kraft key, cream rim
scene.add(new THREE.HemisphereLight(0xede5d0, 0x4f473d, 2.1));
const key = new THREE.DirectionalLight(0x7a6235, 4.2);
key.position.set(-28, 42, 30);
key.castShadow = true;
scene.add(key);
const rim = new THREE.DirectionalLight(0xede5d0, 3.3);
rim.position.set(34, 24, -26);
scene.add(rim);

const contactShadowCanvas = document.createElement("canvas");
contactShadowCanvas.width = 256;
contactShadowCanvas.height = 256;
const contactShadowContext = contactShadowCanvas.getContext("2d");
if (!contactShadowContext) throw new Error("Could not create contact shadow canvas context.");
const contactShadowGradient = contactShadowContext.createRadialGradient(128, 128, 0, 128, 128, 128);
contactShadowGradient.addColorStop(0, "rgba(42, 37, 32, 0.26)");
contactShadowGradient.addColorStop(0.38, "rgba(42, 37, 32, 0.16)");
contactShadowGradient.addColorStop(0.68, "rgba(42, 37, 32, 0.07)");
contactShadowGradient.addColorStop(1, "rgba(42, 37, 32, 0)");
contactShadowContext.fillStyle = contactShadowGradient;
contactShadowContext.fillRect(0, 0, 256, 256);
const contactShadowTexture = new THREE.CanvasTexture(contactShadowCanvas);
const contactShadowMaterial = new THREE.MeshBasicMaterial({
  map: contactShadowTexture,
  transparent: true,
  depthWrite: false,
});
const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(42, 20), contactShadowMaterial);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = 0.03;
contactShadow.renderOrder = -2;
scene.add(contactShadow);

const shadow = new THREE.Mesh(new THREE.PlaneGeometry(42, 32), new THREE.ShadowMaterial({ color: 0x2a2520, opacity: 0.42 }));
shadow.rotation.x = -Math.PI / 2;
shadow.receiveShadow = true;
scene.add(shadow);

building.animate?.(definition.time);
renderer.render(scene, camera);

// Paper ink. The game's EdgeOutlinePass reads a perspective depth and writes an opaque frame, so the
// landing renders draw the same idea (depth silhouettes + normal creases, warm ink) as an overlay
// on the transparent frame. The shadow planes stay out of the prepass so they never get a border.
const inkTarget = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { depthTexture: new THREE.DepthTexture(WIDTH, HEIGHT) });
contactShadow.visible = false;
shadow.visible = false;
scene.overrideMaterial = new THREE.MeshNormalMaterial();
renderer.setRenderTarget(inkTarget);
renderer.setClearColor(0x000000, 0);
renderer.clear();
renderer.render(scene, camera);
renderer.setRenderTarget(null);
scene.overrideMaterial = null;
const ink = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: {
    tNormal: { value: inkTarget.texture },
    tDepth: { value: inkTarget.depthTexture },
    texel: { value: new THREE.Vector2(3 / WIDTH, 3 / HEIGHT) }, // ~1 px at the landing card size
    near: { value: camera.near },
    far: { value: camera.far },
    // raw sRGB values: a ShaderMaterial writes them to the canvas unconverted
    ink: { value: new THREE.Color().setStyle(PAPER.ink, THREE.LinearSRGBColorSpace) },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragmentShader: /* glsl */`
    #include <packing>
    varying vec2 vUv;
    uniform sampler2D tNormal; uniform sampler2D tDepth;
    uniform vec2 texel; uniform float near; uniform float far; uniform vec3 ink;
    float z(vec2 uv){ return -orthographicDepthToViewZ(texture2D(tDepth, uv).x, near, far); }
    vec3 n(vec2 uv){ vec4 t = texture2D(tNormal, uv); return t.a > 0.5 ? t.xyz * 2.0 - 1.0 : vec3(0.0); }
    void main(){
      vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
      float zC = z(vUv);
      float dz = max(max(abs(z(vUv + dx) - zC), abs(z(vUv - dx) - zC)), max(abs(z(vUv + dy) - zC), abs(z(vUv - dy) - zC)));
      vec3 nC = n(vUv);
      float dn = max(max(distance(n(vUv + dx), nC), distance(n(vUv - dx), nC)), max(distance(n(vUv + dy), nC), distance(n(vUv - dy), nC)));
      float edge = max(step(0.8, dz), step(0.5, dn));
      gl_FragColor = vec4(ink, edge);
    }
  `,
  transparent: true,
  depthTest: false,
  depthWrite: false,
}));
const inkScene = new THREE.Scene();
ink.frustumCulled = false;
inkScene.add(ink);
renderer.autoClear = false;
renderer.render(inkScene, camera);
document.documentElement.dataset.ready = "true";
