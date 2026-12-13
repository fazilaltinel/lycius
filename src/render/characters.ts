import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { EntityKind } from '../data/entities';
import type { FogLayer } from './fog';
import { skinnedOf } from './assets';
import { uniform, Uniform } from './uniforms';
import { MotionState, Pose, transition } from './gait';
import { PoseAtlas, PoseBatch, PoseFrame } from './poses';

/**
 * Animated people (Quaternius CC0 characters on the universal skeleton).
 *
 * Bake a few samples from the original skeleton, then interpolate them on the GPU.
 * Body and gear use the same per-instance phase, including during the gallop.
 */
/** Poses per state. Idle is a single still pose: looping idles looked fidgety in crowds. */
const FRAMES = [1, 8, 6, 6, 8];
/** World height of a character before the land-unit scale. */
const HEIGHT = 0.82;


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

const LINEN = new THREE.Color('#d3c3a4'), LEATHER = new THREE.Color('#67422b');
const SLATE = new THREE.Color('#484b51'), SKIN = new THREE.Color('#c38b64');
const HAIR = new THREE.Color('#6b4a2e');
const JACKET = new THREE.Color('#58623f'), TROUSERS = new THREE.Color('#4a5238'), BOOTS = new THREE.Color('#2b2a26');

const UAL_TEAM = {
  ranger: (_m: string, h: number, s: number) => h > 70 && h < 170 && s > 0.18,
  peasant: (m: string, _h: number, s: number, l: number) => m === 'MI_Peasant' && l > 0.4 && s < 0.5,
};

