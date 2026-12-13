import * as THREE from 'three';
import { skinnedOf } from './assets';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// Models ship meshopt-compressed (scripts/compress-models.mjs).
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { AnimalKind, ANIMALS } from '../data/animals';
import { FP } from '../sim/fixed';
import { MapData } from '../sim/mapgen';
import { FogLayer } from './fog';
import { sampleHeight } from './terrain';

/** Body length in tiles for each model. */
const LENGTH: Record<string, number> = {
  'Bull.glb': 1.1, 'Horse.glb': 1.05, 'Zebra.glb': 1.0, 'Alpaca.glb': 0.75, 'Pig.glb': 0.7, 'Sheep.glb': 0.65, 'Deer.glb': 0.85, 'Stag.glb': 1.0,
};

interface Template { root: THREE.Object3D; clips: THREE.AnimationClip[]; scale: number }

interface Live {
  kind: AnimalKind;
  obj: THREE.Object3D;
  mixer: THREE.AnimationMixer | null;
  idle: THREE.AnimationAction | null;
  graze: THREE.AnimationAction | null;
  walk: THREE.AnimationAction | null;
  px: number; pz: number; x: number; z: number;
  rx: number; rz: number;
  heading: number;
  t: number;
  food: number;
  hunters: number;
  seen: number;
  /** Time of death (ms), while the death animation plays. */
  died: number;
  death: THREE.AnimationAction | null;
}

/**
 * Wild animals (Quaternius farm animals, CC0), skinned and animated. There
 * are only a few dozen on a map, so each gets its own clone and mixer.
 */
export class AnimalLayer {
  readonly group = new THREE.Group();
  private templates = new Map<string, Template>();
  private live = new Map<number, Live>();
  private pending: Int32Array | null = null;
  private stamp = 0;
  // Leave space for the body and its shadow before skipping a herd member.
  private bounds = new THREE.Sphere(new THREE.Vector3(), 3);

  constructor(private map: MapData, private fog: FogLayer) {}

