import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { EntityRenderer } from './entities';
import { sampleHeight, WATER_Y } from './terrain';
import { BLAST, MUZZLE, Weapon } from './weapons';

/**
 * Combat effects, all visual only. Everything numerous is drawn in a handful of
 * batches (one instanced mesh or point cloud per kind), so a 1,000-unit battle
 * costs about a dozen draw calls instead of one per puff, and nothing allocates
 * a material per particle. Rare large effects (nukes, capture rings) are plain meshes.
 */

type MissileKind = 'arrow' | 'stone' | 'shot' | 'shell' | 'nuke';
type Body = 'arrow' | 'stone' | 'shell' | 'tracer' | 'rocket' | 'bomb';

interface Missile {
  kind: MissileKind;
  weapon: Weapon | null;
  body: Body | null;
  /** Only the nuke keeps its own mesh. */
  mesh: THREE.Mesh | null;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  from: THREE.Vector3;
  target: number;
  last: THREE.Vector3;
  t: number;
  /** Seconds before it leaves the muzzle (bursts fire staggered rounds). */
  delay: number;
  dur: number;
  arc: number;
  /** Seconds until the next trail puff (rockets, shells). */
  trail: number;
}

/** One pooled particle: grows, drifts, fades. */
interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  t: number; dur: number;
  s0: number; s1: number;
  alpha: number;
  r: number; g: number; b: number;
  gravity: number;
  spin: number;
  rx: number; ry: number;
  /** 'out' fades from the start, 'late' holds then fades. */
  late: boolean;
}

/** A large one-off effect drawn as its own mesh (nuke, capture ring). */
interface Solo { obj: THREE.Mesh; t: number; dur: number; s0: number; s1: number; opacity: number }

const C = new THREE.Color();

/** Let an instanced material fade per instance through an `aAlpha` attribute. */
function withInstanceAlpha<T extends THREE.Material>(m: T, key: string): T {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = 'attribute float aAlpha;\nvarying float vAlpha;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
    sh.fragmentShader = 'varying float vAlpha;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', 'gl_FragColor.a *= vAlpha;\n#include <dithering_fragment>');
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** A pool of particles drawn as one instanced mesh. */
class MeshPool {
  readonly mesh: THREE.InstancedMesh;
  private alpha: THREE.InstancedBufferAttribute;
  readonly items: Particle[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, readonly cap: number, private flat = false) {
    const g = geo.clone();
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAlpha', this.alpha);
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, C.set('#ffffff'));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  get full() { return this.items.length >= this.cap; }

  add(p: Particle) {
    if (this.items.length < this.cap) this.items.push(p);
  }

  update(dt: number, ground: (x: number, z: number) => number) {
    let n = 0;
    const keep: Particle[] = [];
    for (const p of this.items) {
      p.t += dt;
      const k = p.t / p.dur;
      if (k >= 1) continue;
      if (p.gravity) {
        p.vy -= p.gravity * dt;
      } else {
        const damp = Math.max(0, 1 - dt * 1.2); // smoke slows as it spreads
        p.vx *= damp; p.vy *= damp; p.vz *= damp;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.gravity) {
        const floor = ground(p.x, p.z) + 0.03;
        if (p.y < floor) { p.y = floor; p.vx = p.vy = p.vz = 0; p.gravity = 0; p.spin = 0; }
      }
      p.rx += p.spin * dt; p.ry += p.spin * 0.7 * dt;
      const ease = 1 - (1 - k) * (1 - k);
      const sc = p.s0 + (p.s1 - p.s0) * ease;
      this.q.setFromEuler(this.flat ? this.e.set(0, p.ry, 0) : this.e.set(p.rx, p.ry, 0));
      this.m.compose(this.v.set(p.x, p.y, p.z), this.q, this.s.set(sc, sc, sc));
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, C.setRGB(p.r, p.g, p.b));
      this.alpha.setX(n, p.alpha * (p.late ? Math.min(1, (1 - k) * 3) : 1 - k));
      keep.push(p);
      n++;
    }
    this.items.length = 0;
    for (const p of keep) this.items.push(p);
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }
}

/** Additive glows (flashes, fireballs, sparks) as one point cloud with per-point size, colour and fade. */
class GlowPool {
  readonly points: THREE.Points;
  readonly items: Particle[] = [];
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  private size: THREE.BufferAttribute;
  private alpha: THREE.BufferAttribute;
  readonly material: THREE.ShaderMaterial;