const RIGS: Record<string, Rig> = {
  citizen: { body: 'peasant', extras: ['baseM', 'hairM'], clips: ['Idle_Loop', 'Walk_Loop', 'Punch_Jab', 'Interact'], team: UAL_TEAM.peasant },
  citizenF: { body: 'peasantF', extras: ['baseF', 'hairF'], clips: ['Idle_Loop', 'Walk_Loop', 'Punch_Jab', 'Interact'], team: UAL_TEAM.peasant },
  melee: { body: 'ranger', extras: ['baseM'], clips: ['Idle_Loop', 'Walk_Loop', 'Sword_Attack', 'Interact'], team: UAL_TEAM.ranger },
  archer: { body: 'ranger', extras: ['baseM'], clips: ['Idle_Loop', 'Walk_Loop', 'Spell_Simple_Shoot', 'Interact'], team: UAL_TEAM.ranger },
  gunner: { body: 'ranger', extras: ['baseM'], clips: ['Pistol_Idle_Loop', 'Walk_Loop', 'Pistol_Shoot', 'Interact'], team: UAL_TEAM.ranger },
  horse: {
    body: 'Horse', src: 'q/animals/Horse', ownClips: true, height: 0.98, frames: [1, 8, 1, 6, 10],
    clips: ['Idle', 'Walk', 'Idle', 'Eating'], team: () => false,
  },
  riderSit: { body: 'ranger', extras: ['baseM'], clips: ['Sitting_Idle_Loop', 'Sitting_Idle_Loop', 'Sitting_Idle_Loop', 'Sitting_Idle_Loop'], team: UAL_TEAM.ranger },
  modern: {
    // The base body is a fitted suit: it becomes the uniform, in team colour; skin stays.
    body: 'baseM', clips: ['Pistol_Idle_Loop', 'Walk_Loop', 'Pistol_Shoot', 'Interact'],
    team: () => false,
    paint: b => {
      if (/^(head|neck)/i.test(b) || /hand|index|middle|ring|pinky|thumb/i.test(b)) return null; // face and hands stay skin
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
  g.userData.metal = c === IRON || c === BRONZE;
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
    n.push(col(new THREE.CylinderGeometry(0.112, 0.118, 0.023, 12).translate(0, 0.106, 0), DARK));
    for (const side of [-1, 1]) n.push(col(new THREE.BoxGeometry(0.023, 0.112, 0.079).rotateX(-0.24).translate(side * 0.092, 0.056, -0.03), BRONZE));
    t.push(new THREE.TorusGeometry(0.134, 0.036, 5, 12, Math.PI).rotateY(Math.PI / 2).translate(0, 0.136, 0.03));
  },
  greatHelm: (n, t) => {
    n.push(col(new THREE.CylinderGeometry(0.113, 0.127, 0.201, 10).translate(0, 0.068, 0), IRON));
    n.push(col(new THREE.CylinderGeometry(0.119, 0.123, 0.026, 10).translate(0, 0.065, 0), DARK));
    n.push(col(new THREE.BoxGeometry(0.021, 0.182, 0.028).translate(0, 0.065, -0.119), BRONZE));
    t.push(new THREE.ConeGeometry(0.067, 0.201, 6).rotateX(-0.43).translate(0, 0.241, 0));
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
    n.push(col(new THREE.CylinderGeometry(0.089, 0.102, 0.091, 9).translate(0, 0.156, 0), DARK));
    n.push(col(new THREE.CylinderGeometry(0.164, 0.164, 0.01, 3).translate(0, 0.16, 0), BRONZE));
    t.push(new THREE.BoxGeometry(0.03, 0.03, 0.03).translate(0, 0.17, -0.1));
  },
  beret: (n, t) => {
    n.push(col(new THREE.CylinderGeometry(0.11, 0.11, 0.041, 10).translate(0, 0.073, 0), BOOTS));
    t.push(new THREE.SphereGeometry(0.134, 10, 5).scale(1, 0.55, 1).rotateZ(0.26).translate(-0.022, 0.102, 0));
    n.push(col(new THREE.BoxGeometry(0.045, 0.046, 0.016).translate(0.028, 0.109, -0.121), BRONZE));
  },
  combat: (n, t) => {
    t.push(new THREE.CylinderGeometry(0.112, 0.119, 0.025, 12).scale(1, 1, 1.08).translate(0, 0.082, 0));
    n.push(col(new THREE.SphereGeometry(0.115, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1.08).translate(0, 0.06, 0), new THREE.Color('#4f5540')));
    n.push(col(new THREE.CylinderGeometry(0.125, 0.125, 0.012, 12).translate(0, 0.06, 0), new THREE.Color('#4f5540')));
  },
  kepi: (n, t) => {
    n.push(col(new THREE.CylinderGeometry(.105, .122, .118, 10).rotateX(.14).translate(0, .156, .01), SLATE));
    n.push(col(new THREE.CylinderGeometry(.116, .121, .019, 10).scale(1, 1, .67).translate(0, .098, -.08), BOOTS));
    t.push(new THREE.CylinderGeometry(.119, .121, .039, 10).translate(0, .123, 0));
    n.push(col(new THREE.BoxGeometry(.034, .031, .016).translate(0, .145, -.12), BRONZE));
  },
  mitre: (n, t) => {
    t.push(new THREE.ConeGeometry(0.09, 0.24, 4).rotateY(Math.PI / 4).translate(0, 0.2, 0));
    n.push(col(new THREE.CylinderGeometry(0.095, 0.095, 0.03, 8).translate(0, 0.09, 0), BRONZE));
  },
};
const HAIRCUT: Gear = (n, t) => {
  n.push(col(new THREE.SphereGeometry(0.115, 10, 5, 0, Math.PI * 2, 0, 1.96)
    .scale(.99, .86, 1.04).translate(0, .146, .023), HAIR));
  t.push(new THREE.CylinderGeometry(.116, .115, .034, 10).scale(1, 1, 1.08).translate(0, .141, .013));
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
  n.push(col(new THREE.CylinderGeometry(0.198, 0.198, 0.025, 16).rotateZ(Math.PI / 2).translate(-0.047, 0, 0), BRONZE));
  n.push(col(new THREE.TorusGeometry(0.128, 0.008, 4, 16).rotateY(Math.PI / 2).translate(-0.067, 0, 0), BRONZE));
  t.push(new THREE.CylinderGeometry(0.177, 0.177, 0.033, 16).rotateZ(Math.PI / 2).translate(-0.05, 0, 0));
  n.push(col(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 8).rotateZ(Math.PI / 2).translate(-0.065, 0, 0), BRONZE));
};

interface Look { rig: string; uniform?: Uniform; hand?: string; head?: string; shield?: boolean; /** Mounted: rig is the horse, a seated rider rides on it. */ mount?: boolean }

