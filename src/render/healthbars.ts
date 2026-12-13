import * as THREE from 'three';
import { instanceUpdates } from './kit';
import { BRAND, UI } from '../data/palette';

/**
 * Health, shown two quiet ways (as in Age of Empires IV or StarCraft II rather
 * than a box over every head):
 *
 * - HealthRings: a selected unit's ground ring is its health. A dark track
 *   split into quarters, filled clockwise from the top in the player's colour.
 * - HealthLines: a slim line over a unit that was just hit, fading out a few
 *   seconds after the fighting stops; buildings get a slightly heavier,
 *   framed line while damaged or selected.
 *
 * Both draw the health just lost as a dimmed limestone trail that drains
 * away, and turn toward danger red when health runs low.
 */

/** Displayed "recent health" per entity, for the draining trail. */
class Trail {
  private lag = new Map<number, number>();
  at(id: number, frac: number, dt: number): number {
    let lag = this.lag.get(id) ?? frac;
    lag = lag < frac ? frac : Math.max(frac, lag - dt * 0.45);
    this.lag.set(id, lag);
    return lag;
  }
  full(id: number) { this.lag.set(id, 1); }
  /** The trail without advancing it. */
  peek(id: number, frac: number): number { return Math.max(frac, this.lag.get(id) ?? frac); }
  prune(alive: (id: number) => boolean, keep: number) {
    if (this.lag.size > keep) for (const id of this.lag.keys()) if (!alive(id)) this.lag.delete(id);
  }
}

const COMMON_UNIFORMS = () => {
  const c = (hex: string) => new THREE.Color(hex);
  return {
    uPlate: { value: c(BRAND.obsidian) },
    uBronze: { value: c(BRAND.bronze) },
    uRim: { value: c('#3a3f38') },
    uTrail: { value: c(BRAND.limestone) },
    uDanger: { value: c(UI.danger) },
    uTime: { value: 0 },
  };
};

/** Shared GLSL: the fill colour at health `frac` for tint `tint`. */
const FILL_GLSL = /* glsl */ `
  vec3 healthFill(vec3 tint, float frac) {
    float low = smoothstep(0.4, 0.22, frac);
    return mix(tint, uDanger, low) * (1.0 + low * 0.18 * sin(uTime * 6.0));
  }
`;

// ------------------------------------------------------------------ lines

const LINE_VERT = /* glsl */ `
  attribute vec4 aBar;     // frac, lag, ticks, alpha
  attribute vec3 aTint;
  attribute vec3 aSize;    // world width, height, style (0 unit, 1 own building, 2 other building)
  varying vec2 vUv;
  varying vec4 vBar;
  varying vec3 vTint;
  varying float vStyle;
  void main() {
    vUv = uv;
    vBar = aBar;
    vTint = aTint;
    vStyle = aSize.z;
    vec4 p = instanceMatrix * vec4(position.x * aSize.x, position.y * aSize.y, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * p;
  }
`;

const LINE_FRAG = /* glsl */ `
  uniform vec3 uPlate, uBronze, uRim, uTrail, uDanger;
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vBar;
  varying vec3 vTint;
  varying float vStyle;
  ${FILL_GLSL}
  void main() {
    vec2 px = fwidth(vUv);
    float ex = min(vUv.x, 1.0 - vUv.x) / px.x;
    float ey = min(vUv.y, 1.0 - vUv.y) / px.y;
    if (ex + ey < 1.6) discard;
    float frac = vBar.x, lag = vBar.y, ticks = vBar.z, alpha = vBar.w;
    float inset = 0.0;
    if (vStyle > 0.5) {
      // Buildings: a hairline frame (bronze for your own) and a pixel of plate.
      vec3 rim = vStyle < 1.5 ? uBronze : uRim;
      if (ex < 1.0 || ey < 1.0) { gl_FragColor = linearToOutputTexel(vec4(rim, 0.95 * alpha)); return; }
      if (ex < 2.0 || ey < 2.0) { gl_FragColor = linearToOutputTexel(vec4(uPlate, 0.92 * alpha)); return; }
      inset = 2.0;
    }
    float x = (vUv.x - inset * px.x) / (1.0 - 2.0 * inset * px.x);
    vec3 col;
    float a;
    if (x <= frac) { col = healthFill(vTint, frac) * (0.85 + 0.3 * vUv.y); a = 1.0; }
    else if (x <= lag) { col = mix(uTrail, uPlate, 0.35); a = 0.9; }
    else { col = uPlate; a = vStyle > 0.5 ? 0.92 : 0.6; }
    if (ticks > 1.0) {
      float t = x * ticks;
      float d = abs(t - floor(t + 0.5)) / (ticks * px.x / (1.0 - 2.0 * inset * px.x));
      if (d < 0.5 && t > 0.5 && t < ticks - 0.5) col *= 0.55;
    }
    gl_FragColor = linearToOutputTexel(vec4(col, a * alpha));
  }
`;

export class HealthLines {
  readonly mesh: THREE.InstancedMesh;
  private bar: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private size: THREE.InstancedBufferAttribute;
  private material: THREE.ShaderMaterial;
  private trail = new Trail();
  private n = 0;
  private upload: (count: number) => void;
  private lastTime = 0;

