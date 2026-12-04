import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { EntityKind } from '../data/entities';
import { skinnedOf } from './assets';
import { InstancedModel } from './kit';

/**
 * Animated people (Quaternius CC0 characters on the universal skeleton).
 *
 * Hundreds of skinned meshes would be far too slow, so every animation is
 * baked at load time into a few poses: each pose is a static mesh drawn with
 * instancing, and each unit shows the pose for its state and the moment in
 * the cycle. Bodies are shared between unit types; weapons, shields and hats
 * are small extra meshes baked against the hand and head bones of the same
 * pose. Cloth marked as team (ranger green, peasant shirt, soldier uniform)
 * takes the player colour.
 */
export const enum Pose { Idle = 0, Walk = 1, Attack = 2, Work = 3 }
/** Poses per state. Idle is a single still pose: looping idles looked fidgety in crowds. */
const FRAMES = [1, 8, 6, 6];
/** World height of a character before the land-unit scale. */
const HEIGHT = 0.82;
const CAP = 384;

type G = THREE.BufferGeometry;

interface Rig {
  body: string;
  /** Asset key when the body is not a q/chars model (the horse). */
  src?: string;
  /** World height (default: a person). */
  height?: number;
  /** Poses per state (default FRAMES). */
  frames?: number[];
  /** More skinned parts on the same skeleton: a base body (only its head is kept) and hair. */
  extras?: string[];
  /** Clip per pose, from the animation library (or the body's own clips). */
  clips: [string, string, string, string];
  ownClips?: boolean;
  team: (mat: string, h: number, s: number, l: number) => boolean;
  /** Repaint by bone (e.g. a uniform over a bare body): 'team', a colour, or null to keep the texture. */
  paint?: (bone: string, weight: number) => 'team' | THREE.Color | null;
}

const HAIR = [new THREE.Color('#6b4a2e')];
const JACKET = new THREE.Color('#58623f'), TROUSERS = new THREE.Color('#4a5238'), BOOTS = new THREE.Color('#2b2a26');

const UAL_TEAM = {
  ranger: (_m: string, h: number, s: number) => h > 70 && h < 170 && s > 0.18,
  peasant: (m: string, _h: number, s: number, l: number) => m === 'MI_Peasant' && l > 0.4 && s < 0.5,
};

const RIGS: Record<string, Rig> = {
  citizen: { body: 'peasant', extras: ['baseM', 'hairM'], clips: ['Idle_Loop', 'Walk_Loop', 'Punch_Jab', 'Interact'], team: UAL_TEAM.peasant },
  citizenF: { body: 'peasantF', extras: ['baseF', 'hairF'], clips: ['Idle_Loop', 'Walk_Loop', 'Punch_Jab', 'Interact'], team: UAL_TEAM.peasant },
  melee: { body: 'ranger', extras: ['baseM'], clips: ['Sword_Idle', 'Walk_Loop', 'Sword_Attack', 'Interact'], team: UAL_TEAM.ranger },
  archer: { body: 'ranger', extras: ['baseM'], clips: ['Idle_Loop', 'Walk_Loop', 'Spell_Simple_Shoot', 'Interact'], team: UAL_TEAM.ranger },
  gunner: { body: 'ranger', extras: ['baseM'], clips: ['Pistol_Idle_Loop', 'Walk_Loop', 'Pistol_Shoot', 'Interact'], team: UAL_TEAM.ranger },
  horse: {
    body: 'Horse', src: 'q/animals/Horse', ownClips: true, height: 1.12, frames: [1, 8, 1, 6],
    clips: ['Idle', 'Gallop', 'Idle', 'Eating'], team: () => false,
  },
  riderSit: { body: 'ranger', extras: ['baseM'], clips: ['Sitting_Idle_Loop', 'Sitting_Idle_Loop', 'Sitting_Idle_Loop', 'Sitting_Idle_Loop'], team: UAL_TEAM.ranger },
  modern: {
    // The base body is a fitted suit: it becomes the uniform, in team colour; skin stays.
    body: 'baseM', clips: ['Pistol_Idle_Loop', 'Walk_Loop', 'Pistol_Shoot', 'Interact'],
    team: () => false,
    paint: (b, w) => {
      if ((/^head$/i.test(b) && w > 0.97) || /hand|index|middle|ring|pinky|thumb/i.test(b)) return null; // face and hands stay skin
      if (/foot|ball/i.test(b)) return BOOTS;
      if (/thigh|calf|pelvis/i.test(b)) return TROUSERS;
      if (/upperarm|clavicle/i.test(b)) return 'team'; // national colour on the shoulders, like vehicle trim
      return JACKET; // torso, collar, forearms
    },
  },
};