/** Which look each foot unit uses. Kinds not listed keep their hand-built model. */
export const LOOKS: Partial<Record<EntityKind, Look>> = {
  [EntityKind.Citizen]: { rig: 'citizen' },
  [EntityKind.Spearman]: { uniform: 'hide', rig: 'melee', hand: 'spear' },
  [EntityKind.Hoplite]: { uniform: 'bronze', rig: 'melee', hand: 'spear', head: 'crest', shield: true },
  [EntityKind.Pikeman]: { uniform: 'mail', rig: 'melee', hand: 'pike', head: 'kettle' },
  [EntityKind.Halberdier]: { uniform: 'plate', rig: 'melee', hand: 'halberd', head: 'morion' },
  [EntityKind.Bowman]: { uniform: 'mantle', rig: 'archer', hand: 'bow' },
  [EntityKind.CompositeBowman]: { uniform: 'scout', rig: 'archer', hand: 'bow', head: 'kettle' },
  [EntityKind.Crossbowman]: { uniform: 'hide', rig: 'archer', hand: 'crossbow', head: 'kettle' },
  [EntityKind.Musketeer]: { uniform: 'coat', rig: 'gunner', hand: 'musket', head: 'broad' },
  [EntityKind.Fusilier]: { uniform: 'coat', rig: 'gunner', hand: 'musket', head: 'tricorne' },
  [EntityKind.Grenadier]: { uniform: 'coat', rig: 'gunner', hand: 'musket', head: 'mitre' },
  [EntityKind.Scout]: { uniform: 'scout', rig: 'horse', mount: true, head: 'broad' },
  [EntityKind.Rider]: { uniform: 'hide', rig: 'horse', mount: true, hand: 'spear' },
  [EntityKind.Horseman]: { uniform: 'bronze', rig: 'horse', mount: true, hand: 'spear', head: 'crest' },
  [EntityKind.Knight]: { uniform: 'plate', rig: 'horse', mount: true, hand: 'sword', head: 'greatHelm', shield: true },
  [EntityKind.Cuirassier]: { uniform: 'plate', rig: 'horse', mount: true, hand: 'sword', head: 'morion' },
  [EntityKind.Dragoon]: { uniform: 'coat', rig: 'horse', mount: true, hand: 'musket', head: 'tricorne' },
  [EntityKind.Rifleman]: { uniform: 'coat', rig: 'gunner', hand: 'rifle', head: 'kepi' },
  [EntityKind.Infantry]: { uniform: 'field', rig: 'modern', hand: 'rifle', head: 'combat' },
  [EntityKind.AssaultInfantry]: { uniform: 'field', rig: 'modern', hand: 'rifle', head: 'beret' },
  [EntityKind.MachineGunner]: { uniform: 'expedition', rig: 'modern', hand: 'rifle', head: 'combat' },
  [EntityKind.AntiTank]: { uniform: 'field', rig: 'modern', hand: 'launcher', head: 'combat' },
  [EntityKind.MissileTeam]: { uniform: 'signals', rig: 'modern', hand: 'launcher', head: 'combat' },
};

interface Baked {
  atlas?: PoseAtlas;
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
  chest: THREE.Matrix4[][];
}

// Several cinematic scenes can share the immutable samples without sharing instance buffers.
const rigs = new Map<string, Baked>();
const accessories = new Map<string, PoseAtlas>();

/** Batches animated citizens, foot units and cavalry for one scene. */
export class CharacterBank {
  private bodies = new Map<string, PoseBatch>();
  private gear: Partial<Record<EntityKind, PoseBatch>> = {};
  private all: PoseBatch[] = [];
  private riders?: PoseBatch;
  private source = new THREE.Vector4();
  private oldHand = new THREE.Vector3();
  private parts = new Map<string, PoseBatch>();
  private prepared = new Set<EntityKind>();
  private ready = !!skinnedOf('q/chars/anims') && !!skinnedOf('q/chars/ranger');

  constructor(private parent: THREE.Object3D, private fog: FogLayer) {}

  available(kind: EntityKind) {
    const look = LOOKS[kind];
    if (!this.ready || !look) return false;
    const rig = RIGS[look.rig];
    return !!skinnedOf(rig.src ?? `q/chars/${rig.body}`);
  }

