import * as THREE from 'three';
import { detailTile } from './surfaces';

/** Each layer shares one instanced draw, including patches lying on the terrain. */
export const enum Shape { Smoke, Fire, Spark, Scorch, Foam, Flash, Ring }

/** Reusable particle state. A negative age staggers the start of a secondary burst. */
class Particle {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  age = 0; life = 0; start = 0; end = 0;
  alpha = 0; seed = 0; gravity = 0;
  shape = Shape.Smoke;
  color = new THREE.Color();

  move(x: number, y: number, z: number, gravity = 0) {
    this.vx = x; this.vy = y; this.vz = z; this.gravity = gravity;
    return this;
  }
}

const vertex = /* glsl */ `
  attribute vec4 placement, tint, params;
  attribute vec3 motion;
  varying vec4 vTint;
  varying vec3 vParams;
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 2.;
    vTint = tint;
    vParams = params.xyz;
    float kind = params.z;
    vec4 centre = modelViewMatrix * vec4(placement.xyz, 1.);
    vec2 offset = position.xy * placement.w;
    if (kind == 3. || kind == 4. || kind == 6.) {
      // The two slope components put the burn mark in the local tangent plane.
      centre += modelViewMatrix * vec4(offset.x, dot(offset, motion.xz), -offset.y, 0.);
    } else if (kind == 2.) {
      vec2 vel = (modelViewMatrix * vec4(motion, 0.)).xy;
      float speed = length(vel);
      vec2 dir = speed > .001 ? vel / speed : vec2(0., 1.);
      centre.xy += vec2(dir.y, -dir.x) * offset.x + dir * offset.y * clamp(speed * 1.2, 1., 7.);
    } else {
      centre.xy += offset * vec2(1., params.w);
    }
    gl_Position = projectionMatrix * centre;
  }
`;

const fragment = /* glsl */ `
  uniform sampler2D grain;
  varying vec4 vTint;
  varying vec3 vParams;
  varying vec2 vUv;
  void main() {
    float life = vParams.x, seed = vParams.y, kind = vParams.z;
    float r = length(vUv);
    vec3 light = vTint.rgb;
    float opacity = vTint.a;
    if (kind == 6.) {
      opacity *= smoothstep(.84, .86, r) * (1. - smoothstep(.98, 1., r));
    } else if (kind == 2. || kind == 5.) {
      opacity *= 1. - smoothstep(.08, 1., r);
      if (kind == 5.) light *= 1. + 1.6 * (1. - smoothstep(.0, .52, r));
    } else {
      vec2 uv = vUv * .23 + vec2(seed, seed * 3.1);
      float flow = kind < 2. ? life : 0.;
      vec3 field = texture2D(grain, uv + vec2(.036, -.14) * flow).rgb;
      float broad = texture2D(grain, uv * .53 - vec2(.08, .03) * flow).a;
      float cloud = .64 * field.r + .36 * broad;
      float edge = r + .56 * (.5 - cloud) + .15 * (.5 - field.g);
      float fade = 1. - smoothstep(.73, 1., r);
      if (kind == 0.) {
        // Backlit edges, dense cool folds and a softer sunlit top.
        light *= .64 + .63 * cloud + .31 * vUv.y + .19 * field.g;
        opacity *= fade * (1. - smoothstep(.09, .94, edge)) * (.56 + .73 * cloud);
      } else if (kind == 1.) {
        float heat = clamp(1.12 - edge * .84 - life * .79 + .39 * (field.g - .5), 0., 1.);
        light *= mix(vec3(.48,.044,.009), vec3(1.25,.32,.022), smoothstep(.08,.53,heat));
        light += vec3(.54,.75,.45) * smoothstep(.5,.97,heat);
        opacity *= fade * (1. - smoothstep(.28,.91,edge + .18 * life));
      } else if (kind == 3.) {
        float lip = smoothstep(.36,.53,edge) * (1. - smoothstep(.54,.68,edge));
        light *= .42 + field.b + lip * 2.3;
        opacity *= fade * (1. - smoothstep(.13,.94,edge)) * (.62 + .8 * field.b);
      } else {
        float band = abs(r - .78 + .16 * (.5 - cloud));
        opacity *= (1. - smoothstep(.01, .16, band)) * (.11 + field.g * field.b * 2.);
      }
    }
    gl_FragColor = vec4(light, clamp(opacity, 0., 1.));
    #include <colorspace_fragment>
  }
`;

