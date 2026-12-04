import * as THREE from 'three';
import { ENTITY_DEFS } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { EntityRenderer } from './entities';
import { sampleHeight } from './terrain';

interface Missile {
  kind: 'arrow' | 'stone' | 'shot' | 'shell' | 'nuke';
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  target: number;
  last: THREE.Vector3;
  t: number;
  dur: number;
  arc: number;
}

interface Puff {
  mesh: THREE.Mesh;
  t: number;
  dur: number;
  grow: number;
}

/** Missiles in flight and short-lived impact/death effects. All visual only. */
export class Effects {
  readonly group = new THREE.Group();
  private missiles: Missile[] = [];
  private puffs: Puff[] = [];
  private arrowGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.45, 4).rotateX(Math.PI / 2);
  private stoneGeo = new THREE.DodecahedronGeometry(0.13, 0);
  private arrowMat = new THREE.MeshBasicMaterial({ color: '#3b2f24' });
  private stoneMat = new THREE.MeshLambertMaterial({ color: '#8d8578', flatShading: true });
  private shotGeo = new THREE.SphereGeometry(0.04, 6, 4);
  private shotMat = new THREE.MeshBasicMaterial({ color: '#f3e2a8' });
  private shellMat = new THREE.MeshBasicMaterial({ color: '#2b2622' });
  private puffGeo = new THREE.SphereGeometry(1, 10, 8);
  private ringGeo = new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2);

  constructor(private map: MapData, private ents: EntityRenderer) {}

  private ground(x: number, z: number) {
    return sampleHeight(this.map, x, z);
  }

  shot(missile: 'arrow' | 'stone' | 'shot' | 'shell', x: number, z: number, target: number, ticks: number, tickMs: number) {
    const t = this.ents.ents.get(target);
    if (!t) return;
    const mesh = missile === 'shot' || missile === 'shell'
      ? new THREE.Mesh(this.shotGeo, missile === 'shell' ? this.shellMat : this.shotMat)
      : new THREE.Mesh(missile === 'arrow' ? this.arrowGeo : this.stoneGeo, missile === 'arrow' ? this.arrowMat : this.stoneMat);
    if (missile === 'shot' || missile === 'shell') this.smoke(x, z);
    const from = new THREE.Vector3(x, this.ground(x, z) + 0.7, z);
    mesh.position.copy(from);
    this.group.add(mesh);
    const dist = Math.hypot(t.rx - x, t.rz - z);
    this.missiles.push({
      kind: missile,
      mesh, from, target, t: 0, dur: (ticks * tickMs) / 1000,
      last: new THREE.Vector3(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz),
      arc: missile === 'stone' ? 0.35 * dist : missile === 'shot' ? 0.02 * dist : missile === 'shell' ? 0.18 * dist : 0.12 * dist,
    });
  }

  /** Shell impact: a quick orange flash inside a dark dust cloud. */
  explosion(x: number, z: number) {
    const flash = new THREE.MeshBasicMaterial({ color: '#e8a34f', transparent: true, opacity: 0.9, depthWrite: false });
    const fm = new THREE.Mesh(this.puffGeo, flash);
    fm.position.set(x, this.ground(x, z) + 0.2, z);
    fm.scale.setScalar(0.01);
    this.group.add(fm);
    this.puffs.push({ mesh: fm, t: 0, dur: 0.35, grow: 0.5 });
    const dust = new THREE.MeshLambertMaterial({ color: '#6e6658', transparent: true, opacity: 0.6, depthWrite: false });
    const dm = new THREE.Mesh(this.puffGeo, dust);
    dm.position.set(x, this.ground(x, z) + 0.3, z);
    dm.scale.setScalar(0.01);
    this.group.add(dm);
    this.puffs.push({ mesh: dm, t: 0, dur: 1.1, grow: 0.8 });
  }

  /** ICBM: a white streak arcing high from the silo to the target. */
  launch(x: number, z: number, tx: number, tz: number, ticks: number, tickMs: number) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.8, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ece3cf' }));
    const from = new THREE.Vector3(x, this.ground(x, z) + 0.5, z);
    const to = new THREE.Vector3(tx, this.ground(tx, tz), tz);
    this.group.add(mesh);
    this.missiles.push({ kind: 'nuke', mesh, from, target: -1, last: to, t: 0, dur: (ticks * tickMs) / 1000, arc: 26 });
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
      this.group.add(m);
      this.puffs.push({ mesh: m, t: 0, dur, grow });
    };
    add(this.puffGeo, '#fff6dc', 1, 0.5, 6);
    add(this.puffGeo, '#e8a34f', 1.5, 1.6, 4.5);
    add(new THREE.CylinderGeometry(0.25, 0.4, 1, 10).translate(0, 0.5, 0), '#8a8072', 0, 4.5, 3.2, false);
    add(this.puffGeo, '#9b8f7a', 4.5, 4.5, 3.4, false);
    add(this.ringGeo, '#f3e2a8', 0.2, 1.8, 14);
  }

  /** Small powder-smoke puff at a musket or cannon. */
  smoke(x: number, z: number) {
    const mat = new THREE.MeshLambertMaterial({ color: '#d8d2c4', transparent: true, opacity: 0.6, depthWrite: false });
    const mesh = new THREE.Mesh(this.puffGeo, mat);
    mesh.position.set(x, this.ground(x, z) + 0.6, z);
    mesh.scale.setScalar(0.01);
    this.group.add(mesh);
    this.puffs.push({ mesh, t: 0, dur: 0.9, grow: 0.35 });
  }

  /** Dust puff; buildings get a bigger, slower cloud. */
  death(kind: number, x: number, z: number) {
    const def = ENTITY_DEFS[kind];
    const big = def?.building ? def.footprint * 0.6 : 0.45;
    const mat = new THREE.MeshLambertMaterial({ color: def?.building ? '#9a8c78' : '#b5a68c', transparent: true, opacity: 0.6, depthWrite: false });
    const mesh = new THREE.Mesh(this.puffGeo, mat);
    mesh.position.set(x, this.ground(x, z) + big * 0.3, z);
    mesh.scale.setScalar(0.01);
    this.group.add(mesh);
    this.puffs.push({ mesh, t: 0, dur: def?.building ? 1.4 : 0.7, grow: big });
  }

  /** Expanding ring in the capturing player's color. */
  capture(x: number, z: number, color: string) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, this.ground(x, z) + 0.1, z);
    mesh.scale.setScalar(0.5);
    this.group.add(mesh);
    this.puffs.push({ mesh, t: 0, dur: 1.6, grow: 9 });
  }

  update(dt: number) {
    this.missiles = this.missiles.filter((m) => {
      m.t += dt;
      const t = m.target >= 0 ? this.ents.ents.get(m.target) : undefined;
      if (t) m.last.set(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz);
      const k = Math.min(1, m.t / Math.max(0.05, m.dur));
      const prev = m.mesh.position.clone();
      m.mesh.position.lerpVectors(m.from, m.last, k);
      m.mesh.position.y += Math.sin(k * Math.PI) * m.arc;
      if (m.mesh.position.distanceToSquared(prev) > 1e-6) m.mesh.lookAt(m.mesh.position.clone().add(m.mesh.position.clone().sub(prev)));
      if (k >= 1) {
        this.group.remove(m.mesh);
        if (m.kind === 'shell') this.explosion(m.last.x, m.last.z);
        return false;
      }
      return true;
    });
    this.puffs = this.puffs.filter((p) => {
      p.t += dt;
      const k = p.t / p.dur;
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      if (k >= 1) {
        this.group.remove(p.mesh);
        mat.dispose();
        return false;
      }
      p.mesh.scale.setScalar(0.2 + p.grow * (1 - (1 - k) * (1 - k)));
      mat.opacity = 0.6 * (1 - k);
      return true;
    });
  }
}