  // Allocate batches on the first snapshot of each kind, including in-place
  // upgrades. Unused ages need neither instance buffers nor animation atlases.
  prepare(kind: EntityKind) {
    if (this.prepared.has(kind) || !this.available(kind)) return;
    this.prepared.add(kind);
    const look = LOOKS[kind]!;
    const group = new THREE.Group();
    const body = (key: string) => {
      if (this.bodies.has(key)) return;
      const model = new PoseBatch(group, this.rig(key).atlas!, key === 'horse');
      this.bodies.set(key, model);
      this.all.push(model);
    };
    const accessory = (style: Look, key: string, seated = false) => {
      let batch = this.parts.get(key);
      if (!batch) {
        let atlas = accessories.get(key);
        if (!atlas) {
          atlas = this.bakeGear(style, seated);
          accessories.set(key, atlas);
        }
        batch = new PoseBatch(group, atlas);
        this.all.push(batch);
        this.parts.set(key, batch);
      }
      return batch;
    };
    body(look.rig);
    if (look.rig === 'citizen' && skinnedOf('q/chars/peasantF')) body('citizenF');
    if (look.mount) this.riders ??= accessory({ rig: 'horse', mount: true }, 'rider', true);
    if (look.uniform || look.hand || look.head || look.shield) this.gear[kind] = accessory(look, gearKey(look));
    if (group.children.length) {
      this.fog.applyAll(group);
      this.parent.add(group);
    }
  }

  has(kind: EntityKind) { return this.prepared.has(kind); }

  begin() { for (const m of this.all) m.begin(); }
  end() { for (const m of this.all) m.end(); }

  /** Use one phase for a character's body, clothing and mount. */
  push(kind: EntityKind, id: number, state: MotionState, pose: Pose, now: number, mat: THREE.Matrix4, color: THREE.Color, far = false, hand?: THREE.Vector3, region = 0) {
    const look = LOOKS[kind]!;
    const key = look.rig === 'citizen' && id % 3 === 1 && this.bodies.has('citizenF') ? 'citizenF' : look.rig;
    const r = rigs.get(key)!;
    const count = r.frames[pose];
    const stride = pose === Pose.Walk || pose === Pose.Run;
    const phase = ((stride ? state.cycle ?? 0 : now * .001 / r.durations[pose]) + id * .371) % 1;
    const time = phase * count;
    const weight = transition(state, pose, phase, now);
    let source: THREE.Vector4 | undefined;
    if (weight && state.fromPose !== undefined) {
      const length = r.frames[state.fromPose], t = (state.fromPhase ?? 0) * length;
      source = this.source.set(state.fromPose, t, (Math.floor(t) + 1) % length, weight);
    }
    const f = Math.floor(time), next = (f + 1) % count;
    const sway = pose === Pose.Idle ? Math.sin(now * 0.0029 + id) * 0.009 : 0;
    // Keep the existing stride layout. Eight tonal variants fit per region.
    const variation = region * 8 + ((id * 5) & 7) + 0.5 + sway;
    this.bodies.get(key)!.push(mat, color, pose, f, next, time - f, variation, far, source);
    this.gear[kind]?.push(mat, color, pose, f, next, time - f, variation, far, source);
    if (look.mount) this.riders?.push(mat, color, pose, f, next, time - f, variation, far, source);
    if (hand) {
      const a = r.hand[pose][f].elements, b = r.hand[pose][next].elements;
      const k = time - f;
      hand.set(a[12] + (b[12]-a[12])*k, a[13] + (b[13]-a[13])*k, a[14] + (b[14]-a[14])*k).applyMatrix4(mat);
    }
    if (source && hand) {
      const i = Math.floor(source.y), k = source.y - i;
      const a = r.hand[source.x][i].elements, b = r.hand[source.x][source.z].elements;
      this.oldHand.set(a[12] + (b[12]-a[12])*k, a[13] + (b[13]-a[13])*k, a[14] + (b[14]-a[14])*k);
      hand.lerp(this.oldHand.applyMatrix4(mat), weight);
    }
    return phase;
  }