  constructor(cap: number) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.bar = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.size = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    for (const a of [this.bar, this.tint, this.size]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBar', this.bar);
    geo.setAttribute('aTint', this.tint);
    geo.setAttribute('aSize', this.size);
    this.material = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: COMMON_UNIFORMS(),
      transparent: true, depthTest: false, depthWrite: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, cap);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 10;
    this.mesh.userData.noFog = true;
    this.upload = instanceUpdates(this.mesh, this.bar, this.tint, this.size);
  }

  full(id: number) { this.trail.full(id); }

  begin(now: number) {
    this.n = 0;
    const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    this.material.uniforms.uTime.value = now / 1000;
    return dt;
  }

  /** The trail for an entity, as the line last drew it (for its ground ring). */
  peek(id: number, frac: number): number { return this.trail.peek(id, frac); }

  /** Keep the trail moving for an entity whose line is hidden. */
  track(id: number, frac: number, dt: number): number {
    return this.trail.at(id, frac, dt);
  }

  push(id: number, matrix: THREE.Matrix4, w: number, h: number, style: 0 | 1 | 2, frac: number, ticks: number, alpha: number, tint: THREE.Color, dt: number) {
    const lag = this.trail.at(id, frac, dt);
    if (this.n >= this.mesh.instanceMatrix.count) return;
    const i = this.n++;
    this.mesh.setMatrixAt(i, matrix);
    this.bar.setXYZW(i, frac, lag, ticks, alpha);
    this.tint.setXYZ(i, tint.r, tint.g, tint.b);
    this.size.setXYZ(i, w, h, style);
  }

  end(alive: (id: number) => boolean) {
    this.upload(this.n);
    this.trail.prune(alive, this.n * 4 + 256);
  }
}

// ------------------------------------------------------------------ rings

const RING_VERT = /* glsl */ `
  attribute vec3 aRing;    // frac, lag, unused
  attribute vec3 aTint;
  varying vec2 vP;
  varying vec3 vRing;
  varying vec3 vTint;
  void main() {
    vP = position.xz;
    vRing = aRing;
    vTint = aTint;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uPlate, uBronze, uRim, uTrail, uDanger;
  uniform float uTime, uInner, uOuter;
  varying vec2 vP;
  varying vec3 vRing;
  varying vec3 vTint;
  ${FILL_GLSL}
  void main() {
    float r = length(vP);
    float fr = fwidth(r);
    // Soft radial edges, and a dark hairline on both sides for contrast on any ground.
    float edge = smoothstep(uInner, uInner + fr, r) * (1.0 - smoothstep(uOuter - fr, uOuter, r));
    if (edge <= 0.0) discard;
    float line = 1.0 - smoothstep(uInner + fr, uInner + 2.0 * fr, r) * (1.0 - smoothstep(uOuter - 2.0 * fr, uOuter - fr, r));
    // Clockwise from the top of the screen (-z).
    float t = fract(atan(vP.x, -vP.y) / 6.2831853);
    float ft = fwidth(t);
    if (ft > 0.25) ft = fwidth(fract(t + 0.5)); // across the seam
    float frac = vRing.x, lag = vRing.y;
    vec3 col;
    float a;
    // Lifted a little so the ring reads on grass of any shade.
    if (t <= frac) { col = mix(healthFill(vTint, frac), vec3(1.0), 0.22); a = 1.0; }
    else if (t <= lag) { col = mix(uTrail, uPlate, 0.25); a = 0.95; }
    else { col = uPlate; a = 0.62; }
    // Quarter notches: a gap of about a pixel and a half.
    float q = abs(t * 4.0 - floor(t * 4.0 + 0.5)) / (4.0 * ft);
    if (q < 0.75) discard;
    col = mix(col, uPlate, line * 0.75);
    a = max(a, line * 0.7);
    gl_FragColor = linearToOutputTexel(vec4(col, a * edge));
  }
`;

export class HealthRings {
  readonly mesh: THREE.InstancedMesh;
  private ring: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private material: THREE.ShaderMaterial;
  private n = 0;
  private upload: (count: number) => void;

  constructor(cap: number, inner = 0.32, outer = 0.45) {
    const geo = new THREE.RingGeometry(inner, outer, 48).rotateX(-Math.PI / 2);
    this.ring = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    for (const a of [this.ring, this.tint]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aRing', this.ring);
    geo.setAttribute('aTint', this.tint);
    this.material = new THREE.ShaderMaterial({
      vertexShader: RING_VERT, fragmentShader: RING_FRAG,
      uniforms: { ...COMMON_UNIFORMS(), uInner: { value: inner }, uOuter: { value: outer } },
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, cap);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 2;
    this.mesh.userData.noFog = true;
    this.upload = instanceUpdates(this.mesh, this.ring, this.tint);
  }

  begin(now: number) {
    this.n = 0;
    this.material.uniforms.uTime.value = now / 1000;
  }

  push(matrix: THREE.Matrix4, frac: number, lag: number, tint: THREE.Color) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    const i = this.n++;
    this.mesh.setMatrixAt(i, matrix);
    this.ring.setXYZ(i, frac, lag, 0);
    this.tint.setXYZ(i, tint.r, tint.g, tint.b);
  }

  end() {
    this.upload(this.n);
  }
}