/** Gear built in a simple local frame: hand at the origin, +Y along the grip, -Z forward. */
type Gear = (n: G[], t: G[]) => void;
const WOOD = new THREE.Color('#6b4f36'), IRON = new THREE.Color('#a9adb1'), BRONZE = new THREE.Color('#b8925a'), DARK = new THREE.Color('#2e2a26');
const col = (g: G, c: THREE.Color) => {
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const HAND: Record<string, Gear> = {
  spear: (n) => {
    n.push(col(new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5).translate(0, 0.25, 0), WOOD));
    n.push(col(new THREE.ConeGeometry(0.025, 0.1, 5).translate(0, 0.77, 0), IRON));
  },
  pike: (n) => {
    n.push(col(new THREE.CylinderGeometry(0.011, 0.011, 1.4, 5).translate(0, 0.45, 0), WOOD));
    n.push(col(new THREE.ConeGeometry(0.022, 0.12, 5).translate(0, 1.2, 0), IRON));
  },
  halberd: (n) => {
    n.push(col(new THREE.CylinderGeometry(0.012, 0.012, 1.1, 5).translate(0, 0.3, 0), WOOD));
    n.push(col(new THREE.BoxGeometry(0.1, 0.12, 0.012).translate(0.04, 0.8, 0), IRON));
    n.push(col(new THREE.ConeGeometry(0.018, 0.1, 5).translate(0, 0.9, 0), IRON));
  },
  sword: (n) => {
    n.push(col(new THREE.BoxGeometry(0.02, 0.4, 0.008).translate(0, 0.25, 0), IRON));
    n.push(col(new THREE.BoxGeometry(0.09, 0.015, 0.02).translate(0, 0.05, 0), BRONZE));
  },
  crossbow: (n) => {
    n.push(col(new THREE.BoxGeometry(0.03, 0.03, 0.38).translate(0, 0.02, -0.1), WOOD));
    n.push(col(new THREE.BoxGeometry(0.3, 0.015, 0.02).translate(0, 0.03, -0.26), DARK));
  },
  rifle: (n) => {
    n.push(col(new THREE.BoxGeometry(0.035, 0.05, 0.28).translate(0, -0.005, 0.04), new THREE.Color('#3a3b33')));
    n.push(col(new THREE.CylinderGeometry(0.009, 0.009, 0.36, 5).rotateX(Math.PI / 2).translate(0, 0.01, -0.27), DARK));
    n.push(col(new THREE.BoxGeometry(0.02, 0.08, 0.03).translate(0, -0.05, -0.04), DARK));
  },
  launcher: (n) => {
    n.push(col(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 8).rotateX(Math.PI / 2).translate(0, 0.04, -0.1), new THREE.Color('#4b5240')));
  },
  musket: (n) => {
    n.push(col(new THREE.BoxGeometry(0.035, 0.04, 0.3).translate(0, 0, 0.05), WOOD));
    n.push(col(new THREE.CylinderGeometry(0.01, 0.01, 0.55, 5).rotateX(Math.PI / 2).translate(0, 0.015, -0.33), DARK));
  },
};
/** Hats: head bone at the origin, +Y up the head. Team-coloured plumes go in t. */
const HEAD: Record<string, Gear> = {
  crest: (n, t) => {
    n.push(col(new THREE.SphereGeometry(0.1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.05, 1.1).translate(0, 0.1, 0.0), BRONZE));
    t.push(new THREE.BoxGeometry(0.02, 0.08, 0.2).translate(0, 0.22, 0));
  },
  kettle: (n) => {
    n.push(col(new THREE.SphereGeometry(0.1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.11, 0), IRON));
    n.push(col(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 10).translate(0, 0.11, 0), IRON));
  },
  morion: (n, t) => {
    n.push(col(new THREE.SphereGeometry(0.1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.2, 1).translate(0, 0.11, 0), IRON));
    n.push(col(new THREE.CylinderGeometry(0.15, 0.15, 0.01, 10).scale(0.7, 1, 1.15).translate(0, 0.11, 0), IRON));
    t.push(new THREE.BoxGeometry(0.015, 0.05, 0.12).translate(0, 0.24, 0));
  },
  broad: (n) => {
    n.push(col(new THREE.CylinderGeometry(0.08, 0.09, 0.08, 10).translate(0, 0.16, 0), DARK));
    n.push(col(new THREE.CylinderGeometry(0.18, 0.18, 0.012, 12).translate(0, 0.12, 0), DARK));
  },
  tricorne: (n, t) => {
    n.push(col(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 3).translate(0, 0.14, 0), DARK));
    t.push(new THREE.BoxGeometry(0.03, 0.03, 0.03).translate(0, 0.17, -0.1));
  },
  combat: (n) => {
    n.push(col(new THREE.SphereGeometry(0.115, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1.08).translate(0, 0.06, 0), new THREE.Color('#4f5540')));
    n.push(col(new THREE.CylinderGeometry(0.125, 0.125, 0.012, 12).translate(0, 0.06, 0), new THREE.Color('#4f5540')));
  },
  mitre: (n, t) => {
    t.push(new THREE.ConeGeometry(0.09, 0.24, 4).rotateY(Math.PI / 4).translate(0, 0.2, 0));
    n.push(col(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 8).translate(0, 0.09, 0), BRONZE));
  },
};
/** Longbow held upright in the left hand (body frame: +Y up, -Z forward). */
const BOW: Gear = (n) => {
  const limb = (dir: number) => {
    const g = new THREE.CylinderGeometry(0.008, 0.012, 0.42, 4).translate(0, 0.21, 0);
    g.rotateX(dir * 0.32);
    if (dir < 0) g.rotateX(Math.PI);
    return g;
  };
  n.push(col(limb(1), WOOD), col(limb(-1), WOOD));
  n.push(col(new THREE.CylinderGeometry(0.003, 0.003, 0.76, 3).translate(0, 0, 0.12), new THREE.Color('#d8d2c4')));
};