/** Fixed particle storage with compact uploads. World-space quads also work at reduced resolution. */
export class Particles {
  private items: Particle[] = [];
  private count = 0;
  private geometry = new THREE.InstancedBufferGeometry();
  private mesh: THREE.Mesh;
  private placement: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private params: THREE.InstancedBufferAttribute;
  private motion: THREE.InstancedBufferAttribute;
  private ranges = Array.from({ length: 4 }, () => ({ start: 0, count: 0 }));

  constructor(parent: THREE.Object3D, name: string, private limit: number, order: number, additive = false) {
    const quad = new THREE.PlaneGeometry();
    this.geometry.setIndex(quad.index);
    this.geometry.setAttribute('position', quad.attributes.position);
    const attribute = (key: string, n: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * limit), n);
      this.geometry.setAttribute(key, a.setUsage(THREE.DynamicDrawUsage));
      return a;
    };
    this.placement = attribute('placement', 4);
    this.tint = attribute('tint', 4);
    this.params = attribute('params', 4);
    this.motion = attribute('motion', 3);
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, uniforms: { grain: { value: detailTile() } },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.mesh.name = name;
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = this.mesh.visible = false;
    parent.add(this.mesh);
  }

  get full() { return this.count >= this.limit; }

  emit(shape: Shape, x: number, y: number, z: number, color: string, start: number, end: number,
    life: number, alpha: number, delay = 0) {
    if (this.full) return;
    const p = this.items[this.count++] ??= new Particle();
    p.shape = shape;
    p.x = x; p.y = y; p.z = z;
    p.color.set(color);
    p.age = -delay; p.life = life; p.start = start; p.end = end;
    p.alpha = alpha; p.seed = Math.random();
    return p.move(0, 0, 0);
  }

  private upload(attr: THREE.InstancedBufferAttribute, index: number, n: number) {
    const range = this.ranges[index];
    range.count = n * attr.itemSize;
    if (!attr.updateRanges.length) attr.updateRanges.push(range);
    attr.needsUpdate = true;
  }

  update(dt: number) {
    let n = 0, active = 0;
    for (let i = 0; i < this.count; i++) {
      const p = this.items[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      // Preserve blending order, moving expired slots to the back for reuse.
      this.items[i] = this.items[active];
      this.items[active++] = p;
      if (p.age < 0) continue;
      const k = p.age / p.life;
      const step = Math.min(dt, p.age);
      const flat = p.shape === Shape.Scorch || p.shape === Shape.Foam || p.shape === Shape.Ring;
      if (!flat) {
        const drag = p.gravity ? 1 : Math.max(0, 1 - step * 1.35);
        p.vx *= drag; p.vz *= drag;
        p.vy = p.vy * drag - p.gravity * step;
        p.x += p.vx * step; p.y += p.vy * step; p.z += p.vz * step;
        if (p.shape === Shape.Smoke && !p.gravity) {
          p.x += step * (.11 + .18 * p.seed);
          p.y += step * .105;
          p.z += step * .055;
        }
      }
      const size = p.start + (p.end - p.start) * k * (2 - k);
      const fade = p.shape === Shape.Scorch ? Math.min(1, (1 - k) * 3) : 1 - k;
      this.placement.setXYZW(n, p.x, p.y, p.z, size);
      this.params.setXYZW(n, k, p.seed, p.shape, p.shape === Shape.Fire ? 1.24 : .86 + .3 * p.seed);
      this.tint.setXYZW(n, p.color.r, p.color.g, p.color.b, p.alpha * fade);
      this.motion.setXYZ(n, p.vx, p.vy, p.vz);
      n++;
    }
    this.count = active;
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    this.upload(this.placement, 0, n);
    this.upload(this.tint, 1, n);
    this.upload(this.params, 2, n);
    this.upload(this.motion, 3, n);
  }
}
