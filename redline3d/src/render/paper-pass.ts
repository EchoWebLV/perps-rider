import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { paperGrainTexture } from "./paper-material";
import { pNum } from "../config/visual-presets";

// PaperCars screen pass: one full-screen shader over the finished (inked) frame that lays the paper
// sheet's fibre over everything — sky, fog and UI-less 3D alike — plus a soft warm vignette, so the
// whole view reads as one printed page. Runs in the linear buffer before OutputPass. Cheap: one
// texture fetch + a little math per pixel, no extra scene render. Enabled only in the paper style.
export class PaperPass extends Pass {
  private fsQuad: FullScreenQuad;
  private material: THREE.ShaderMaterial;

  constructor() {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tGrain: { value: paperGrainTexture() },
        resolution: { value: new THREE.Vector2(1, 1) },
        uGrain: { value: pNum("paper", "screenGrain", 0.06) },
        uVignette: { value: pNum("paper", "vignette", 0.22) },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform sampler2D tGrain;
        uniform vec2 resolution;
        uniform float uGrain;
        uniform float uVignette;
        void main(){
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          // fibre at ~1 texel per 1.5 px, fixed to the screen (the sheet doesn't move with the world)
          float g = texture2D(tGrain, vUv * resolution / 384.0).r;
          c *= 1.0 + (g - 0.82) * uGrain * 2.0;
          // warm vignette: darken toward the corners with a slight kraft tint
          vec2 d = vUv - 0.5;
          float v = smoothstep(0.35, 0.85, length(d * vec2(1.0, 0.85)) * 1.25);
          c = mix(c, c * vec3(0.80, 0.74, 0.64), v * uVignette);
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  get grain(): number { return this.material.uniforms.uGrain.value; }
  set grain(v: number) { this.material.uniforms.uGrain.value = v; }
  get vignette(): number { return this.material.uniforms.uVignette.value; }
  set vignette(v: number) { this.material.uniforms.uVignette.value = v; }

  setSize(width: number, height: number): void {
    this.material.uniforms.resolution.value.set(width, height);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    if (!this.material.uniforms.tGrain.value) this.material.uniforms.tGrain.value = paperGrainTexture();
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.fsQuad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
