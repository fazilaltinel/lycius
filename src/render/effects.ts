import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { Particles, Shape } from './particles';
import type { EntityRenderer, RenderEnt } from './entities';
import { sampleHeight, WATER_Y } from './terrain';
import { BLAST, MUZZLE, Weapon } from './weapons';

type MissileKind = 'arrow' | 'stone' | 'shot' | 'shell' | 'nuke';
type Body = 'arrow' | 'stone' | 'shell' | 'tracer' | 'rocket' | 'bomb' | 'launch';

interface Missile {
  kind: MissileKind;
  weapon: Weapon | null;
  body: Body;
  gen: number;
  size: number;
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

// A broken corner and a slanted top keep loose stone from looking like perfect cubes.
function brokenStone() {
  const geo = new THREE.BoxGeometry();
  const v = geo.attributes.position;
  for (let i = 0; i < v.count; i++) {
    const x = v.getX(i), z = v.getZ(i);
    if (v.getY(i) > 0) v.setXYZ(i, x * .81 + .055, .33 - .29 * x + .18 * z, z * (x > 0 ? .48 : .94));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Fragments tumble, settle on the heightfield and shrink into the dust. */
class Rubble {
  readonly mesh = new THREE.InstancedMesh(brokenStone(), new THREE.MeshLambertMaterial({ flatShading: true }), 384);
  private items: { pos: THREE.Vector3; speed: THREE.Vector3; color: THREE.Color;
    age: number; life: number; size: number; length: number; angle: number; spin: number }[] = [];
  private count = 0;
  private matrix = new THREE.Matrix4();
  private scale = new THREE.Vector3();

  constructor(parent: THREE.Object3D, private map: MapData) {
    this.mesh.name = 'Rubble';
    this.mesh.count = 0;
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    parent.add(this.mesh);
  }

  scatter(x: number, y: number, z: number, size: number, masonry: boolean) {
    const n = Math.round(size * (masonry ? 36 : 5));
    for (let i = 0; i < n && this.count < this.mesh.instanceMatrix.count; i++) {
      const p = this.items[this.count++] ??= {
        pos: new THREE.Vector3(), speed: new THREE.Vector3(), color: new THREE.Color(),
        age: 0, life: 0, size: 0, length: 0, angle: 0, spin: 0,
      };
      const near = masonry && i % 3 !== 0;
      const a = Math.random() * Math.PI * 2;
      const speed = size * (near ? Math.random() * .32 : .31 + Math.random() * 1.43);
      const radius = masonry ? Math.random() * size * .54 : 0;
      p.pos.set(x + radius * Math.cos(a), y + .14, z + radius * Math.sin(a));
      p.speed.set(Math.cos(a) * speed, (1.4 + Math.random() * 2.6) * Math.sqrt(size), Math.sin(a) * speed);
      p.color.set(masonry ? i % 3 ? '#aa967b' : '#714a38' : '#493831').multiplyScalar(.55 + Math.random() * .67);
      p.age = masonry ? -(near ? .48 : .11) - Math.random() * .24 : 0;
      p.life = masonry ? 7 + Math.random() * 5 : 1.3 + Math.random() * 1.2;
      p.size = (near ? .17 : masonry ? .09 : .045) * (.51 + Math.random()) * Math.sqrt(size);
      p.length = masonry && i % 7 === 0 ? 3.7 : 1 + Math.random() * .77;
      p.angle = a; p.spin = 5 + Math.random() * 9;
    }
  }

  update(dt: number) {
    let n = 0;
    for (let i = 0; i < this.count;) {
      const p = this.items[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.items[i] = this.items[--this.count];
        this.items[this.count] = p;
        continue;
      }
      i++;
      if (p.age < 0) continue;
      if (p.spin) {
        p.speed.y -= dt * 10;
        p.pos.addScaledVector(p.speed, dt);
        const floor = sampleHeight(this.map, p.pos.x, p.pos.z) + p.size * .34;
        if (p.pos.y <= floor) { p.pos.y = floor; p.spin = 0; }
        p.angle += dt * p.spin;
      }
      const s = p.size * Math.min(1, (p.life - p.age) * 2);
      this.matrix.makeRotationY(p.angle).multiply(this.roll.makeRotationX(p.spin ? p.angle : .12));
      this.matrix.scale(this.scale.set(p.length * s, .85 * s, s)).setPosition(p.pos);
      this.matrix.elements[13] -= (p.size - s) * .34;
      this.mesh.setMatrixAt(n, this.matrix);
      this.mesh.setColorAt(n++, p.color);
    }
    this.mesh.visible = n > 0;
    this.mesh.count = n;
    if (n) this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true;
  }
  private roll = new THREE.Matrix4();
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
  push(pos: THREE.Vector3, dir: THREE.Vector3, size: number) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    if (dir.lengthSq() > 1e-10) this.q.setFromUnitVectors(this.fwd, dir);
    this.m.compose(pos, this.q, this.one.setScalar(size));
    this.mesh.setMatrixAt(this.n++, this.m);
  }
  end() { this.mesh.count = this.n; this.mesh.visible = this.n > 0; if (this.n) this.mesh.instanceMatrix.needsUpdate = true; }
}

/** Combat and destruction effects are visual only. Reuse one draw per layer. */
export class Effects {
  readonly group = new THREE.Group();
  /** Called when an explosive lands, for the impact sound. */
  onImpact: ((weapon: Weapon, x: number, z: number) => void) | null = null;
  private missiles: Missile[] = [];
  private spare: Missile[] = [];
  private aim = new THREE.Vector3();
  private source = new THREE.Vector3();
  private rings = new Particles(this.group, 'Capture', 32, 2);
  private marks = new Particles(this.group, 'Ground marks', 192, 1);
  private smoke = new Particles(this.group, 'Smoke', 1050, 3);
  private flames = new Particles(this.group, 'Flames', 256, 4);
  private glow = new Particles(this.group, 'Sparks', 640, 5, true);
  private debris: Rubble;
  private dust: string;
  private prev = new THREE.Vector3();
  private delta = new THREE.Vector3();
  private bodies: Record<Body, BodyPool> = {
    launch: new BodyPool(new THREE.CylinderGeometry(.06, .1, .8, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ece3cf' }), 64),
    arrow: new BodyPool(new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#3b2f24' }), 400),
    stone: new BodyPool(new THREE.DodecahedronGeometry(0.13, 0), new THREE.MeshLambertMaterial({ color: '#8d8578', flatShading: true }), 100),
    shell: new BodyPool(new THREE.SphereGeometry(0.05, 6, 4), new THREE.MeshBasicMaterial({ color: '#2b2622' }), 300),
    tracer: new BodyPool(new THREE.CylinderGeometry(0.014, 0.014, 0.55, 4).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffe3a0', transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }), 600),
    rocket: new BodyPool(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d9d2c4' }), 150),
    bomb: new BodyPool(new THREE.CapsuleGeometry(0.06, 0.18, 3, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2b2622' }), 60),
  };

  private batches = Object.values(this.bodies);

  constructor(private map: MapData, private ents: EntityRenderer) {
    this.dust = map.climate === 'snow' ? '#e1ebee' : map.climate === 'arid' ? '#d5b888' : '#bba688';
    this.debris = new Rubble(this.group, map);
    ents.onAirSmoke = (x,y,z) => {
      this.smoke.emit(Shape.Smoke,x,y,z,'#433f3c',.18,.85,.96,.78)?.move(.07,.48,.04);
    };
    ents.onAirImpact = (x,z) => this.explosion(x,z,.86);
    for (const b of this.batches) this.group.add(b.mesh);
  }

  private ground(x: number, z: number) {
    return Math.max(sampleHeight(this.map, x, z), WATER_Y);
  }

  private flash(pos: THREE.Vector3, color: string, s0: number, s1: number, dur: number, opacity = 1) {
    this.glow.emit(Shape.Flash, pos.x, pos.y, pos.z, color, s0, s1, dur, opacity);
  }

  /** Rising smoke in the menu film shares the battlefield wind. */
  plume(x: number, y: number, z: number, color: string, size: number, life: number) {
    this.smoke.emit(Shape.Smoke, x, y, z, color, size * .52, size * 2, life, .62)?.move(.06, .62, .02);
  }

  private targetPosition(p: THREE.Vector3, t: RenderEnt) {
    if (t.airY !== undefined) return p.set(t.airX!, t.airY, t.airZ!);
    return p.set(t.rx, this.ground(t.rx, t.rz) + .5, t.rz);
  }

  /** Where a unit's weapon is: in the air for aircraft, on deck for ships, at chest height on land. */
  private muzzle(src: number, x: number, z: number, toward: THREE.Vector3): THREE.Vector3 {
    const e = this.ents.ents.get(src);
    const def = e ? ENTITY_DEFS[e.kind] : undefined;
    const p = this.source;
    if (e && def?.air && e.airY !== undefined) p.set(e.airX!, e.airY, e.airZ!);
    else {
      const px = e ? e.rx : x, pz = e ? e.rz : z;
      const h = def?.naval ? 0.75 : def?.armor === 'armor' ? 0.55 : def?.armor === 'siege' ? 0.5 : def?.building ? 1.4 : 0.72;
      p.set(px, (def?.naval ? WATER_Y : sampleHeight(this.map, px, pz)) + h, pz);
    }
    // A little way toward the target, so the flash sits at the barrel's end.
    const d = this.delta.subVectors(toward, p).setY(0);
    if (d.lengthSq() > 1e-6) p.add(d.normalize().multiplyScalar(def?.armor === 'armor' || def?.naval ? 0.55 : 0.3));
    return p;
  }

  private round(kind: MissileKind, body: Body, weapon: Weapon | null, from: THREE.Vector3, aim: THREE.Vector3,
    dur: number, arc: number, target?: RenderEnt, delay = 0, size = 1) {
    const m = this.spare.pop() ?? {
      pos: new THREE.Vector3(), dir: new THREE.Vector3(), from: new THREE.Vector3(), last: new THREE.Vector3(),
      kind, body, weapon, dur, arc, delay, size, target: -1, gen: -1, t: 0, trail: 0,
    };
    m.pos.copy(from); m.from.copy(from); m.last.copy(aim);
    m.dir.subVectors(aim, from).normalize();
    m.kind = kind; m.body = body; m.weapon = weapon;
    m.target = target?.id ?? -1; m.gen = target?.gen ?? -1;
    m.t = m.trail = 0; m.dur = dur; m.arc = arc; m.delay = delay; m.size = size;
    this.missiles.push(m);
  }

  /** Start a visual volley from a snapshot event. */
  shot(missile: 'arrow' | 'stone' | 'shot' | 'shell', weapon: Weapon, src: number, x: number, z: number, target: number, ticks: number, tickMs: number) {
    const t = this.ents.ents.get(target);
    if (!t) return;
    const aim = this.targetPosition(this.aim, t);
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
        this.smoke.emit(Shape.Smoke, from.x, from.y, from.z, '#e2ddd2', .2 * mz.smoke, 1.48 * mz.smoke,
          1.42 + mz.smoke, .64)?.move(.03, .39, .06);
        if ((weapon === 'cannon' || weapon === 'artillery' || weapon === 'tank') && sampleHeight(this.map, from.x, from.z) > WATER_Y) {
          this.dustRing(from.x, this.ground(from.x, from.z), from.z, .47);
        }
      } else if (!busy && mz.smoke > 0) {
        this.smoke.emit(Shape.Smoke, from.x, from.y, from.z, '#d8d4ca', .1, .44, .6, .42)?.move(0, .3, 0);
      }
    }

    // The round itself.
    const rounds = weapon === 'mg' ? 3 : weapon === 'burst' ? 3 : 1;
    const body: Body = weapon === 'rifle' || weapon === 'mg' || weapon === 'burst' || weapon === 'musket' ? 'tracer'
      : weapon === 'rocket' ? 'rocket' : weapon === 'bomb' ? 'bomb'
      : missile === 'arrow' ? 'arrow' : missile === 'stone' ? 'stone' : 'shell';
    const arc = weapon === 'bomb' ? 0 : missile === 'stone' ? .35 : missile === 'shot' ? .01
      : weapon === 'rocket' ? .08 : missile === 'shell' ? .18 : .12;
    for (let r = 0; r < rounds; r++) {
      this.round(weapon === 'grenade' ? 'shell' : missile, body, weapon, from, aim, dur, arc * dist, t, r * .07);
    }
  }

  private impact(m: Missile) {
    const { x, y, z } = m.last;
    const w = m.weapon;
    const blast = w ? BLAST[w] ?? 0 : m.kind === 'shell' ? 0.8 : 0;
    const high = y > this.ground(x, z) + .95;
    if (blast) {
      if (high) this.burst(x, y, z, blast * .78);
      else if (m.kind === 'stone') this.rubbleCloud(x, z, blast);
      else this.explosion(x, z, blast);
      this.onImpact?.(w ?? 'cannon', x, z);
      return;
    }
    if (m.kind !== 'shot' && m.kind !== 'arrow') return;
    const t = this.ents.ents.get(m.target);
    const def = t && ENTITY_DEFS[t.kind];
    if (high || def?.armor === 'armor' || def?.building || def?.naval) {
      this.sparks(x, y, z, .34, 3);
    } else if (!this.smoke.full) {
      this.smoke.emit(Shape.Smoke, x, this.ground(x, z) + .09, z, this.dust, .1, .48, .44, .57)?.move(0, .4, 0);
    }
  }

  private sparks(x: number, y: number, z: number, size: number, count: number) {
    for (let i = 0; i < count && !this.glow.full; i++) {
      const a = Math.random() * Math.PI * 2, speed = (1.6 + Math.random() * 3.1) * Math.sqrt(size);
      this.glow.emit(Shape.Spark, x, y, z, i % 3 ? '#ffb358' : '#ffe2a1',
        .07 * Math.sqrt(size), .018, .18 + Math.random() * .45 * size, 1)
        ?.move(Math.cos(a) * speed, (.3 + Math.random()) * speed, Math.sin(a) * speed, 8);
    }
  }

  private burst(x: number, y: number, z: number, size: number) {
    this.glow.emit(Shape.Flash, x, y, z, '#ffdfa4', 1.3 * size, 3.2 * size, .16, .96);
    this.sparks(x, y, z, size, Math.round(11 * size));
    for (let i = 0; i < 5; i++) {
      const a = i * 2.4 + x, dx = Math.cos(a) * size, dz = Math.sin(a) * size;
      const h = i === 0 ? 1.26 : .63 + .55 * Math.random();
      this.flames.emit(Shape.Fire, x + dx * .17, y, z + dz * .17, '#ffffff',
        .53 * size, size * h * 1.64, .39 + i * .078, .98, i * .032)?.move(dx * .78, h * size, dz * .78);
      if (i < 3) this.smoke.emit(Shape.Smoke, x + dx * .25, y, z + dz * .25, i ? '#645c55' : '#393534',
        .38 * size, (1.68 + i * .47) * size, 1.93 + i * .54, .81, .06 + i * .106)
        ?.move(dx * .51, (.62 + i * .5) * size, dz * .51);
    }
  }

  private dustRing(x: number, y: number, z: number, size: number, delay = 0) {
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + Math.random() * .48;
      const speed = size * (1.33 + Math.random());
      this.smoke.emit(Shape.Smoke, x, y + .11, z, this.dust, .23 * size, 1.47 * size, 1.44, .63, delay)
        ?.move(Math.cos(a) * speed, .14, Math.sin(a) * speed);
    }
  }

  private splash(x: number, z: number, size: number) {
    for (let i = 0; i < 12; i++) {
      const a = i * 2.4, speed = (.35 + Math.random() * 1.63) * size;
      const dx = Math.cos(a) * speed, dz = Math.sin(a) * speed;
      const up = (2.25 + Math.random() * 3.34) * Math.sqrt(size);
      this.smoke.emit(Shape.Smoke, x, WATER_Y + .08, z, '#e0f2f4', .13 * size, .83 * size, up * .23, .85)
        ?.move(dx, up, dz, 9);
      this.glow.emit(Shape.Spark, x, WATER_Y + .15, z, '#e9fcff', .066, .024, up * .24, .9)
        ?.move(dx * 1.4, up * 1.21, dz * 1.4, 9);
    }
    for (let i = 0; i < 2; i++) this.marks.emit(Shape.Foam, x, WATER_Y + .042, z, '#e9fbfa',
      size * .53, size * (4.6 - i), 1.84, .9, i * .34);
  }

  private scorch(x: number, y: number, z: number, size: number) {
    if (this.marks.full) return;
    const dx = sampleHeight(this.map, x + .5, z) - sampleHeight(this.map, x - .5, z);
    const dz = sampleHeight(this.map, x, z - .5) - sampleHeight(this.map, x, z + .5);
    this.marks.emit(Shape.Scorch, x, y + .038, z, '#3e3026', size * 1.92, size * 2.12, 14, .92)?.move(dx, 0, dz);
  }

  /** Impacts displace spray on water and leave a fading, terrain-aligned mark on land. */
  explosion(x: number, z: number, size = .8) {
    const y = sampleHeight(this.map, x, z);
    if (y < WATER_Y) {
      this.splash(x, z, size);
      this.glow.emit(Shape.Flash, x, WATER_Y + .2, z, '#ffdd99', .67 * size, 1.94 * size, .14, .90);
      return;
    }
    this.burst(x, y + .28 * size, z, size);
    this.dustRing(x, y, z, size);
    this.debris.scatter(x, y, z, size, false);
    this.scorch(x, y, z, size);
  }

  private rubbleCloud(x: number, z: number, size: number, building = false) {
    const y = sampleHeight(this.map, x, z);
    if (y < WATER_Y) return this.splash(x, z, size);
    this.dustRing(x, y, z, size, building ? .32 : 0);
    this.debris.scatter(x, y, z, size, building);
    if (!building) return;
    this.scorch(x, y, z, size * 1.48);
    this.burst(x, y + size * .58, z, size * .83);
    for (let i = 0; i < 12; i++) {
      const dx = Math.cos(i * 2.4) * size * .62, dz = Math.sin(i * 2.4) * size * .62;
      this.smoke.emit(Shape.Smoke, x + dx, y + .22, z + dz, i < 7 ? this.dust : '#544e46',
        .53 * size, 1.96 * size, 2.4 + i * .24, .75, .22 + i * .088)?.move(dx * .8, .36 + i * .09, dz * .8);
      this.flames.emit(Shape.Fire, x + dx * .7, y + .14, z + dz * .7, '#ffffff',
        .31 * size, .66 * size, .87, .87, .48 + i * .16)?.move(.09, .5, .03);
    }
  }

  /** A missile from its silo to (tx, tz): `size` scales the body; `low` flies it flat (a cruise missile) instead of on a high arc. */
  launch(x: number, z: number, tx: number, tz: number, ticks: number, tickMs: number, size = 1, low = false) {
    this.source.set(x, this.ground(x, z) + .5, z);
    this.aim.set(tx, this.ground(tx, tz), tz);
    this.round('nuke', 'launch', null, this.source, this.aim, ticks * tickMs / 1000,
      low ? 3 : 26 * Math.max(.6, size), undefined, 0, size);
  }

  /** An aerial flash with suspended smoke. */
  intercept(x: number, z: number) {
    this.burst(x, this.ground(x, z) + 14, z, 1.8);
  }

  /** A large burst with a rising stem, spreading crown and travelling front. */
  nuke(x: number, z: number, radius = 6) {
    const y = this.ground(x, z);
    this.explosion(x, z, radius * .52);
    this.glow.emit(Shape.Flash, x, y + .2, z, '#ffefcc', radius, radius * 3.2, .56, .93);
    this.dustRing(x, y, z, radius * 1.39, .11);
    for (let i = 0; i < 10; i++) {
      this.smoke.emit(Shape.Smoke, x, y + i * radius * .07, z, '#796b57', radius * .15, radius * .61,
        5.4, .88, i * .07)?.move(.04, .81, 0);
    }
    for (let i = 0; i < 21; i++) {
      const dx = Math.cos(i * 2.4) * radius, dz = Math.sin(i * 2.4) * radius;
      this.smoke.emit(Shape.Smoke, x + dx * .09, y + radius * .68, z + dz * .09, i % 2 ? '#9b8b75' : '#645a50',
        .2 * radius, .91 * radius, 6.2, .98, .53 + i * .028)?.move(dx * .62, 1 + i * .17, dz * .62);
    }
  }

  /** Only visible death events can start a collapse. Lost sight and boarding never do. */
  death(kind: number, x: number, z: number, id?: number) {
    const def = ENTITY_DEFS[kind as EntityKind];
    const last = id === undefined ? undefined : this.ents.destroyed(id, kind);
    if (def?.building) return this.rubbleCloud(x, z, .42 + def.footprint * .32, true);
    if (def?.naval) {
      x = last?.rx ?? x; z = last?.rz ?? z;
      this.splash(x, z, 1.1);
      this.burst(x, WATER_Y + .48, z, .87);
    } else if (def?.air && last?.airY !== undefined && !last.landed) {
      this.burst(last.airX!, last.airY, last.airZ!, .96);
    } else if (def?.air || def?.armor === 'armor') {
      this.explosion(last?.airX ?? x, last?.airZ ?? z, def.air ? .45 : .75);
    } else {
      this.smoke.emit(Shape.Smoke, x, this.ground(x, z) + .17, z, this.dust, .24, 1.1, .82, .68)?.move(0, .25, 0);
    }
  }

  /** Expanding ring in the capturing player's color. */
  capture(x: number, z: number, color: string) {
    this.rings.emit(Shape.Ring, x, this.ground(x, z) + .1, z, color, 1, 19, 1.6, .9);
  }

  /** Recycle the previous shot without triggering impacts in the next scene. */
  clearForCut() {
    for (const m of this.missiles) this.spare.push(m);
    this.missiles.length = 0;
    this.update(Infinity);
  }

  /** Advance motion and recycle expired slots before submitting live instances. */
  update(dt: number) {
    for (const b of this.batches) b.begin();
    let active = 0;
    for (const m of this.missiles) {
      if (m.delay > 0) { m.delay -= dt; this.missiles[active++] = m; continue; }
      m.t += dt;
      const t = m.target >= 0 ? this.ents.ents.get(m.target) : undefined;
      if (t?.seen && t.gen === m.gen) this.targetPosition(m.last, t);
      const k = Math.min(1, m.t / Math.max(.05, m.dur));
      this.prev.copy(m.pos);
      m.pos.lerpVectors(m.from, m.last, k);
      m.pos.y += Math.sin(k * Math.PI) * m.arc;
      this.delta.subVectors(m.pos, this.prev);
      if (this.delta.lengthSq() > 1e-10) m.dir.copy(this.delta.normalize());
      if (m.weapon === 'rocket' || m.kind === 'nuke' || (m.kind === 'shell' && m.weapon !== 'grenade')) {
        m.trail -= dt;
        if (m.trail <= 0) {
          const rocket = m.weapon === 'rocket' || m.kind === 'nuke';
          m.trail = rocket ? .025 : .06;
          if (m.weapon === 'rocket') this.flash(m.pos, '#ffb85c', .18, .05, .08);
          this.smoke.emit(Shape.Smoke, m.pos.x, m.pos.y, m.pos.z, rocket ? '#d9d4ca' : '#8f877c',
            rocket ? .12 : .06, rocket ? .52 : .24, rocket ? 1.1 : .5, .53)?.move(0, .15, 0);
        }
      }
      if (k >= 1) {
        if (m.kind !== 'nuke') this.impact(m);
        this.spare.push(m);
        continue;
      }
      this.bodies[m.body].push(m.pos, m.dir, m.size);
      this.missiles[active++] = m;
    }
    this.missiles.length = active;
    for (const b of this.batches) b.end();
    this.marks.update(dt);
    this.smoke.update(dt);
    this.flames.update(dt);
    this.glow.update(dt);
    this.debris.update(dt);
    this.rings.update(dt);
  }
}