  private rig(name: string): Baked {
    let b = rigs.get(name);
    if (!b) {
      b = this.bake(RIGS[name]);
      rigs.set(name, b);
    }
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
      // Keep the archer's silhouette. Other regiments wear their own headwear.
      if (/Head_Hood/.test(m.name) && rig !== RIGS.archer) return;
      if (/Pauldron/.test(m.name)) return;
      meshes.push(m);
      if (i > 0 && /^base/.test(rig.extras![i - 1]) && !/eye/i.test(m.name)) headOnly.add(m);
    }));
    const bone = (re: RegExp) => { let found: THREE.Object3D | null = null; obj.traverse((o) => { if (!found && (o as THREE.Bone).isBone && re.test(o.name)) found = o; }); return found as THREE.Object3D | null; };
    const handR = bone(/^hand_r$|^Fist\.?R|LowerArm\.R/i), head = bone(/^head$/i), handL = bone(/^hand_l$|^Fist\.?L|LowerArm\.L/i);
    const chest = bone(/^spine_03$/i);
    const back = bone(/^Torso$/) ?? bone(/^Back$/), pelvis = bone(/^pelvis$/i);
    const headVertex = (m: THREE.SkinnedMesh, i: number) => {
      const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); }
      return /head|neck/i.test(m.skeleton.bones[best]?.name ?? '');
    };

    // Per-vertex colours from the texture, and which triangles are team cloth.
    const colors: Float32Array[] = [];
    const teamVert = new Set<number>(), bare = new Set<number>();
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
      // Fit trousers and boot tops on a private copy. The civilian heads share this source asset.
      const tailored = rig === RIGS.modern && /Superhero/.test(mat.name);
      if (tailored) m.geometry = m.geometry.clone();
      const pos = m.geometry.attributes.position, uv = m.geometry.attributes.uv;
      const sample = textureSampler(mat.map);
      const c = new Float32Array(pos.count * 3);
      const tmp = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        if (sample && uv) sample(uv.getX(i), uv.getY(i), tmp); else tmp.setRGB(1, 1, 1);
        tmp.multiply(mat.color);
        if (tailored && rig.paint) {
          const p = rig.paint(...boneOf(m, i));
          if (p === 'team') { teamVert.add(base + i); tmp.copy(JACKET); }
          else tmp.copy(p ?? SKIN);
          const y = pos.getY(i);
          if (p === TROUSERS || p === BOOTS) {
            const x = pos.getX(i), centre = Math.sign(x) * .1;
            const ease = THREE.MathUtils.smoothstep(y, .04, .19) * (1 - THREE.MathUtils.smoothstep(y, .58, .88));
            pos.setX(i, x + (x - centre) * .32 * ease);
            pos.setZ(i, pos.getZ(i) * (1 + .28 * ease));
            if (y < .265) tmp.copy(BOOTS);
            else if (y < .31) tmp.copy(LEATHER);
          }
        }
        if (rig.body === 'peasant' || rig.body === 'peasantF') {
          if (/Belt/.test(m.name)) tmp.lerp(LEATHER, .52);
          if (/Legs/.test(m.name)) tmp.lerp(SLATE, .33);
          if (/Arms/.test(m.name) && mat.name === 'MI_Peasant') {
            if (/hand|index|middle|ring|pinky|thumb/i.test(boneOf(m, i)[0])) {
              bare.add(base + i);
              tmp.copy(SKIN);
            } else tmp.lerp(LINEN, .31);
          }
        }
        if (rig.body === 'ranger') {
          if (/Ranger_Legs/.test(m.name)) tmp.copy(rig === RIGS.gunner ? LINEN : SLATE);
          if (/Bracer/.test(m.name)) tmp.lerp(LEATHER, 0.54);
          if (/Ranger_Arms/.test(m.name) && mat.name === 'MI_Ranger' && rig === RIGS.gunner) tmp.copy(LINEN);
        }
        if (/hair/i.test(mat.name)) tmp.multiply(HAIR); // the hair texture is grey, meant to be tinted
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
        const cloth = !/Belt|Bracer|Feet|Legs|Pauldron/.test(m.name) && rig.team(mat.name, hsl.h * 360, hsl.s, hsl.l)
          && !bare.has(base + a) && !bare.has(base + b2) && !bare.has(base + c2);
        const out = painted || cloth ? teamIdx : neutralIdx;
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
      // The source pose sits on a chair. Spread the lower legs over the two flanks.
      const hip = new THREE.Vector3().setFromMatrixPosition(boneMat(pelvis));
      for (let i = 0; i < posAttr.count; i++) {
        const spread = THREE.MathUtils.smoothstep(hip.y - posAttr.getY(i), 0, 0.14);
        const side = Math.sign(posAttr.getX(i) - hip.x);
        posAttr.setX(i, posAttr.getX(i) + side * spread * 0.085);
        posAttr.setZ(i, posAttr.getZ(i) + spread * 0.082);
      }
      const n = new THREE.BufferGeometry();
      n.setAttribute('position', posAttr); n.setAttribute('color', colorAttr); n.setIndex(neutralIndex);
      const t = new THREE.BufferGeometry();
      t.setAttribute('position', posAttr); t.setIndex(teamIndex);
      for (const mx of mixers) mx.stopAllAction();
      return {
        frames: [1, 1, 1, 1], durations: [1, 1, 1, 1], back: [[boneMat(back)]], saddleTop: [[0]],
        chest: [[boneMat(chest)]], hand: [[boneMat(handR)]], head: [[boneMat(head)]], lhand: [[boneMat(handL)]],
        raw: { n, t, pelvis: new THREE.Vector3().setFromMatrixPosition(boneMat(pelvis)) },
      };
    }
    const baked: PoseFrame[][] = [];
    const b: Baked = { frames, durations: [], chest: [], hand: [], head: [], lhand: [], back: [], saddleTop: [] };
    const clips = [...rig.clips, rig === RIGS.horse ? 'Gallop' : 'Jog_Fwd_Loop'];
    clips.forEach((name, pose) => {
      const c = clip(name);
      mixers.forEach((mx, i) => { mx.stopAllAction(); mx.clipAction(c, roots[i]).reset().play(); });
      b.durations[pose] = Math.max(0.3, c.duration);
      baked[pose] = []; b.chest[pose] = []; b.hand[pose] = []; b.head[pose] = []; b.lhand[pose] = []; b.back[pose] = []; b.saddleTop[pose] = [];
      for (let f = 0; f < frames[pose]; f++) {
        for (const mx of mixers) mx.setTime((pose === Pose.Idle ? 0.38 : f / frames[pose]) * c.duration);
        const p = sampleFrame();
        const posAttr = new THREE.BufferAttribute(p, 3);
        const n = new THREE.BufferGeometry();
        n.setAttribute('position', posAttr);
        n.setAttribute('color', colorAttr);
        n.setIndex(neutralIndex);
        const t = new THREE.BufferGeometry();
        t.setAttribute('position', posAttr);
        t.setIndex(teamIndex);
        baked[pose].push({ neutral: n, team: t });
        const bm = boneMat(back);
        b.back[pose].push(bm);
        // Highest point of the body around the saddle: the rider sits on the back, not inside it.
        const sx = bm.elements[12], sz = bm.elements[14];
        let top = bm.elements[13];
        for (let i = 0; i < base; i++) {
          if (Math.abs(p[i * 3] - sx) < 0.07 && Math.abs(p[i * 3 + 2] - sz) < 0.1) top = Math.max(top, p[i * 3 + 1]);
        }
        b.saddleTop[pose].push(top);
        b.chest[pose].push(boneMat(chest));
        b.hand[pose].push(boneMat(handR));
        b.head[pose].push(boneMat(head));
        b.lhand[pose].push(boneMat(handL));
      }
    });
    for (const mx of mixers) mx.stopAllAction();
    b.atlas = new PoseAtlas(baked);
    return b;
  }

  private seat: Baked | null = null;
  /** The seated rider, baked once as plain geometry. */
  private seated(): Baked {
    if (!this.seat) this.seat = this.bake(RIGS.riderSit, 'Sitting_Idle_Loop');
    return this.seat;
  }

  /** Weapons, hats and shields for one look, baked per pose and frame against its rig's bones. */
  private bakeGear(look: Look, seated: boolean): PoseAtlas {
    const r = this.rig(look.rig);
    const out: PoseFrame[][] = [];
    const strip = (m: THREE.Matrix4) => {
      // Keep the bone's position and orientation but not its scale (bones carry the import scale).
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      m.decompose(p, q, s);
      const k = HEIGHT / 1.75; // gear is modelled for a 1.75-unit person
      return new THREE.Matrix4().compose(p, q, new THREE.Vector3(k, k, k));
    };
    const seat = look.mount ? this.seated() : null;
    const patterns = new Map<Gear, PoseFrame>();
    const dress: Gear = (n, t) => {
      const garments = uniform(look.uniform!);
      n.push(...garments.neutral);
      t.push(...garments.team);
    };
    for (let pose = 0; pose < r.frames.length; pose++) {
      out[pose] = [];
      for (let f = 0; f < r.frames[pose]; f++) {
        const n: G[] = [], t: G[] = [];
        // Mounted: the seated rider rides the horse's back bone in this frame; gear follows the rider.
        let chest = r.chest[pose][f], hand = r.hand[pose][f], head = r.head[pose][f], lhand = r.lhand[pose][f];
        if (seat?.raw) {
          const saddle = new THREE.Vector3().setFromMatrixPosition(r.back[pose][f]);
          saddle.y = r.saddleTop[pose][f];
          saddle.z -= 0.068;
          const hip = seat.raw.pelvis;
          const beat = f * Math.PI * 2 / r.frames[pose];
          const lean = pose === Pose.Run ? -.24 + .068 * Math.sin(beat) :
            pose === Pose.Walk ? -.07 + .026 * Math.sin(beat * 2) : 0;
          const rise = pose === Pose.Run ? .031 * (.5 - .5 * Math.cos(beat)) : 0;
          const P = new THREE.Matrix4().makeRotationX(lean).setPosition(saddle.x, saddle.y + .035 + rise, saddle.z)
            .multiply(new THREE.Matrix4().makeTranslation(-hip.x, -hip.y, -hip.z));
          if (seated) {
            n.push(fitted(seat.raw.n, P));
            t.push(fitted(seat.raw.t, P));
            saddleCloth(n, t, saddle);
            reins(n, head, P, seat);
          }
          chest = P.clone().multiply(seat.chest[0][0]);
          hand = P.clone().multiply(seat.hand[0][0]);
          head = P.clone().multiply(seat.head[0][0]);
          lhand = P.clone().multiply(seat.lhand[0][0]);
        }
        const add = (gear: Gear | undefined, m: THREE.Matrix4) => {
          if (!gear) return;
          let pattern = patterns.get(gear);
          if (!pattern) {
            const nn: G[] = [], tt: G[] = [];
            gear(nn, tt);
            pattern = { neutral: mergeAll(nn, true), team: mergeAll(tt, false) };
            patterns.set(gear, pattern);
          }
          if (pattern.neutral.attributes.position.count) n.push(fitted(pattern.neutral, m));
          if (pattern.team.attributes.position.count) t.push(fitted(pattern.team, m));
        };
        if (look.uniform) add(dress, strip(chest).multiply(new THREE.Matrix4().makeRotationY(Math.PI)));
        if (!look.head && !seated && (look.mount || look.rig === 'melee')) {
          add(HAIRCUT, strip(head).multiply(new THREE.Matrix4().makeRotationY(Math.PI)));
        }
        // Hand bone: +Z runs through the fist (blades and shafts), +Y along the fingers (barrels).
        if (look.hand && look.hand !== 'bow') {
          const grip = strip(hand);
          if ((look.mount || look.rig === 'melee') && pose !== Pose.Attack) {
            // A relaxed carry keeps long props clear of marching neighbours.
            const p = new THREE.Vector3().setFromMatrixPosition(hand);
            grip.makeRotationX(-0.18).scale(new THREE.Vector3().setScalar(HEIGHT / 1.75)).setPosition(p);
          } else grip.multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
          add(HAND[look.hand], grip);
        }
        // Head bone sits at the base of the skull: hats go on top.
        const rise = look.rig === 'archer' ? .092 : look.head === 'combat' || look.head === 'beret' ? .11 : .067;
        add(look.head ? HEAD[look.head] : undefined, strip(head).multiply(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, rise, 0)));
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
        out[pose].push({ neutral: mergeAll(n, true), team: mergeAll(t, false) });
      }
    }
    return new PoseAtlas(out);
  }
}

