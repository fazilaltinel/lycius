import * as THREE from 'three';
import { ENTITY_DEFS } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { EntityRenderer } from './entities';
import { sampleHeight } from './terrain';

interface Missile {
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
  private puffGeo = new THREE.SphereGeometry(1, 10, 8);
  private ringGeo = new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2);

  constructor(private map: MapData, private ents: EntityRenderer) {}

  private ground(x: number, z: number) {
    return sampleHeight(this.map, x, z);
  }

  shot(missile: 'arrow' | 'stone' | 'shot', x: number, z: number, target: number, ticks: number, tickMs: number) {
    const t = this.ents.ents.get(target);
    if (!t) return;
    const mesh = missile === 'shot'
      ? new THREE.Mesh(this.shotGeo, this.shotMat)
      : new THREE.Mesh(missile === 'arrow' ? this.arrowGeo : this.stoneGeo, missile === 'arrow' ? this.arrowMat : this.stoneMat);
    if (missile === 'shot') this.smoke(x, z);
    const from = new THREE.Vector3(x, this.ground(x, z) + 0.7, z);
    mesh.position.copy(from);
    this.group.add(mesh);
    const dist = Math.hypot(t.rx - x, t.rz - z);
    this.missiles.push({
      mesh, from, target, t: 0, dur: (ticks * tickMs) / 1000,
      last: new THREE.Vector3(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz),
      arc: missile === 'stone' ? 0.35 * dist : missile === 'shot' ? 0.02 * dist : 0.12 * dist,
    });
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
      const t = this.ents.ents.get(m.target);
      if (t) m.last.set(t.rx, this.ground(t.rx, t.rz) + 0.5, t.rz);
      const k = Math.min(1, m.t / Math.max(0.05, m.dur));
      const prev = m.mesh.position.clone();
      m.mesh.position.lerpVectors(m.from, m.last, k);
      m.mesh.position.y += Math.sin(k * Math.PI) * m.arc;
      if (m.mesh.position.distanceToSquared(prev) > 1e-6) m.mesh.lookAt(m.mesh.position.clone().add(m.mesh.position.clone().sub(prev)));
      if (k >= 1) {
        this.group.remove(m.mesh);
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
