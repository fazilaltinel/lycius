import * as THREE from 'three';
import { EntityKind as K } from '../data/entities';
import { Terrain } from '../data/terrain';
import type { MapData } from '../sim/mapgen';
import { hash2 } from '../sim/rng';
import { CharacterBank, Pose } from './characters';
import type { FogLayer } from './fog';
import type { Street } from './roads';
import { detailBatch } from './sceneDetails';
import { sampleHeight } from './terrain';

const cloth = ['#c7854b', '#c7ae87', '#697452', '#8d5848', '#748184'].map(c => new THREE.Color(c));
const chaff = new THREE.Color('#ffda7a'), chips = new THREE.Color('#dda46b'), grit = new THREE.Color('#b9b0a0');
const snow = new THREE.Color('#fbfcff'), leaf = new THREE.Color('#b59c47'), olive = new THREE.Color('#758738');
const gull = new THREE.Color('#ffffff'), crow = new THREE.Color('#454344');
const tau = Math.PI * 2;

/** Builders keep the same mallet while constructing any type of plot. */
export function jobTool(kind: number, building: boolean) {
  if (building) return 'mallet';
  if (kind === K.Farm) return 'rake';
  if (kind === K.Mine) return 'pick';
  if (kind === K.WoodCamp) return 'mallet';
}

/** Decorative motion only. All positions and work signals come from the visible scene. */
export class Activity {
  private clock = { value: 0 };
  private batches = {
    cart: detailBatch('cart', 32, this.clock), crate: detailBatch('crate', 64, this.clock),
    mallet: detailBatch('mallet', 96, this.clock), pick: detailBatch('pick', 64, this.clock),
    rake: detailBatch('rake', 96, this.clock), verge: detailBatch('verge', 128, this.clock),
    hedge: detailBatch('hedge', 96, this.clock),
    bird: detailBatch('bird', 10, this.clock), fleck: detailBatch('fleck', 320, this.clock),
  };
  private meshes = Object.values(this.batches);
  private m = new THREE.Matrix4();
  private pos = new THREE.Vector3();
  private size = new THREE.Vector3();
  private rot = new THREE.Quaternion();
  private euler = new THREE.Euler();
  private sphere = new THREE.Sphere();
  private roosts: { x: number; z: number; coast: boolean; phase: number }[] = [];
  private woods: number[] = [];
  readonly hand = new THREE.Vector3();

  constructor(parent: THREE.Object3D, private map: MapData, private fog: FogLayer) {
    for (const mesh of this.meshes) parent.add(mesh);
    // A scattering of fixed sites avoids making leaves and flocks follow the camera.
    for (let i = 0; i < map.terrain.length; i++) {
      const x = i % map.size, z = Math.floor(i / map.size);
      const coast = map.terrain[i] === Terrain.Beach;
      const h = hash2(x, z, map.seed);
      if (map.forest[i] && h < .17) this.woods.push(i);
      if (h < (coast ? .038 : map.forest[i] ? .005 : .0008)) {
        // Keep flocks apart even on densely wooded maps and broken coastlines.
        if (this.roosts.some(r => (r.x - x) ** 2 + (r.z - z) ** 2 < 14 ** 2)) continue;
        this.roosts.push({ x, z, coast, phase: tau * hash2(z, x, 46) });
      }
    }
  }

  begin(now: number) {
    this.clock.value = now * .001;
    for (const mesh of this.meshes) mesh.count = 0;
  }