const gearKey = (l: Look) => `${l.rig}:${l.uniform ?? ''}:${l.hand ?? ''}:${l.head ?? ''}:${l.shield ? 1 : 0}:${l.mount ? 1 : 0}`;

// Only positions vary between samples. Leave the immutable indices and colours shared.
function fitted(pattern: G, transform: THREE.Matrix4) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', pattern.attributes.position.clone().applyMatrix4(transform));
  if (pattern.attributes.color) g.setAttribute('color', pattern.attributes.color);
  if (pattern.attributes.surface) g.setAttribute('surface', pattern.attributes.surface);
  return g.setIndex(pattern.index);
}

// The noseband follows the head bone while the ends follow the hands, even in a gallop.
function reins(n: G[], head: THREE.Matrix4, rider: THREE.Matrix4, seat: Baked) {
  const frame = new THREE.Matrix4().extractRotation(head).copyPosition(head);
  const up = new THREE.Vector3(0, 1, 0);
  function strap(a: THREE.Vector3, b: THREE.Vector3) {
    const axis = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(.005, .005, axis.length(), 5, 1, true);
    const mid = a.clone().lerp(b, .5);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, axis.normalize()));
    g.userData.trim = true;
    n.push(col(g.translate(mid.x, mid.y, mid.z), DARK));
  }
  n.push(col(new THREE.CylinderGeometry(.061, .066, .023, 10).scale(1, 1, 1.16)
    .translate(0, .168, 0).applyMatrix4(frame), LEATHER));
  for (const hand of [seat.hand, seat.lhand]) {
    const grip = new THREE.Vector3().setFromMatrixPosition(hand[0][0]).applyMatrix4(rider);
    const side = Math.sign(grip.x - rider.elements[12]);
    const cheek = new THREE.Vector3(side * .061, .168, 0).applyMatrix4(frame);
    const mid = grip.clone().lerp(cheek, .5);
    mid.y -= .053;
    mid.x += side * .042;
    strap(grip, mid);
    strap(mid, cheek);
    strap(cheek, new THREE.Vector3(side * .073, 0, 0).applyMatrix4(frame));
  }
}