  constructor(texture: THREE.Texture, readonly cap: number) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
    this.size = new THREE.BufferAttribute(new Float32Array(cap), 1);
    this.alpha = new THREE.BufferAttribute(new Float32Array(cap), 1);
    for (const a of [this.pos, this.col, this.size, this.alpha]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('aColor', this.col);
    g.setAttribute('aSize', this.size);
    g.setAttribute('aAlpha', this.alpha);
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: texture }, uScale: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vColor * t.rgb, t.a * vAlpha);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
  }

  add(p: Particle) {
    if (this.items.length < this.cap) this.items.push(p);
  }

  update(dt: number) {
    let n = 0;
    const keep: Particle[] = [];
    for (const p of this.items) {
      p.t += dt;
      const k = p.t / p.dur;
      if (k >= 1) continue;
      const ease = 1 - (1 - k) * (1 - k);
      this.pos.setXYZ(n, p.x, p.y, p.z);
      this.col.setXYZ(n, p.r, p.g, p.b);
      this.size.setX(n, p.s0 + (p.s1 - p.s0) * ease);
      this.alpha.setX(n, p.alpha * (1 - k));
      keep.push(p);
      n++;
    }
    this.items.length = 0;
    for (const p of keep) this.items.push(p);
    this.points.geometry.setDrawRange(0, n);
    for (const a of [this.pos, this.col, this.size, this.alpha]) a.needsUpdate = true;
  }
}

/** Projectiles of one look, drawn as one instanced mesh each frame. */
class BodyPool {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private one = new THREE.Vector3(1, 1, 1);
  private fwd = new THREE.Vector3(0, 0, 1);
  private n = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }
  begin() { this.n = 0; }
  push(pos: THREE.Vector3, dir: THREE.Vector3) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    if (dir.lengthSq() > 1e-10) this.q.setFromUnitVectors(this.fwd, dir);
    this.m.compose(pos, this.q, this.one);
    this.mesh.setMatrixAt(this.n++, this.m);
  }
  end() { this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; }
}