/** Shield on the left forearm. */
const SHIELD: Gear = (n, t) => {
  t.push(new THREE.CylinderGeometry(0.15, 0.15, 0.025, 12).rotateZ(Math.PI / 2).translate(-0.05, 0, 0));
  n.push(col(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 8).rotateZ(Math.PI / 2).translate(-0.065, 0, 0), BRONZE));
};

interface Look { rig: string; hand?: string; head?: string; shield?: boolean; /** Mounted: rig is the horse, a seated rider rides on it. */ mount?: boolean }

/** Which look each foot unit uses. Kinds not listed keep their hand-built model. */
export const LOOKS: Partial<Record<EntityKind, Look>> = {
  [EntityKind.Citizen]: { rig: 'citizen' },
  [EntityKind.Spearman]: { rig: 'melee', hand: 'spear' },
  [EntityKind.Hoplite]: { rig: 'melee', hand: 'spear', head: 'crest', shield: true },
  [EntityKind.Pikeman]: { rig: 'melee', hand: 'pike', head: 'kettle' },
  [EntityKind.Halberdier]: { rig: 'melee', hand: 'halberd', head: 'morion' },
  [EntityKind.Bowman]: { rig: 'archer', hand: 'bow' },
  [EntityKind.CompositeBowman]: { rig: 'archer', hand: 'bow', head: 'kettle' },
  [EntityKind.Crossbowman]: { rig: 'archer', hand: 'crossbow', head: 'kettle' },
  [EntityKind.Musketeer]: { rig: 'gunner', hand: 'musket', head: 'broad' },
  [EntityKind.Fusilier]: { rig: 'gunner', hand: 'musket', head: 'tricorne' },
  [EntityKind.Grenadier]: { rig: 'gunner', hand: 'musket', head: 'mitre' },
  [EntityKind.Scout]: { rig: 'horse', mount: true },
  [EntityKind.Rider]: { rig: 'horse', mount: true, hand: 'spear' },
  [EntityKind.Horseman]: { rig: 'horse', mount: true, hand: 'spear', head: 'crest' },
  [EntityKind.Knight]: { rig: 'horse', mount: true, hand: 'sword', head: 'kettle', shield: true },
  [EntityKind.Cuirassier]: { rig: 'horse', mount: true, hand: 'sword', head: 'morion' },
  [EntityKind.Dragoon]: { rig: 'horse', mount: true, hand: 'musket', head: 'tricorne' },
  [EntityKind.Rifleman]: { rig: 'gunner', hand: 'rifle', head: 'kettle' },
  [EntityKind.Infantry]: { rig: 'modern', hand: 'rifle', head: 'combat' },
  [EntityKind.AssaultInfantry]: { rig: 'modern', hand: 'rifle', head: 'combat' },
  [EntityKind.MachineGunner]: { rig: 'modern', hand: 'rifle', head: 'combat' },
  [EntityKind.AntiTank]: { rig: 'modern', hand: 'launcher', head: 'combat' },
  [EntityKind.MissileTeam]: { rig: 'modern', hand: 'launcher', head: 'combat' },
};