  private place(mesh: THREE.InstancedMesh, x: number, y: number, z: number, scale = 1,
    yaw = 0, pitch = 0, roll = 0, tint?: THREE.Color) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    this.rot.setFromEuler(this.euler.set(pitch, yaw, roll, 'YXZ'));
    this.m.compose(this.pos.set(x, y, z), this.rot, this.size.setScalar(scale));
    if (tint) mesh.setColorAt(mesh.count, tint);
    mesh.setMatrixAt(mesh.count++, this.m);
  }

  /** Match the hand sampled by the character shader, with a separate arc for each job. */
  work(tool: NonNullable<ReturnType<typeof jobTool>>, yaw: number, phase: number, id: number) {
    const { x, y, z } = this.hand;
    const rake = tool === 'rake', u = (phase + .57) % 1;
    const swing = .5 - .5 * Math.cos(tau * Math.pow(u, 1.45));
    const pitch = rake ? -2.38 + swing * .39 : -.28 - swing * 1.96;
    this.place(this.batches[tool], x, y, z, 1.07, yaw, pitch, -.08);
    if (u < .58 || u > .95) return;
    const t = (u - .58) / .37;
    const reach = rake ? .52 : .31;
    for (let i = 0; i < 4; i++) {
      const dx = hash2(i, id, 3) - .5, dz = hash2(i, id, 5) - .5;
      this.place(this.batches.fleck, x - reach * Math.sin(yaw) + dx * .52 * t,
        y - (rake ? .31 : .16) + t * (.82 - t) * (.7 + dz), z - reach * Math.cos(yaw) + dz * .52 * t,
        .032 * (1-t), i, t * 5, t * 6, rake ? chaff : tool === 'pick' ? grit : chips);
    }
  }

  /** Use the same mirror transform as the building on this plot. */
  production(kind: number, x: number, y: number, z: number, variant: number, workers: number, progress: number) {
    const sign = variant === 1 ? -1 : 1;
    const t = this.clock.value + x * .73 + z;
    if (kind === K.Mine && workers > 0) {
      const run = .5 - .5 * Math.cos(t * 1.58);
      this.place(this.batches.cart, x - .37 * sign, y + .04, z + .06 + .69 * run, .94);
    } else if (kind === K.Factory && progress >= 0) {
      this.place(this.batches.crate, x - .54 * sign, y + .055, z + .65 + .58 * progress / 1000);
      for (let i = 0; i < 8; i++) {
        const u = (t * 2.6 + i / 8) % 1;
        this.place(this.batches.fleck, x - (.8 - .18 * u) * sign, y + .42 + u * (.41-u) * .66,
          z + .61 + .39 * u, .025 * (1-u), i, u * 7, i, chaff);
      }
    } else if (kind === K.Farm && workers > 0) {
      for (let i = 0; i < 7; i++) {
        const u = (t * .54 + i/7) % 1;
        this.place(this.batches.fleck, x - sign * (.21 + hash2(i, 1, 1)) + u * .28, y + .24 + u * .55,
          z + hash2(i, 2, 2) + .14 * Math.sin(t+i), .026 * Math.sin(Math.PI * u), i, t * 3, i, chaff);
      }
    } else if (kind === K.WoodCamp && workers > 0) {
      for (let i = 0; i < 5; i++) {
        const u = (t * 1.75 + i * .043) % 1;
        this.place(this.batches.fleck, x + sign * (.71 + .37 * Math.cos(i * 3) * u),
          y + .29 + u * (.63-u) * .92, z + .53 + .36 * u * Math.sin(i * 4), .041 * (1-u), i, t * 5, u, chips);
      }
    }
  }

  private near(camera: THREE.Camera, view: THREE.Frustum, x: number, y: number, z: number, range: number, radius = 1) {
    this.sphere.center.set(x, y, z);
    this.sphere.radius = radius;
    return camera.position.distanceToSquared(this.sphere.center) < range * range &&
      view.intersectsSphere(this.sphere) && this.fog.visibleAt(x, z);
  }

  private streets(camera: THREE.Camera, view: THREE.Frustum, streets: Street[], chars: CharacterBank, contacts: THREE.InstancedMesh) {
    let people = 0;
    const seconds = this.clock.value;
    const lush = this.map.climate === 'temperate' || this.map.climate === 'forest';
    for (const s of streets) {
      const id = Math.floor(s.x * 2) + Math.floor(s.z * 2) * 1024;
      const seed = hash2(id, 1, 7);
      const offset = (seed > .5 ? 1 : -1) * (.2 + s.width/2);
      const mid = s.length * .5;
      const along = .69 + (s.length - 1.38) * hash2(id, 2, 3);
      const a = s.x + along * s.dx - offset * s.dz, b = s.z + along * s.dz + offset * s.dx;
      const h = sampleHeight(this.map, a, b);
      const tile = Math.floor(b) * this.map.size + Math.floor(a);
      if (this.map.terrain[tile] >= Terrain.Grass && !this.map.forest[tile] && this.near(camera, view, a, h, b, 46)) {
        const plant = lush && hash2(id, 2, 1) < .62;
        this.place(plant ? this.batches.hedge : this.batches.verge, a, h, b, .67+.52 * seed, Math.atan2(-s.dz, s.dx));
      }
      if (people >= 36 || !chars.has(K.Citizen) || s.length < 1.9) continue;
      // Pause to turn at either end. Use short stretches even on a long intercity road.
      const length = Math.min(s.length - .3, 9), speed = .54 + seed * .17;
      const walk = length/speed, period = walk + 1.32;
      const t = (seconds + seed * 91) % (2 * period);
      const dir = t < period ? 1 : -1, u = t % period;
      const d = mid + dir * (Math.min(walk, u) * speed - length/2);
      const x = s.x + d * s.dx, z = s.z + d * s.dz, y = sampleHeight(this.map, x, z) + .052;
      if (!this.near(camera, view, x, y, z, 53)) continue;
      const yaw = Math.atan2(-s.dx * dir, -s.dz * dir) + Math.PI * THREE.MathUtils.smoothstep(u, walk+.32, period-.08);
      this.m.makeRotationY(yaw).scale(this.size.setScalar(.51 + seed * .058)).setPosition(x, y, z);
      chars.push(K.Citizen, id, u < walk ? Pose.Walk : Pose.Idle, seconds * 910, this.m, cloth[id % cloth.length], true);
      if (contacts.count < contacts.instanceMatrix.count) {
        this.m.makeScale(.42, 1, .32).setPosition(x, y+.009, z);
        contacts.setMatrixAt(contacts.count++, this.m);
      }
      people++;
    }
  }

  private birds(camera: THREE.Camera, view: THREE.Frustum) {
    const seconds = this.clock.value;
    for (const r of this.roosts) {
      if (Math.abs(r.x - camera.position.x) > 69 || Math.abs(r.z - camera.position.z) > 69) continue;
      const t = seconds * (.29 + .021 * r.phase) + r.phase;
      const x = r.x + 6 * Math.cos(t), z = r.z + 4.2 * Math.sin(t);
      if (!this.near(camera, view, x, sampleHeight(this.map, x, z)+4, z, 62, 3)) continue;

      for (let i = 0; i < (r.coast ? 5 : 3); i++) {
        const a = t - .14 * i, radius = 6 + (i%2 ? -.34 : .32) * i;
        const yaw = Math.atan2(Math.sin(a), -.7 * Math.cos(a));
        const bx = r.x + radius * Math.cos(a), bz = r.z + radius * .7 * Math.sin(a);
        if (bx < 0 || bz < 0 || bx >= this.map.size || bz >= this.map.size || !this.fog.visibleAt(bx, bz)) continue;
        const by = sampleHeight(this.map, r.x, r.z) + 3.67 + .44 * Math.sin(a * 2+i) + .16 * i;
        this.place(this.batches.bird, bx, Math.max(by, sampleHeight(this.map, bx, bz)+2.9), bz,
          r.coast ? .88 : .61, yaw, .065 * Math.cos(2 * a), -.24 + .12 * Math.sin(a+i), r.coast ? gull : crow);
      }
      if (this.batches.bird.count === this.batches.bird.instanceMatrix.count) break;
    }
  }

  private leaves(camera: THREE.Camera, view: THREE.Frustum) {
    const t = this.clock.value;
    for (const i of this.woods) {
      const x = i % this.map.size, z = Math.floor(i/this.map.size);
      if (Math.abs(x-camera.position.x) > 32 || Math.abs(z-camera.position.z) > 32) continue;
      const y = sampleHeight(this.map, x, z);
      if (!this.near(camera, view, x, y+1, z, 32, 3)) continue;
      const u = (t * .23 + hash2(i, 3, 8)) % 1;
      const px = x + .38 + 1.64 * u + .35 * Math.sin(t * 2+i), pz = z+.54+.45 * Math.cos(t * 1.5+i);
      if (!this.fog.visibleAt(px, pz)) continue;
      this.place(this.batches.fleck, px, y+.14+(1-u) * 1.89, pz, .051 * Math.sin(u * Math.PI), i, t * 3, i+t,
        this.map.climate === 'snow' ? snow : i%2 ? leaf : olive);
      if (this.batches.fleck.count === this.batches.fleck.instanceMatrix.count) break;
    }
  }

  end(camera: THREE.Camera, view: THREE.Frustum, streets: Street[], chars: CharacterBank, contacts: THREE.InstancedMesh) {
    this.streets(camera, view, streets, chars, contacts);
    if (camera.position.y < 78) this.birds(camera, view);
    if (camera.position.y < 48) this.leaves(camera, view);
    for (const mesh of this.meshes) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