/** A soft round glow for flashes and fireballs. */
function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft dark disc for scorch marks on the ground. */
function scorchTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grad.addColorStop(0, 'rgba(20,16,12,0.9)');
  grad.addColorStop(0.55, 'rgba(30,24,18,0.55)');
  grad.addColorStop(1, 'rgba(30,24,18,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class Effects {
  readonly group = new THREE.Group();
  /** Called when an explosive lands, for the impact sound. */
  onImpact: ((weapon: Weapon, x: number, z: number) => void) | null = null;
  private missiles: Missile[] = [];
  private solos: Solo[] = [];
  private puffGeo = new THREE.IcosahedronGeometry(1, 1);
  private ringGeo = new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2);
  private smoke = new MeshPool(this.puffGeo, withInstanceAlpha(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, flatShading: true }), 'fx-smoke'), 900);
  private debris = new MeshPool(new THREE.BoxGeometry(0.08, 0.06, 0.07), withInstanceAlpha(new THREE.MeshLambertMaterial({ transparent: true }), 'fx-debris'), 300);
  private scorch = new MeshPool(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    withInstanceAlpha(new THREE.MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), 'fx-scorch'), 160, true);
  private glow = new GlowPool(glowTexture(), 500);
  private bodies: Record<Body, BodyPool> = {
    arrow: new BodyPool(new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#3b2f24' }), 400),
    stone: new BodyPool(new THREE.DodecahedronGeometry(0.13, 0), new THREE.MeshLambertMaterial({ color: '#8d8578', flatShading: true }), 100),
    shell: new BodyPool(new THREE.SphereGeometry(0.05, 6, 4), new THREE.MeshBasicMaterial({ color: '#2b2622' }), 300),
    tracer: new BodyPool(new THREE.CylinderGeometry(0.014, 0.014, 0.55, 4).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffe3a0', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }), 600),
    rocket: new BodyPool(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d9d2c4' }), 150),
    bomb: new BodyPool(new THREE.CapsuleGeometry(0.06, 0.18, 3, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2b2622' }), 60),
  };

  constructor(private map: MapData, private ents: EntityRenderer) {
    this.group.add(this.scorch.mesh, this.smoke.mesh, this.debris.mesh, this.glow.points);
    for (const b of Object.values(this.bodies)) this.group.add(b.mesh);
    this.scorch.mesh.renderOrder = 1;
  }

  private ground(x: number, z: number) {
    return Math.max(sampleHeight(this.map, x, z), WATER_Y);
  }

  private particle(x: number, y: number, z: number, color: string, s0: number, s1: number, dur: number, alpha: number, v?: THREE.Vector3): Particle {
    C.set(color);
    return {
      x, y, z, vx: v?.x ?? 0, vy: v?.y ?? 0, vz: v?.z ?? 0, t: 0, dur, s0, s1, alpha,
      r: C.r, g: C.g, b: C.b, gravity: 0, spin: 0, rx: Math.random() * 3, ry: Math.random() * 3, late: false,
    };
  }

  /** An additive glow (flash, fireball, sparks); sizes are in world units. */
  private flash(pos: THREE.Vector3, color: string, s0: number, s1: number, dur: number, opacity = 1) {
    this.glow.add(this.particle(pos.x, pos.y, pos.z, color, s0, s1, dur, opacity));
  }

  /** A smoke or dust puff that rises and drifts. */
  private puff(pos: THREE.Vector3, color: string, s0: number, s1: number, dur: number, opacity: number, vel?: THREE.Vector3) {
    this.smoke.add(this.particle(pos.x, pos.y, pos.z, color, s0, s1, dur, opacity, vel));
  }

  /** A rising plume puff (chimneys, hearths, flares): for scenery, not combat. */
  plume(x: number, y: number, z: number, color: string, size: number, life: number) {
    if (this.smoke.full) return;
    const drift = new THREE.Vector3(0.12 + Math.random() * 0.08, 0.45 + Math.random() * 0.2, (Math.random() - 0.5) * 0.08);
    this.puff(new THREE.Vector3(x, y, z), color, size * 0.3, size, life, 0.5, drift);
  }

  /** Where a unit's weapon is: in the air for aircraft, on deck for ships, at chest height on land. */
  private muzzle(src: number, x: number, z: number, toward: THREE.Vector3): THREE.Vector3 {
    const e = this.ents.ents.get(src);
    const def = e ? ENTITY_DEFS[e.kind] : undefined;
    let p: THREE.Vector3;
    if (e && def?.air && e.airY !== undefined) p = new THREE.Vector3(e.airX!, e.airY, e.airZ!);
    else {
      const px = e ? e.rx : x, pz = e ? e.rz : z;
      const h = def?.naval ? 0.75 : def?.armor === 'armor' ? 0.55 : def?.armor === 'siege' ? 0.5 : def?.building ? 1.4 : 0.72;
      p = new THREE.Vector3(px, (def?.naval ? WATER_Y : sampleHeight(this.map, px, pz)) + h, pz);
    }
    // A little way toward the target, so the flash sits at the barrel's end.
    const d = toward.clone().sub(p).setY(0);
    if (d.lengthSq() > 1e-6) p.add(d.normalize().multiplyScalar(def?.armor === 'armor' || def?.naval ? 0.55 : 0.3));
    return p;
  }

  shot(missile: 'arrow' | 'stone' | 'shot' | 'shell', weapon: Weapon, src: number, x: number, z: number, target: number, ticks: number, tickMs: number) {
    const t = this.ents.ents.get(target);
    if (!t) return;
    const aim = new THREE.Vector3(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz);
    const from = this.muzzle(src, x, z, aim);
    const dist = from.distanceTo(aim);
    const dur = Math.max(0.05, (ticks * tickMs) / 1000);
    // In a huge battle, keep the flourishes (smoke, dust) to what the pools hold.
    const busy = this.smoke.full;

    // Muzzle flash and powder smoke.
    const mz = MUZZLE[weapon];
    if (mz) {
      this.flash(from, mz.color, mz.size * 0.6, mz.size * 1.4, weapon === 'mg' || weapon === 'burst' ? 0.05 : 0.09);
      if (!busy && mz.smoke > 0.3) {
        const drift = new THREE.Vector3((Math.random() - 0.5) * 0.15, 0.35, (Math.random() - 0.5) * 0.15);
        this.puff(from, '#e2ddd2', 0.12 * mz.smoke, 0.75 * mz.smoke, 1.6 + mz.smoke * 1.4, 0.55, drift);
        if (weapon === 'cannon' || weapon === 'artillery' || weapon === 'tank') {
          // Blast dust kicked up around the gun.
          const g = new THREE.Vector3(from.x, this.ground(from.x, from.z) + 0.1, from.z);
          for (let k = 0; k < 3; k++) {
            const a = Math.random() * Math.PI * 2;
            this.puff(g, '#b5a68c', 0.1, 0.45, 0.9, 0.4, new THREE.Vector3(Math.cos(a) * 0.9, 0.15, Math.sin(a) * 0.9));
          }
        }
      } else if (!busy && mz.smoke > 0) {
        this.puff(from, '#d8d4ca', 0.05, 0.22, 0.6, 0.35, new THREE.Vector3(0, 0.3, 0));
      }
    }

    // The round itself.
    const rounds = weapon === 'mg' ? 3 : weapon === 'burst' ? 3 : 1;
    const body: Body = weapon === 'rifle' || weapon === 'mg' || weapon === 'burst' || weapon === 'musket' ? 'tracer'
      : weapon === 'rocket' ? 'rocket' : weapon === 'bomb' ? 'bomb'
      : missile === 'arrow' ? 'arrow' : missile === 'stone' ? 'stone' : 'shell';
    for (let r = 0; r < rounds; r++) {
      const spread = r ? new THREE.Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3) : new THREE.Vector3();
      this.missiles.push({
        kind: weapon === 'grenade' ? 'shell' : missile, weapon, body, mesh: null,
        pos: from.clone(), dir: aim.clone().sub(from).normalize(), from: from.clone(), target, t: 0, delay: r * 0.07, dur,
        last: aim.clone().add(spread),
        arc: weapon === 'bomb' ? 0 : missile === 'stone' ? 0.35 * dist : missile === 'shot' ? 0.01 * dist
          : weapon === 'rocket' ? 0.08 * dist : missile === 'shell' ? 0.18 * dist : 0.12 * dist,
        trail: 0,
      });
    }
  }

  /** Where a round lands: blasts for explosives, dust or sparks for bullets. */
  private impact(m: Missile) {
    const { x, z } = m.last;
    const w = m.weapon;
    const blast = w ? BLAST[w] ?? 0 : m.kind === 'shell' ? 0.8 : 0;
    if (blast) {
      this.explosion(x, z, blast);
      this.onImpact?.(w ?? 'cannon', x, z);
      return;
    }
    if (m.kind === 'shot') {
      const t = this.ents.ents.get(m.target);
      const hard = t && (ENTITY_DEFS[t.kind].armor === 'armor' || ENTITY_DEFS[t.kind].building || ENTITY_DEFS[t.kind].naval);
      if (hard) this.flash(m.last, '#ffd98a', 0.08, 0.25, 0.08);
      else if (!this.smoke.full) this.puff(new THREE.Vector3(x, this.ground(x, z) + 0.05, z), '#a8977a', 0.04, 0.2, 0.45, 0.45, new THREE.Vector3(0, 0.4, 0));
    }
  }

  /** An explosion: flash, fireball, smoke column, flying debris, dust ring and a scorch mark. */
  explosion(x: number, z: number, size = 0.8) {
    const g = this.ground(x, z);
    const water = sampleHeight(this.map, x, z) < WATER_Y;
    const at = new THREE.Vector3(x, g + 0.25 * size, z);
    this.flash(at, '#fff2cc', 0.3 * size, 2.4 * size, 0.14);
    this.flash(at.clone().setY(g + 0.35 * size), '#ff9a3c', 0.4 * size, 1.7 * size, 0.45, 0.9);
    this.flash(at.clone().setY(g + 0.55 * size), '#e0562a', 0.3 * size, 1.2 * size, 0.6, 0.7);
    if (water) {
      // A splash column instead of dirt.
      for (let k = 0; k < 5; k++) {
        const a = Math.random() * Math.PI * 2;
        this.puff(new THREE.Vector3(x, g + 0.1, z), '#e8f0f2', 0.08 * size, 0.4 * size, 0.9, 0.7,
          new THREE.Vector3(Math.cos(a) * 0.5, 2.2 + Math.random(), Math.sin(a) * 0.5).multiplyScalar(size));
      }
      return;
    }
    // Smoke column: dark, rising, lingering.
    for (let k = 0; k < 3; k++) {
      this.puff(new THREE.Vector3(x + (Math.random() - 0.5) * 0.3 * size, g + 0.3 * size, z + (Math.random() - 0.5) * 0.3 * size),
        k ? '#4d4640' : '#35302b', 0.2 * size, (0.9 + k * 0.25) * size, 2.4 + k * 0.6, 0.65, new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.55 + k * 0.2, (Math.random() - 0.5) * 0.2));
    }
    // Dust ring along the ground.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.random() * 0.5;
      this.puff(new THREE.Vector3(x, g + 0.1, z), '#9c8e77', 0.15 * size, 0.6 * size, 1.2, 0.5,
        new THREE.Vector3(Math.cos(a) * 1.6 * size, 0.12, Math.sin(a) * 1.6 * size));
    }
    // Debris thrown up and falling back.
    for (let k = 0; k < Math.round(6 * size); k++) {
      const a = Math.random() * Math.PI * 2, sp = (1 + Math.random() * 1.6) * size;
      const p = this.particle(x, g + 0.15, z, k % 2 ? '#5b4a39' : '#3d342c', 1, 0.8, 1.0, 1,
        new THREE.Vector3(Math.cos(a) * sp, (2.5 + Math.random() * 2) * size, Math.sin(a) * sp));
      p.gravity = 9; p.spin = 8; p.late = true;
      this.debris.add(p);
    }
    // Scorched ground that fades slowly.
    const mark = this.particle(x, g + 0.03, z, '#ffffff', 0.55 * size, 0.6 * size, 14, 0.7);
    mark.late = true;
    mark.ry = Math.random() * Math.PI;
    this.scorch.add(mark);
  }

  /** ICBM: a white streak arcing high from the silo to the target. */
  /** A missile from its silo to (tx, tz): `size` scales the body; `low` flies it flat (a cruise missile) instead of on a high arc. */
  launch(x: number, z: number, tx: number, tz: number, ticks: number, tickMs: number, size = 1, low = false) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.8, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ece3cf' }));
    mesh.scale.setScalar(size);
    const from = new THREE.Vector3(x, this.ground(x, z) + 0.5, z);
    const to = new THREE.Vector3(tx, this.ground(tx, tz), tz);
    mesh.position.copy(from);
    this.group.add(mesh);
    this.missiles.push({ kind: 'nuke', weapon: null, body: null, mesh, pos: from.clone(), dir: new THREE.Vector3(0, 1, 0), from, target: -1, last: to, t: 0, delay: 0, dur: (ticks * tickMs) / 1000, arc: low ? 3 : 26 * Math.max(0.6, size), trail: 0 });
  }

  /** A missile stopped by a Missile Shield: a burst high over the target. */
  intercept(x: number, z: number) {
    const g = this.ground(x, z);
    this.solo(this.puffGeo, '#fff6dc', x, g + 14, z, 0.4, 0.2, 2.2, 0.8);
    this.solo(this.puffGeo, '#9fb8c8', x, g + 14, z, 1.6, 0.4, 2.8, 0.5);
  }

  private solo(geo: THREE.BufferGeometry, color: string, x: number, y: number, z: number, dur: number, s0: number, s1: number, opacity: number, basic = true) {
    const mat = basic
      ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
      : new THREE.MeshLambertMaterial({ color, transparent: true, opacity, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.setScalar(s0);
    this.group.add(m);
    this.solos.push({ obj: m, t: 0, dur, s0, s1, opacity });
  }

  /** Nuclear blast: flash, fireball, mushroom and shock ring, sized to the blast radius (tiles). */
  nuke(x: number, z: number, radius = 6) {
    const g = this.ground(x, z);
    const k = radius / 6;
    this.solo(this.puffGeo, '#fff6dc', x, g + 1 * k, z, 0.5, 0.2, 6.2 * k, 0.6);
    this.solo(this.puffGeo, '#e8a34f', x, g + 1.5 * k, z, 1.6, 0.2, 4.7 * k, 0.6);
    this.solo(new THREE.CylinderGeometry(0.25, 0.4, 1, 10).translate(0, 0.5, 0), '#8a8072', x, g, z, 4.5, 0.2 * k, 3.4 * k, 0.6, false);
    this.solo(this.puffGeo, '#9b8f7a', x, g + 4.5 * k, z, 4.5, 0.2, 3.6 * k, 0.6, false);
    this.solo(this.ringGeo, '#f3e2a8', x, g + 0.2, z, 1.8, 0.2, 14.2 * k, 0.6);
  }

  /** Dust puff; buildings get a bigger, slower cloud with an explosion. */
  death(kind: number, x: number, z: number) {
    const def = ENTITY_DEFS[kind as EntityKind];
    const big = def?.building ? def.footprint * 0.6 : 0.45;
    const g = this.ground(x, z);
    this.puff(new THREE.Vector3(x, g + big * 0.3, z), def?.building ? '#9a8c78' : '#b5a68c', 0.2, 0.2 + big, def?.building ? 1.6 : 0.7, 0.6, new THREE.Vector3(0, 0.2, 0));
    if (def?.building) this.explosion(x, z, 0.4 + def.footprint * 0.25);
    else if (def?.armor === 'armor') this.explosion(x, z, 0.7);
  }

  /** Expanding ring in the capturing player's color. */
  capture(x: number, z: number, color: string) {
    this.solo(this.ringGeo, color, x, this.ground(x, z) + 0.1, z, 1.6, 0.5, 9.5, 0.9);
  }

  /** `camera` sets the size of the glow sprites; pass the camera being rendered. */
  update(dt: number, camera?: THREE.PerspectiveCamera) {
    if (camera) {
      // Points are sized in world units: pixels per unit at depth 1 for this view.
      const h = window.innerHeight * Math.min(2, window.devicePixelRatio || 1);
      this.glow.material.uniforms.uScale.value = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    }
    for (const b of Object.values(this.bodies)) b.begin();
    const prev = new THREE.Vector3();
    this.missiles = this.missiles.filter((m) => {
      if (m.delay > 0) { m.delay -= dt; return true; }
      m.t += dt;
      const t = m.target >= 0 ? this.ents.ents.get(m.target) : undefined;
      if (t) m.last.set(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz);
      const k = Math.min(1, m.t / Math.max(0.05, m.dur));
      prev.copy(m.pos);
      m.pos.lerpVectors(m.from, m.last, k);
      m.pos.y += Math.sin(k * Math.PI) * m.arc;
      const d = m.pos.clone().sub(prev);
      if (d.lengthSq() > 1e-10) m.dir.copy(d.normalize());
      // Rockets and big shells leave a trail.
      if (m.weapon === 'rocket' || m.kind === 'nuke' || (m.kind === 'shell' && m.weapon !== 'grenade')) {
        m.trail -= dt;
        if (m.trail <= 0) {
          const rocket = m.weapon === 'rocket' || m.kind === 'nuke';
          m.trail = rocket ? 0.025 : 0.06;
          if (m.weapon === 'rocket') this.flash(m.pos, '#ffb85c', 0.12, 0.05, 0.08);
          if (!this.smoke.full) this.puff(m.pos, rocket ? '#d9d4ca' : '#8f877c', m.weapon === 'rocket' ? 0.05 : 0.03, m.weapon === 'rocket' ? 0.28 : 0.12, m.weapon === 'rocket' ? 1.1 : 0.5, 0.45, new THREE.Vector3(0, 0.15, 0));
        }
      }
      if (k >= 1) {
        if (m.mesh) this.group.remove(m.mesh);
        if (m.kind !== 'nuke') this.impact(m);
        return false;
      }
      if (m.mesh) {
        m.mesh.position.copy(m.pos);
        m.mesh.lookAt(m.pos.clone().add(m.dir));
      } else if (m.body) this.bodies[m.body].push(m.pos, m.dir);
      return true;
    });
    for (const b of Object.values(this.bodies)) b.end();
    const ground = (x: number, z: number) => this.ground(x, z);
    this.smoke.update(dt, ground);
    this.debris.update(dt, ground);
    this.scorch.update(dt, ground);
    this.glow.update(dt);
    this.solos = this.solos.filter((p) => {
      p.t += dt;
      const k = p.t / p.dur;
      const mat = p.obj.material as THREE.MeshBasicMaterial;
      if (k >= 1) { this.group.remove(p.obj); mat.dispose(); return false; }
      p.obj.scale.setScalar(p.s0 + (p.s1 - p.s0) * (1 - (1 - k) * (1 - k)));
      mat.opacity = p.opacity * (1 - k);
      return true;
    });
  }
}