interface Baked {
  /** models[pose][frame] */
  models: InstancedModel[][];
  frames: number[];
  /** Saddle bone (horse) per pose/frame. */
  back: THREE.Matrix4[][];
  /** Top of the body above the saddle bone, per pose/frame (where a rider sits). */
  saddleTop: number[][];
  /** A single posed copy (rawClip bakes): geometry instead of instanced models. */
  raw?: { n: G; t: G; pelvis: THREE.Vector3 };
  durations: number[];
  /** Bone frames per pose/frame for gear: right hand, head, left forearm. */
  hand: THREE.Matrix4[][];
  head: THREE.Matrix4[][];
  lhand: THREE.Matrix4[][];
}

export class CharacterBank {
  private rigs = new Map<string, Baked>();
  private gear = new Map<string, InstancedModel[][]>();
  private all: InstancedModel[] = [];
  readonly ready: boolean;

  constructor(private parent: THREE.Object3D) {
    this.ready = !!skinnedOf('q/chars/anims') && !!skinnedOf('q/chars/ranger');
    if (!this.ready) return;
    for (const kind of Object.keys(LOOKS)) {
      const look = LOOKS[Number(kind) as EntityKind]!;
      this.rig(look.rig);
      if (look.rig === 'citizen') this.rig('citizenF');
      const key = gearKey(look);
      if (key && !this.gear.has(key)) this.gear.set(key, this.bakeGear(look));
    }
  }

  has(kind: EntityKind) { return this.ready && !!LOOKS[kind]; }

  begin() { for (const m of this.all) m.begin(); }
  end() {
    for (const m of this.all) {
      m.end();
      m.neutral.visible = m.team.visible = m.count > 0;
    }
  }

