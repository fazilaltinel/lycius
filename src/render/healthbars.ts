import * as THREE from 'three';
import { BRAND, UI } from '../data/palette';

/**
 * Health bars in the Lycius style, drawn by one instanced quad and a small
 * shader: an obsidian plate in a hairline frame (bronze for your own units),
 * a fill in the player's colour with a soft top sheen, tick marks for reading
 * health at a glance, and a limestone trail that shows the health just lost
 * and drains away after a moment.
 */
const VERT = /* glsl */ `
  attribute vec4 aBar;     // frac, lag (recent health), ticks, own (1/0)
  attribute vec3 aTint;
  attribute vec2 aSize;    // world width, height
  varying vec2 vUv;
  varying vec4 vBar;
  varying vec3 vTint;
  void main() {
    vUv = uv;
    vBar = aBar;
    vTint = aTint;
    // Billboard: the instance matrix carries position and camera rotation.
    vec4 p = instanceMatrix * vec4(position.x * aSize.x, position.y * aSize.y, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * p;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uPlate;
  uniform vec3 uBronze;
  uniform vec3 uRim;
  uniform vec3 uTrail;
  uniform vec3 uDanger;
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vBar;
  varying vec3 vTint;
  void main() {
    vec2 px = fwidth(vUv);
    // Distance to the edge, in pixels.
    float ex = min(vUv.x, 1.0 - vUv.x) / px.x;
    float ey = min(vUv.y, 1.0 - vUv.y) / px.y;
    // Clipped corners.
    if (ex + ey < 1.6) discard;
    float frac = vBar.x, lag = vBar.y, ticks = vBar.z, own = vBar.w;
    vec3 rim = mix(uRim, uBronze, own);
    if (ex < 1.0 || ey < 1.0) { gl_FragColor = linearToOutputTexel(vec4(rim, 0.95)); return; }
    // One pixel of plate between frame and fill.
    if (ex < 2.0 || ey < 2.0) { gl_FragColor = linearToOutputTexel(vec4(uPlate, 0.92)); return; }
    // Fill area, 0..1 inside the inset.
    float x = (vUv.x - 2.0 * px.x) / (1.0 - 4.0 * px.x);
    float y = (vUv.y - 2.0 * px.y) / (1.0 - 4.0 * px.y);
    vec3 col;
    float a = 0.92;
    if (x <= frac) {
      // Low health leans toward danger and breathes gently.
      float low = smoothstep(0.4, 0.22, frac);
      vec3 base = mix(vTint, uDanger, low) * (1.0 + low * 0.18 * sin(uTime * 6.0));
      // Sheen on the upper third, a darker foot.
      col = base * (0.78 + 0.42 * smoothstep(0.35, 0.95, y));
      col = mix(col, vec3(1.0), 0.18 * smoothstep(0.62, 0.9, y));
      a = 1.0;
    } else if (x <= lag) {
      // Recent damage: limestone, dimmed so it reads as lost, not as health.
      col = mix(uTrail, uPlate, 0.35);
      a = 0.9;
    } else {
      col = uPlate * (0.9 + 0.25 * y);
    }
    // Tick marks across the bar (every chunk of health), drawn as 1 px notches.
    if (ticks > 1.0) {
      float t = x * ticks;
      float d = abs(t - floor(t + 0.5)) / (ticks * px.x / (1.0 - 4.0 * px.x));
      if (d < 0.5 && t > 0.5 && t < ticks - 0.5) col *= 0.55;
    }
    gl_FragColor = linearToOutputTexel(vec4(col, a));
  }
`;

export class HealthBars {
  readonly mesh: THREE.InstancedMesh;
  private bar: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private size: THREE.InstancedBufferAttribute;
  private material: THREE.ShaderMaterial;
  /** Displayed "recent health" per entity, for the draining trail. */
  private lag = new Map<number, number>();
  private n = 0;
  private lastTime = 0;

  constructor(cap: number) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.bar = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.size = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2);
    for (const a of [this.bar, this.tint, this.size]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBar', this.bar);
    geo.setAttribute('aTint', this.tint);
    geo.setAttribute('aSize', this.size);
    const c = (hex: string) => new THREE.Color(hex);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uPlate: { value: c(BRAND.obsidian) },
        uBronze: { value: c(BRAND.bronze) },
        uRim: { value: c('#3a3f38') },
        uTrail: { value: c(BRAND.limestone) },
        uDanger: { value: c(UI.danger) },
        uTime: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, cap);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 10;
    this.mesh.userData.noFog = true;
  }

  /** An entity at full health shows no bar; remember it as full so its first hit leaves a trail. */
  full(id: number) {
    this.lag.set(id, 1);
  }

  begin(now: number) {
    this.n = 0;
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.material.uniforms.uTime.value = now / 1000;
    return dt;
  }

  /**
   * One bar. `matrix` places and orients it (camera-facing); `ticks` is how many
   * notches to draw (0 for none).
   */
  push(id: number, matrix: THREE.Matrix4, w: number, h: number, frac: number, ticks: number, own: boolean, tint: THREE.Color, dt: number) {
    // The trail holds for a beat, then drains toward the current health.
    let lag = this.lag.get(id) ?? frac;
    lag = lag < frac ? frac : Math.max(frac, lag - dt * 0.45);
    this.lag.set(id, lag);
    const i = this.n++;
    this.mesh.setMatrixAt(i, matrix);
    this.bar.setXYZW(i, frac, lag, ticks, own ? 1 : 0);
    this.tint.setXYZ(i, tint.r, tint.g, tint.b);
    this.size.setXY(i, w, h);
  }

  end(alive: (id: number) => boolean) {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.bar.needsUpdate = this.tint.needsUpdate = this.size.needsUpdate = true;
    if (this.lag.size > this.n * 2 + 64) for (const id of this.lag.keys()) if (!alive(id)) this.lag.delete(id);
  }
}
