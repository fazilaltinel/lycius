import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { EntityRenderer } from './entities';
import { sampleHeight, WATER_Y } from './terrain';
import { BLAST, MUZZLE, Weapon } from './weapons';

type MissileKind = 'arrow' | 'stone' | 'shot' | 'shell' | 'nuke';

interface Missile {
  kind: MissileKind;
  weapon: Weapon | null;
  mesh: THREE.Object3D;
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

/** A short-lived mesh or sprite: grows, drifts, fades. */
interface Particle {
  obj: THREE.Mesh | THREE.Sprite;
  t: number;
  dur: number;
  /** Scale at the start and the end. */
  s0: number;
  s1: number;
  opacity: number;
  vel?: THREE.Vector3;
  /** Downward pull (debris). */
  gravity?: number;
  spin?: number;
  /** Fade curve: 'out' fades from the start, 'late' holds then fades (scorch marks). */
  fade?: 'out' | 'late';
}

const MAX_PARTICLES = 900;

/** A soft round glow for flashes and fireballs (additive sprites). */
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

/** Missiles in flight and short-lived combat effects. All visual only. */
export class Effects {
  readonly group = new THREE.Group();
  /** Called when an explosive lands, for the impact sound. */
  onImpact: ((weapon: Weapon, x: number, z: number) => void) | null = null;
  private missiles: Missile[] = [];
  private parts: Particle[] = [];
  private glow = glowTexture();
  private scorchTex = scorchTexture();
  private arrowGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4).rotateX(Math.PI / 2);
  private stoneGeo = new THREE.DodecahedronGeometry(0.13, 0);
  private arrowMat = new THREE.MeshBasicMaterial({ color: '#3b2f24' });
  private stoneMat = new THREE.MeshLambertMaterial({ color: '#8d8578', flatShading: true });
  private shellGeo = new THREE.SphereGeometry(0.05, 6, 4);
  private shellMat = new THREE.MeshBasicMaterial({ color: '#2b2622' });
  private tracerGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.55, 4).rotateX(Math.PI / 2);
  private tracerMat = new THREE.MeshBasicMaterial({ color: '#ffe3a0', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  private rocketGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.32, 6).rotateX(Math.PI / 2);
  private rocketMat = new THREE.MeshBasicMaterial({ color: '#d9d2c4' });
  private bombGeo = new THREE.CapsuleGeometry(0.06, 0.18, 3, 6).rotateX(Math.PI / 2);
  private puffGeo = new THREE.IcosahedronGeometry(1, 1);
  private chunkGeo = new THREE.BoxGeometry(0.08, 0.06, 0.07);
  private ringGeo = new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2);
  private discGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);

  constructor(private map: MapData, private ents: EntityRenderer) {}

  private ground(x: number, z: number) {
    return Math.max(sampleHeight(this.map, x, z), WATER_Y);
  }

  private room() {
    return this.parts.length < MAX_PARTICLES;
  }

  private add(p: Particle) {
    this.group.add(p.obj);
    this.parts.push(p);
  }

  /** An additive glow sprite (flash, fireball, sparks). */
  private flash(pos: THREE.Vector3, color: string, s0: number, s1: number, dur: number, opacity = 1) {
    const mat = new THREE.SpriteMaterial({ map: this.glow, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(s0);
    this.add({ obj: sp, t: 0, dur, s0, s1, opacity });
  }

  /** A smoke or dust puff that rises and drifts. */
  private puff(pos: THREE.Vector3, color: string, s0: number, s1: number, dur: number, opacity: number, vel?: THREE.Vector3) {
    if (!this.room()) return;
    const mat = new THREE.MeshLambertMaterial({ color, transparent: true, opacity, depthWrite: false, flatShading: true });
    const m = new THREE.Mesh(this.puffGeo, mat);
    m.position.copy(pos);
    m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    m.scale.setScalar(s0);
    this.add({ obj: m, t: 0, dur, s0, s1, opacity, vel });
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

    // Muzzle flash and powder smoke.
    const mz = MUZZLE[weapon];
    if (mz) {
      this.flash(from, mz.color, mz.size * 0.6, mz.size * 1.4, weapon === 'mg' || weapon === 'burst' ? 0.05 : 0.09);
      if (mz.smoke > 0.3 && this.room()) {
        const drift = new THREE.Vector3((Math.random() - 0.5) * 0.15, 0.35, (Math.random() - 0.5) * 0.15);
        this.puff(from.clone(), '#e2ddd2', 0.12 * mz.smoke, 0.75 * mz.smoke, 1.6 + mz.smoke * 1.4, 0.55, drift);
        if (weapon === 'cannon' || weapon === 'artillery' || weapon === 'tank') {
          // Blast dust kicked up around the gun.
          const g = new THREE.Vector3(from.x, this.ground(from.x, from.z) + 0.1, from.z);
          for (let k = 0; k < 3; k++) {
            const a = Math.random() * Math.PI * 2;
            this.puff(g.clone(), '#b5a68c', 0.1, 0.45, 0.9, 0.4, new THREE.Vector3(Math.cos(a) * 0.9, 0.15, Math.sin(a) * 0.9));
          }
        }
      } else if (mz.smoke > 0) {
        this.puff(from.clone(), '#d8d4ca', 0.05, 0.22, 0.6, 0.35, new THREE.Vector3(0, 0.3, 0));
      }
    }

    // The round itself.
    const rounds = weapon === 'mg' ? 3 : weapon === 'burst' ? 3 : 1;
    for (let r = 0; r < rounds; r++) {
      let mesh: THREE.Object3D;
      let kind: MissileKind = missile;
      if (weapon === 'rifle' || weapon === 'mg' || weapon === 'burst' || weapon === 'musket') mesh = new THREE.Mesh(this.tracerGeo, this.tracerMat);
      else if (weapon === 'rocket') mesh = new THREE.Mesh(this.rocketGeo, this.rocketMat);
      else if (weapon === 'bomb') mesh = new THREE.Mesh(this.bombGeo, this.shellMat);
      else if (missile === 'arrow') mesh = new THREE.Mesh(this.arrowGeo, this.arrowMat);
      else if (missile === 'stone') mesh = new THREE.Mesh(this.stoneGeo, this.stoneMat);
      else mesh = new THREE.Mesh(this.shellGeo, this.shellMat);
      if (weapon === 'grenade') kind = 'shell';
      mesh.position.copy(from);
      mesh.visible = r === 0;
      this.group.add(mesh);
      const spread = r ? new THREE.Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3) : new THREE.Vector3();
      this.missiles.push({
        kind, weapon, mesh, from: from.clone(), target, t: 0, delay: r * 0.07, dur,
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
    if (m.kind === 'shot' && this.room()) {
      const t = this.ents.ents.get(m.target);
      const hard = t && (ENTITY_DEFS[t.kind].armor === 'armor' || ENTITY_DEFS[t.kind].building || ENTITY_DEFS[t.kind].naval);
      if (hard) this.flash(m.last.clone(), '#ffd98a', 0.08, 0.25, 0.08);
      else this.puff(new THREE.Vector3(x, this.ground(x, z) + 0.05, z), '#a8977a', 0.04, 0.2, 0.45, 0.45, new THREE.Vector3(0, 0.4, 0));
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
    for (let k = 0; k < Math.round(6 * size) && this.room(); k++) {
      const m = new THREE.Mesh(this.chunkGeo, new THREE.MeshLambertMaterial({ color: k % 2 ? '#5b4a39' : '#3d342c', transparent: true, opacity: 1 }));
      m.position.set(x, g + 0.15, z);
      const a = Math.random() * Math.PI * 2, sp = (1 + Math.random() * 1.6) * size;
      this.add({ obj: m, t: 0, dur: 1.0, s0: 1, s1: 0.8, opacity: 1, vel: new THREE.Vector3(Math.cos(a) * sp, (2.5 + Math.random() * 2) * size, Math.sin(a) * sp), gravity: 9, spin: 8, fade: 'late' });
    }
    // Scorched ground that fades slowly.
    const mark = new THREE.Mesh(this.discGeo, new THREE.MeshBasicMaterial({ map: this.scorchTex, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    mark.position.set(x, g + 0.03, z);
    mark.rotation.y = Math.random() * Math.PI;
    this.add({ obj: mark, t: 0, dur: 14, s0: 0.55 * size, s1: 0.6 * size, opacity: 0.7, fade: 'late' });
  }

  /** ICBM: a white streak arcing high from the silo to the target. */
  launch(x: number, z: number, tx: number, tz: number, ticks: number, tickMs: number) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.8, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ece3cf' }));
    const from = new THREE.Vector3(x, this.ground(x, z) + 0.5, z);
    const to = new THREE.Vector3(tx, this.ground(tx, tz), tz);
    this.group.add(mesh);
    this.missiles.push({ kind: 'nuke', weapon: null, mesh, from, target: -1, last: to, t: 0, delay: 0, dur: (ticks * tickMs) / 1000, arc: 26, trail: 0 });
  }

  /** Nuclear blast: flash, fireball, mushroom and shock ring. */
  nuke(x: number, z: number) {
    const g = this.ground(x, z);
    const add = (geo: THREE.BufferGeometry, color: string, y: number, dur: number, grow: number, basic = true) => {
      const mat = basic
        ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false })
        : new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, g + y, z);
      m.scale.setScalar(0.01);
      this.add({ obj: m, t: 0, dur, s0: 0.2, s1: 0.2 + grow, opacity: 0.6 });
    };
    add(this.puffGeo, '#fff6dc', 1, 0.5, 6);
    add(this.puffGeo, '#e8a34f', 1.5, 1.6, 4.5);
    add(new THREE.CylinderGeometry(0.25, 0.4, 1, 10).translate(0, 0.5, 0), '#8a8072', 0, 4.5, 3.2, false);
    add(this.puffGeo, '#9b8f7a', 4.5, 4.5, 3.4, false);
    add(this.ringGeo, '#f3e2a8', 0.2, 1.8, 14);
  }

  /** Dust puff; buildings get a bigger, slower cloud with some debris. */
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
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, this.ground(x, z) + 0.1, z);
    this.add({ obj: mesh, t: 0, dur: 1.6, s0: 0.5, s1: 9.5, opacity: 0.9 });
  }

  update(dt: number) {
    const dir = new THREE.Vector3();
    this.missiles = this.missiles.filter((m) => {
      if (m.delay > 0) {
        m.delay -= dt;
        if (m.delay <= 0) m.mesh.visible = true;
        return true;
      }
      m.t += dt;
      const t = m.target >= 0 ? this.ents.ents.get(m.target) : undefined;
      if (t) m.last.set(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz);
      const k = Math.min(1, m.t / Math.max(0.05, m.dur));
      const prev = m.mesh.position.clone();
      m.mesh.position.lerpVectors(m.from, m.last, k);
      m.mesh.position.y += Math.sin(k * Math.PI) * m.arc;
      dir.subVectors(m.mesh.position, prev);
      if (dir.lengthSq() > 1e-8) m.mesh.lookAt(m.mesh.position.clone().add(dir));
      // Rockets and big shells leave a trail.
      if (m.weapon === 'rocket' || m.kind === 'nuke' || (m.kind === 'shell' && m.weapon !== 'grenade')) {
        m.trail -= dt;
        if (m.trail <= 0) {
          m.trail = m.weapon === 'rocket' || m.kind === 'nuke' ? 0.025 : 0.06;
          if (m.weapon === 'rocket') this.flash(m.mesh.position.clone(), '#ffb85c', 0.12, 0.05, 0.08);
          this.puff(m.mesh.position.clone(), m.weapon === 'rocket' || m.kind === 'nuke' ? '#d9d4ca' : '#8f877c',
            m.weapon === 'rocket' ? 0.05 : 0.03, m.weapon === 'rocket' ? 0.28 : 0.12, m.weapon === 'rocket' ? 1.1 : 0.5, 0.45, new THREE.Vector3(0, 0.15, 0));
        }
      }
      if (k >= 1) {
        this.group.remove(m.mesh);
        if (m.kind !== 'nuke') this.impact(m);
        return false;
      }
      return true;
    });
    this.parts = this.parts.filter((p) => {
      p.t += dt;
      const k = p.t / p.dur;
      const mat = p.obj.material as THREE.Material & { opacity: number };
      if (k >= 1) {
        this.group.remove(p.obj);
        mat.dispose();
        return false;
      }
      const ease = 1 - (1 - k) * (1 - k);
      p.obj.scale.setScalar(p.s0 + (p.s1 - p.s0) * ease);
      if (p.vel) {
        if (p.gravity) p.vel.y -= p.gravity * dt;
        else p.vel.multiplyScalar(Math.max(0, 1 - dt * 1.2)); // smoke slows as it spreads
        p.obj.position.addScaledVector(p.vel, dt);
        if (p.gravity) {
          const floor = this.ground(p.obj.position.x, p.obj.position.z) + 0.03;
          if (p.obj.position.y < floor) { p.obj.position.y = floor; p.vel.set(0, 0, 0); p.gravity = 0; p.spin = 0; }
        }
      }
      if (p.spin) { p.obj.rotation.x += p.spin * dt; p.obj.rotation.z += p.spin * 0.7 * dt; }
      mat.opacity = p.opacity * (p.fade === 'late' ? Math.min(1, (1 - k) * 3) : 1 - k);
      return true;
    });
  }
}