  // Wildlife is generated once at map creation. A menu scene has no wildlife
  // snapshot, and a match only needs the species in its first snapshot.
  private async load(buf: Int32Array) {
    const kinds = new Set<AnimalKind>();
    for (let i = 1; i < buf.length; i += 6) kinds.add(buf[i]);
    const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    await Promise.all(Array.from(kinds, async kind => {
      const d = ANIMALS[kind];
      try {
        const url = `/models/q/animals/${d.model}`;
        let root: THREE.Object3D;
        // Cavalry already loaded the horse. Leave the original rig untouched.
        const shared = skinnedOf(`q/animals/${d.model.slice(0, -4)}`);
        if (shared) {
          root = cloneSkinned(shared.scene);
          root.animations = shared.clips;
        } else {
          const g = await gltf.loadAsync(url);
          root = g.scene;
          root.animations = g.animations;
        }
        root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.castShadow = true;
          m.frustumCulled = false;
          const material = m.material as THREE.MeshStandardMaterial;
          m.material = new THREE.MeshLambertMaterial({
            color: material.color, vertexColors: material.vertexColors,
          });
        });
        const box = new THREE.Box3().setFromObject(root);
        const len = Math.max(box.max.z - box.min.z, box.max.x - box.min.x);
        this.templates.set(d.model, { root, clips: root.animations, scale: (LENGTH[d.model] ?? 0.9) / len });
      } catch (err) {
        console.warn(`animal ${d.model} failed to load`, err);
      }
    }));
    if (this.pending) this.apply(this.pending, performance.now());
  }

  /** New sim snapshot: [index, kind, x, y, food‰, hunters] per live animal. */
  apply(buf: Int32Array, now: number) {
    if (!this.pending) {
      if (!buf.length) return;
      this.pending = buf;
      void this.load(buf);
      return;
    }
    this.pending = buf;
    if (!this.templates.size) return;
    this.stamp++;
    for (let o = 0; o < buf.length; o += 6) {
      const id = buf[o], kind = buf[o + 1] as AnimalKind;
      const x = buf[o + 2] / FP, z = buf[o + 3] / FP;
      let a = this.live.get(id);
      if (!a) {
        const made = this.make(kind, x, z);
        if (!made) continue;
        a = made;
        this.live.set(id, a);
      }
      a.px = a.rx; a.pz = a.rz;
      a.x = x; a.z = z;
      a.t = now;
      a.food = buf[o + 4];
      a.hunters = buf[o + 5];
      a.seen = this.stamp;
    }
    for (const [id, a] of this.live) {
      if (a.seen === this.stamp || a.died) continue;
      if (a.death && a.hunters > 0 && a.obj.visible) {
        // Brought down: play the fall, then clear the body away.
        a.died = now;
        a.death.reset().play();
        if (a.idle) a.idle.weight = 0;
        if (a.walk) a.walk.weight = 0;
        if (a.graze) a.graze.weight = 0;
        a.x = a.px = a.rx; a.z = a.pz = a.rz;
        this.live.set(-1 - id, a);
        this.live.delete(id);
        continue;
      }
      this.group.remove(a.obj);
      this.live.delete(id);
    }
  }

  private make(kind: AnimalKind, x: number, z: number): Live | null {
    const tpl = this.templates.get(ANIMALS[kind].model);
    if (!tpl) return null;
    const obj = cloneSkinned(tpl.root);
    obj.scale.setScalar(tpl.scale);
    this.group.add(obj);
    let mixer: THREE.AnimationMixer | null = null, idle: THREE.AnimationAction | null = null, walk: THREE.AnimationAction | null = null;
    let death: THREE.AnimationAction | null = null, graze: THREE.AnimationAction | null = null;
    if (tpl.clips.length) {
      mixer = new THREE.AnimationMixer(obj);
      const clip = (n: string) => tpl.clips.find((c) => c.name === n || c.name.endsWith(`|${n}`));
      const ic = clip('Idle'), gc = clip('Eating'), wc = clip('WalkSlow') ?? clip('Walk');
      if (gc && ic) {
        graze = mixer.clipAction(gc);
        graze.play();
        graze.time = (x * 1.7 + z) % gc.duration;
        graze.weight = 0;
      }
      if (ic) { idle = mixer.clipAction(ic); idle.play(); idle.time = (x * 7.3 + z) % ic.duration; }
      if (wc) { walk = mixer.clipAction(wc); walk.play(); walk.weight = 0; }
      const dc = clip('Death');
      if (dc) { death = mixer.clipAction(dc); death.setLoop(THREE.LoopOnce, 1); death.clampWhenFinished = true; }
    }
    return { kind, obj, mixer, idle, graze, walk, px: x, pz: z, x, z, rx: x, rz: z, heading: (x * 3.1 + z) % (Math.PI * 2), t: 0, food: 1000, hunters: 0, seen: 0, died: 0, death };
  }

  update(dt: number, now: number, tickMs: number, view: THREE.Frustum) {
    for (const [id, a] of this.live) {
      if (a.died) {
        a.mixer?.update(dt);
        // Sink into the ground after lying a moment.
        const t = (now - a.died) / 1000;
        if (t > 2.5) a.obj.position.y -= dt * 0.3;
        if (t > 4) { this.group.remove(a.obj); this.live.delete(id); }
        continue;
      }
      const k = Math.min(1, (now - a.t) / tickMs);
      a.rx = a.px + (a.x - a.px) * k;
      a.rz = a.pz + (a.z - a.pz) * k;
      const dx = a.x - a.px, dz = a.z - a.pz;
      const moving = dx * dx + dz * dz > 1e-5;
      if (moving) {
        // Models face +z: turn toward travel smoothly.
        const want = Math.atan2(dx, dz);
        let d = want - a.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        a.heading += d * Math.min(1, dt * 6);
      }
      a.obj.visible = this.fog.visibleAt(a.rx, a.rz);
      if (!a.obj.visible) continue;
      const y = sampleHeight(this.map, a.rx, a.rz);
      this.bounds.center.set(a.rx, y, a.rz);
      if (!view.intersectsSphere(this.bounds)) {
        a.obj.visible = false;
        continue;
      }
      const bob = moving && !a.walk ? Math.abs(Math.sin(now / 110)) * 0.05 : 0;
      a.obj.position.set(a.rx, y + bob, a.rz);
      a.obj.rotation.y = a.heading;
      if (a.mixer) {
        const w = moving ? 1 : 0;
        if (a.walk && a.idle) {
          a.walk.weight += (w - a.walk.weight) * Math.min(1, dt * 5);
          // Stagger the herd's pauses and lift heads when hunters arrive.
          const rest = 1 - a.walk.weight;
          if (a.graze) {
            const grazing = !a.hunters && Math.sin(now * .00049 + id * 2.4) > -.26;
            a.graze.weight = Math.min(rest, a.graze.weight + ((grazing ? rest : 0) - a.graze.weight) * Math.min(1, dt * 3));
          }
          a.idle.weight = rest - (a.graze?.weight ?? 0);
        }
        a.mixer.update(dt);
      }
    }
  }

  /** Live animal nearest a ground point (within reach tiles), for clicks. */
  pick(x: number, z: number, reach = 0.8): number {
    let best = -1, bd = reach * reach;
    for (const [id, a] of this.live) {
      if (!a.obj.visible || a.died) continue;
      const d = (a.rx - x) ** 2 + (a.rz - z) ** 2;
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  info(id: number): { kind: AnimalKind; food: number; hunters: number; x: number; z: number } | null {
    const a = this.live.get(id);
    return a ? { kind: a.kind, food: a.food, hunters: a.hunters, x: a.rx, z: a.rz } : null;
  }
}