  /** Draw a unit: pose chosen by the caller, phase is per unit so crowds don't march in lockstep. */
  push(kind: EntityKind, id: number, pose: Pose, now: number, mat: THREE.Matrix4, color: THREE.Color) {
    const look = LOOKS[kind]!;
    const rigName = look.rig === 'citizen' && id % 3 === 1 ? 'citizenF' : look.rig;
    const r = this.rigs.get(rigName)!;
    const F = r.frames[pose];
    const t = now / 1000 / r.durations[pose] + (id * 0.37) % 1;
    const f = Math.floor((t - Math.floor(t)) * F) % F;
    r.models[pose][f].push(mat, color);
    const key = gearKey(look);
    if (key) this.gear.get(key)![pose][f].push(mat, color);
  }

  private rig(name: string): Baked {
    let b = this.rigs.get(name);
    if (b) return b;
    b = this.bake(RIGS[name]);
    this.rigs.set(name, b);
    return b;
  }

  private bake(rig: Rig, rawClip?: string): Baked {
    const src = skinnedOf(rig.src ?? `q/chars/${rig.body}`)!;
    const height = rig.height ?? HEIGHT;
    const frames = rig.frames ?? FRAMES;
    const clipsFrom = rig.ownClips ? src.clips : skinnedOf('q/chars/anims')!.clips;
    const obj = cloneSkinned(src.scene);
    const roots = [obj, ...(rig.extras ?? []).map((k) => skinnedOf(`q/chars/${k}`)).filter((x) => !!x).map((x) => cloneSkinned(x!.scene))];
    for (const r of roots) r.updateMatrixWorld(true);
    const meshes: THREE.SkinnedMesh[] = [];
    /** Base bodies contribute only their head (and eyes): the outfit covers the rest. */
    const headOnly = new Set<THREE.SkinnedMesh>();
    roots.forEach((r, i) => r.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      meshes.push(m);
      if (i > 0 && /^base/.test(rig.extras![i - 1]) && !/eye/i.test(m.name)) headOnly.add(m);
    }));
    const bone = (re: RegExp) => { let found: THREE.Object3D | null = null; obj.traverse((o) => { if (!found && (o as THREE.Bone).isBone && re.test(o.name)) found = o; }); return found as THREE.Object3D | null; };
    const handR = bone(/^hand_r$|^Fist\.?R|LowerArm\.R/i), head = bone(/^head$/i), handL = bone(/^hand_l$|^Fist\.?L|LowerArm\.L/i);
    const back = bone(/^Torso$/) ?? bone(/^Back$/), pelvis = bone(/^pelvis$/i);
    const headVertex = (m: THREE.SkinnedMesh, i: number) => {
      const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); }
      return /head|neck/i.test(m.skeleton.bones[best]?.name ?? '');
    };

    // Per-vertex colours from the texture, and which triangles are team cloth.
    const colors: Float32Array[] = [];
    const teamVert = new Set<number>();
    const boneOf = (m: THREE.SkinnedMesh, i: number): [string, number] => {
      const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); }
      return [m.skeleton.bones[best]?.name ?? '', bw];
    };
    const neutralIdx: number[] = [], teamIdx: number[] = [];
    let base = 0;
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const pos = m.geometry.attributes.position, uv = m.geometry.attributes.uv;
      const sample = textureSampler(mat.map);
      const c = new Float32Array(pos.count * 3);
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        if (sample && uv) sample(uv.getX(i), uv.getY(i), tmp); else tmp.setRGB(1, 1, 1);
        tmp.multiply(mat.color);
        if (rig.paint && /Superhero/.test(mat.name)) {
          const p = rig.paint(...boneOf(m, i));
          if (p === 'team') teamVert.add(base + i);
          else if (p) tmp.copy(p);
        }
        if (/hair/i.test(mat.name)) tmp.multiply(HAIR[(meshes.length + i) % 1]); // the hair texture is grey, meant to be tinted
        c[i * 3] = tmp.r; c[i * 3 + 1] = tmp.g; c[i * 3 + 2] = tmp.b;
      }
      colors.push(c);
      const idx = m.geometry.index;
      const tris = idx ? idx.count / 3 : pos.count / 3;
      const hsl = { h: 0, s: 0, l: 0 };
      for (let t = 0; t < tris; t++) {
        const a = idx ? idx.getX(t * 3) : t * 3, b2 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, c2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        tmp.setRGB((c[a * 3] + c[b2 * 3] + c[c2 * 3]) / 3, (c[a * 3 + 1] + c[b2 * 3 + 1] + c[c2 * 3 + 1]) / 3, (c[a * 3 + 2] + c[b2 * 3 + 2] + c[c2 * 3 + 2]) / 3);
        tmp.getHSL(hsl, THREE.SRGBColorSpace);
        if (headOnly.has(m) && !(headVertex(m, a) && headVertex(m, b2) && headVertex(m, c2))) continue;
        const painted = teamVert.has(base + a) && teamVert.has(base + b2) && teamVert.has(base + c2);
        const out = painted || rig.team(mat.name, hsl.h * 360, hsl.s, hsl.l) ? teamIdx : neutralIdx;
        out.push(base + a, base + b2, base + c2);
      }
      base += pos.count;
    }
    const colorAttr = new THREE.BufferAttribute(new Float32Array(base * 3), 3);
    let o = 0;
    for (const c of colors) { colorAttr.array.set(c, o); o += c.length; }

    // Normalise: feet on the ground, HEIGHT tall, facing -z like every unit.
    const mixers = roots.map((r) => new THREE.AnimationMixer(r));
    const fix = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const sampleFrame = (): Float32Array => {
      for (const r of roots) r.updateMatrixWorld(true);
      const p = new Float32Array(base * 3);
      let k = 0;
      for (const m of meshes) {
        const n = m.geometry.attributes.position.count;
        for (let i = 0; i < n; i++, k++) {
          m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(fix);
          p[k * 3] = v.x; p[k * 3 + 1] = v.y; p[k * 3 + 2] = v.z;
        }
      }
      return p;
    };
    const clip = (name: string) => clipsFrom.find((c) => c.name === name) ?? clipsFrom.find((c) => c.name.endsWith(name.split('|').pop()!)) ?? clipsFrom[0];
    // Measure in the idle pose.
    {
      const acts = mixers.map((mx, i) => mx.clipAction(clip(rig.clips[0]), roots[i]));
      for (const a of acts) a.play();
      for (const mx of mixers) mx.setTime(0);
      const p = sampleFrame();
      let minY = Infinity, maxY = -Infinity, cx = 0, cz = 0;
      for (let i = 0; i < base; i++) { minY = Math.min(minY, p[i * 3 + 1]); maxY = Math.max(maxY, p[i * 3 + 1]); cx += p[i * 3]; cz += p[i * 3 + 2]; }
      const s = height / (maxY - minY);
      fix.makeRotationY(Math.PI).premultiply(new THREE.Matrix4().makeScale(s, s, s));
      fix.premultiply(new THREE.Matrix4().makeTranslation((-cx / base) * -s, -minY * s, (-cz / base) * -s));
      for (const a of acts) a.stop();
    }
    const neutralIndex = new THREE.BufferAttribute(new Uint32Array(neutralIdx), 1);
    const teamIndex = new THREE.BufferAttribute(new Uint32Array(teamIdx.length ? teamIdx : [0, 0, 0]), 1);
    const boneMat = (bn: THREE.Object3D | null) => (bn ? bn.matrixWorld.clone().premultiply(fix) : fix.clone());
    if (rawClip) {
      // One still pose as plain geometry (the seated rider).
      const c = clip(rawClip);
      mixers.forEach((mx, i) => { mx.stopAllAction(); mx.clipAction(c, roots[i]).reset().play(); mx.setTime(0); });
      const posAttr = new THREE.BufferAttribute(sampleFrame(), 3);
      const n = new THREE.BufferGeometry();
      n.setAttribute('position', posAttr); n.setAttribute('color', colorAttr); n.setIndex(neutralIndex);
      const t = new THREE.BufferGeometry();
      t.setAttribute('position', posAttr); t.setIndex(teamIndex);
      for (const mx of mixers) mx.stopAllAction();
      return {
        models: [], frames: [1, 1, 1, 1], durations: [1, 1, 1, 1], back: [[boneMat(back)]], saddleTop: [[0]],
        hand: [[boneMat(handR)]], head: [[boneMat(head)]], lhand: [[boneMat(handL)]],
        raw: { n: n.toNonIndexed(), t: t.toNonIndexed(), pelvis: new THREE.Vector3().setFromMatrixPosition(boneMat(pelvis)) },
      };
    }
    const b: Baked = { models: [], frames, durations: [], hand: [], head: [], lhand: [], back: [], saddleTop: [] };
    rig.clips.forEach((name, pose) => {
      const c = clip(name);
      mixers.forEach((mx, i) => { mx.stopAllAction(); mx.clipAction(c, roots[i]).reset().play(); });
      b.durations[pose] = Math.max(0.3, c.duration);
      b.models[pose] = []; b.hand[pose] = []; b.head[pose] = []; b.lhand[pose] = []; b.back[pose] = []; b.saddleTop[pose] = [];
      for (let f = 0; f < frames[pose]; f++) {
        for (const mx of mixers) mx.setTime((f / frames[pose]) * c.duration);
        const p = sampleFrame();
        const posAttr = new THREE.BufferAttribute(p, 3);
        const n = new THREE.BufferGeometry();
        n.setAttribute('position', posAttr);
        n.setAttribute('color', colorAttr);
        n.setIndex(neutralIndex);
        n.computeBoundingSphere();
        const t = new THREE.BufferGeometry();
        t.setAttribute('position', posAttr);
        t.setIndex(teamIndex);
        const m = new InstancedModel(n, t, this.parent, CAP);
        this.all.push(m);
        b.models[pose].push(m);
        const bm = boneMat(back);
        b.back[pose].push(bm);
        // Highest point of the body around the saddle: the rider sits on the back, not inside it.
        const sx = bm.elements[12], sz = bm.elements[14];
        let top = bm.elements[13];
        for (let i = 0; i < base; i++) {
          if (Math.abs(p[i * 3] - sx) < 0.07 && Math.abs(p[i * 3 + 2] - sz) < 0.1) top = Math.max(top, p[i * 3 + 1]);
        }
        b.saddleTop[pose].push(top);
        b.hand[pose].push(boneMat(handR));
        b.head[pose].push(boneMat(head));
        b.lhand[pose].push(boneMat(handL));
      }
    });
    for (const mx of mixers) mx.stopAllAction();
    return b;
  }

  private seat: Baked | null = null;
  /** The seated rider, baked once as plain geometry. */
  private seated(): Baked {
    if (!this.seat) this.seat = this.bake(RIGS.riderSit, 'Sitting_Idle_Loop');
    return this.seat;
  }

  /** Weapons, hats and shields for one look, baked per pose and frame against its rig's bones. */
  private bakeGear(look: Look): InstancedModel[][] {
    const r = this.rig(look.rig);
    const out: InstancedModel[][] = [];
    const strip = (m: THREE.Matrix4) => {
      // Keep the bone's position and orientation but not its scale (bones carry the import scale).
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      m.decompose(p, q, s);
      const k = HEIGHT / 1.75; // gear is modelled for a 1.75-unit person
      return new THREE.Matrix4().compose(p, q, new THREE.Vector3(k, k, k));
    };
    const seat = look.mount ? this.seated() : null;
    for (let pose = 0; pose < 4; pose++) {
      out[pose] = [];
      for (let f = 0; f < r.frames[pose]; f++) {
        const n: G[] = [], t: G[] = [];
        // Mounted: the seated rider rides the horse's back bone in this frame; gear follows the rider.
        let hand = r.hand[pose][f], head = r.head[pose][f], lhand = r.lhand[pose][f];
        if (seat?.raw) {
          const saddle = new THREE.Vector3().setFromMatrixPosition(r.back[pose][f]);
          saddle.y = r.saddleTop[pose][f];
          const P = new THREE.Matrix4().makeTranslation(saddle.x - seat.raw.pelvis.x, saddle.y - seat.raw.pelvis.y + 0.06, saddle.z - seat.raw.pelvis.z + 0.02);
          n.push(seat.raw.n.clone().applyMatrix4(P));
          t.push(seat.raw.t.clone().applyMatrix4(P));
          t.push(new THREE.BoxGeometry(0.24, 0.02, 0.28).translate(saddle.x, saddle.y + 0.005, saddle.z + 0.02)); // saddle cloth
          hand = P.clone().multiply(seat.hand[0][0]);
          head = P.clone().multiply(seat.head[0][0]);
          lhand = P.clone().multiply(seat.lhand[0][0]);
        }
        const add = (gear: Gear | undefined, m: THREE.Matrix4) => {
          if (!gear) return;
          const nn: G[] = [], tt: G[] = [];
          gear(nn, tt);
          for (const g of nn) n.push(g.applyMatrix4(m));
          for (const g of tt) t.push(g.applyMatrix4(m));
        };
        // Hand bone: +Z runs through the fist (blades and shafts), +Y along the fingers (barrels).
        add(look.hand && look.hand !== 'bow' ? HAND[look.hand] : undefined, strip(hand).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
        // Head bone sits at the base of the skull: hats go on top.
        add(look.head ? HEAD[look.head] : undefined, strip(head).multiply(new THREE.Matrix4().makeTranslation(0, 0.14, 0)));
        // Shield: at the left forearm, facing out and a little forward whatever the arm does.
        if (look.hand === 'bow') {
          const p = new THREE.Vector3().setFromMatrixPosition(lhand);
          const k = HEIGHT / 1.75;
          add(BOW, new THREE.Matrix4().compose(p, new THREE.Quaternion(), new THREE.Vector3(k, k, k)));
        }
        if (look.shield) {
          const p = new THREE.Vector3().setFromMatrixPosition(lhand);
          const k = HEIGHT / 1.75;
          add(SHIELD, new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -0.5), new THREE.Vector3(k, k, k)));
        }
        const merge = (gs: G[], withColor: boolean) => {
          if (!gs.length) return new THREE.BoxGeometry(0.001, 0.001, 0.001).translate(0, -5, 0);
          const flat = gs.map((g) => { const x = g.index ? g.toNonIndexed() : g; x.deleteAttribute('uv'); x.deleteAttribute('normal'); if (!withColor) x.deleteAttribute('color'); return x; });
          return mergeAll(flat);
        };
        const m = new InstancedModel(merge(n, true), merge(t, false), this.parent, CAP);
        this.all.push(m);
        out[pose].push(m);
      }
    }
    return out;
  }
}

const gearKey = (l: Look) => (l.hand || l.head || l.shield || l.mount ? `${l.rig}:${l.hand ?? ''}:${l.head ?? ''}:${l.shield ? 1 : 0}:${l.mount ? 1 : 0}` : '');

function mergeAll(gs: G[]): G {
  let count = 0;
  for (const g of gs) count += g.attributes.position.count;
  const hasColor = !!gs[0].attributes.color;
  const pos = new Float32Array(count * 3), colr = hasColor ? new Float32Array(count * 3) : null;
  let o = 0;
  for (const g of gs) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    if (colr && g.attributes.color) colr.set(g.attributes.color.array as Float32Array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (colr) out.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  return out;
}

function textureSampler(tex: THREE.Texture | null): ((u: number, v: number, out: THREE.Color) => void) | null {
  const img = tex?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || !img.width) return null;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height).data;
  const W = img.width, H = img.height;
  return (u, v, out) => {
    const x = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor((v - Math.floor(v)) * H)));
    const i = (y * W + x) * 4;
    out.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
  };
}