function saddleCloth(n: G[], t: G[], p: THREE.Vector3) {
  const leather = new THREE.Color('#593723');
  n.push(col(new THREE.SphereGeometry(1, 10, 5).scale(0.146, 0.059, 0.182)
    .translate(p.x, p.y - 0.002, p.z + 0.029), leather));
  for (const s of [-1, 1]) {
    const x = p.x + s * 0.122;
    t.push(new THREE.BoxGeometry(0.021, 0.157, 0.314).translate(x, p.y - 0.095, p.z + 0.03));
    n.push(col(new THREE.BoxGeometry(0.024, 0.016, 0.316).translate(x, p.y - 0.17, p.z + 0.03), BRONZE));
    n.push(col(new THREE.BoxGeometry(0.063, 0.119, 0.122).translate(x, p.y - 0.064, p.z + 0.128), leather));
    n.push(col(new THREE.BoxGeometry(.009, .107, .019).translate(x + s*.034, p.y - .061, p.z + .128), DARK));
    n.push(col(new THREE.BoxGeometry(.012, .024, .023).translate(x + s*.036, p.y - .066, p.z + .128), BRONZE));
    n.push(col(new THREE.BoxGeometry(0.072, 0.024, 0.126).translate(x, p.y - 0.02, p.z + 0.128), WOOD));
  }
}

// Keep indexed vertices shared. Duplicating every corner for each animation sample
// makes a single seated rider cost several times the texture space of the horse.
function mergeAll(gs: G[], withColor: boolean): G {
  let count = 0, corners = 0;
  for (const g of gs) {
    count += g.attributes.position.count;
    corners += g.index?.count ?? g.attributes.position.count;
  }
  const pos = new Float32Array(count * 3), colors = withColor ? new Float32Array(pos.length) : null;
  const surface = new Uint8Array(count), indices = new Uint32Array(corners);
  let vertex = 0, corner = 0;
  for (const g of gs) {
    const length = g.attributes.position.count;
    pos.set(g.attributes.position.array, vertex * 3);
    if (colors) colors.set(g.attributes.color.array, vertex * 3);
    const flags = (g.userData.metal ? 1 : 0) | (g.userData.trim ? 2 : 0);
    if (g.attributes.surface) surface.set(g.attributes.surface.array, vertex);
    else surface.fill(flags, vertex, vertex + length);
    const n = g.index?.count ?? length;
    for (let i = 0; i < n; i++) indices[corner++] = vertex + (g.index ? g.index.getX(i) : i);
    vertex += length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('surface', new THREE.BufferAttribute(surface, 1));
  if (colors) out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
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
