import * as THREE from 'three';
import { detailTile } from './surfaces';
import { FOG_EXPLORED, FOG_VISIBLE } from '../sim/visibility';

/**
 * Fog of war on the GPU: a size×size texture (0 unexplored, 128 explored,
 * 255 visible) eased toward the sim's latest state every frame, and a
 * small shader patch that every world material shares.
 */
export class FogLayer {
  readonly tex: THREE.DataTexture;
  readonly uniforms: { fogTex: { value: THREE.Texture }; fogMapSize: { value: number }; fogOn: { value: number } };
  private target: Uint8Array;
  private current: Float32Array;
  private bytes: Uint8Array;
  /** Latest sim state (0/1/2) for CPU checks: hiding enemies, minimap. */
  state: Uint8Array;
  enabled = true;

  constructor(readonly size: number, private clouds = new THREE.Vector3()) {
    const n = size * size;
    this.target = new Uint8Array(n);
    this.current = new Float32Array(n);
    this.bytes = new Uint8Array(n);
    this.state = new Uint8Array(n);
    this.tex = new THREE.DataTexture(this.bytes, size, size, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.needsUpdate = true;
    this.uniforms = { fogTex: { value: this.tex }, fogMapSize: { value: size }, fogOn: { value: 1 } };
  }

  setState(packed: Uint8Array, snap = false) {
    this.state = packed;
    for (let i = 0; i < packed.length; i++) {
      const v = packed[i] === FOG_VISIBLE ? 255 : packed[i] === FOG_EXPLORED ? 128 : 0;
      this.target[i] = v;
      if (snap) { this.current[i] = v; this.bytes[i] = v; }
    }
    if (snap) this.tex.needsUpdate = true;
  }

  visibleAt(x: number, z: number): boolean {
    if (!this.enabled) return true;
    const tx = Math.floor(x), tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= this.size || tz >= this.size) return false;
    return this.state[tz * this.size + tx] === FOG_VISIBLE;
  }

  exploredAt(x: number, z: number): boolean {
    if (!this.enabled) return true;
    const tx = Math.floor(x), tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= this.size || tz >= this.size) return false;
    return this.state[tz * this.size + tx] !== 0;
  }

  update(dt: number) {
    this.uniforms.fogOn.value = this.enabled ? 1 : 0;
    const k = Math.min(1, dt * 6);
    const cur = this.current, tgt = this.target, out = this.bytes;
    let changed = false;
    for (let i = 0; i < cur.length; i++) {
      const d = tgt[i] - cur[i];
      if (d === 0) continue;
      cur[i] = Math.abs(d) < 2 ? tgt[i] : cur[i] + d * k;
      const b = cur[i] | 0;
      if (out[i] !== b) { out[i] = b; changed = true; }
    }
    if (changed) this.tex.needsUpdate = true;
  }

  /** Patch a material so it darkens with the fog. Safe to call once per material. */
  apply(mat: THREE.Material) {
    const u = this.uniforms;
    // Materials are shared between scenes (the menu intro, then the game): always build
    // on the material's own patch, never on another scene's fog, or the shader declares it twice.
    const prev: typeof mat.onBeforeCompile = mat.userData.fogBase ??= mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prev.call(mat, shader, renderer); // keep any patch the material already had (e.g. foliage)
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float fogMapSize;\nvarying vec2 vFogUv;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 fogWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            fogWp = instanceMatrix * fogWp;
          #endif
          fogWp = modelMatrix * fogWp;
          vFogUv = fogWp.xz / fogMapSize;`,
        );
      // Reuse the existing world projection so a cloud passes over the roofs, streets
      // and moving units together. Map markings and selection overlays keep their contrast.
      if (mat instanceof THREE.MeshLambertMaterial || mat instanceof THREE.MeshPhongMaterial) {
        shader.uniforms.cloudField = { value: detailTile() };
        shader.uniforms.cloudDrift = { value: this.clouds };
        shader.fragmentShader = 'uniform sampler2D cloudField; uniform vec3 cloudDrift; uniform float fogMapSize;\n' +
          shader.fragmentShader.replace('#include <opaque_fragment>', `
            vec2 skyUV = vFogUv * (fogMapSize / 144.) + cloudDrift.xy;
            float cover = smoothstep(.38, .76, texture2D(cloudField, skyUV).a) * cloudDrift.z;
            outgoingLight *= 1. - cover * vec3(1., .88, .64);
            #include <opaque_fragment>`);
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D fogTex;\nuniform float fogOn;\nvarying vec2 vFogUv;')
        .replace(
          '#include <dithering_fragment>',
          `{
            float fv = texture2D(fogTex, vFogUv).r;
            if (vFogUv.x < 0.0 || vFogUv.y < 0.0 || vFogUv.x > 1.0 || vFogUv.y > 1.0) fv = 0.0;
            fv = mix(1.0, fv, fogOn);
            float explored = clamp(fv * 2.0, 0.0, 1.0);
            float vis = clamp(fv * 2.0 - 1.0, 0.0, 1.0);
            vec3 c = gl_FragColor.rgb;
            float l = dot(c, vec3(0.299, 0.587, 0.114));
            vec3 dim = mix(c, vec3(l), 0.45) * 0.5 + vec3(0.02, 0.025, 0.024);
            c = mix(dim, c, vis);
            c = mix(vec3(0.051, 0.067, 0.063), c, explored);
            gl_FragColor.rgb = c;
          }
          #include <dithering_fragment>`,
        );
    };
    mat.needsUpdate = true;
  }

  /** Patch every mesh material under an object. */
  applyAll(root: THREE.Object3D) {
    const seen = new Set<THREE.Material>();
    root.traverse((o) => {
      if (o.userData.noFog) return;
      const m = (o as THREE.Mesh).material;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        this.apply(mat);
      }
    });
  }
}
