import * as THREE from 'three';
import { FX } from '../data/palette';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BRONZE, CAP, DARK_WOOD, GUNMETAL, InstancedModel, IRON, KHAKI, model, OLIVE, part, roof, SKIN, STONE, WOOD } from './kit';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { PLAYER_COLORS, colorOf } from '../data/players';
import { MapData } from '../sim/mapgen';
import { FP } from '../sim/fixed';
import { SNAP_STRIDE } from '../protocol';
import { sampleHeight, WATER_Y } from './terrain';
import { FogLayer } from './fog';
import { eraBuildings, eraOf } from './architecture';
import { fit } from './assets';
import { CharacterBank, Pose } from './characters';
import { HealthLines, HealthRings } from './healthbars';

type G = THREE.BufferGeometry;
/** Model slot for the motorised scout (not an entity kind). */
const MOTOR_SCOUT = 1001;
/** Supply wagons become trucks in the Industrial age (drawn only). */
const SUPPLY_TRUCK = 1002;

/** A model from the Kenney kits when they are loaded, else the hand-built fallback. */
function kitOr(parent: THREE.Object3D, build: (n: G[], t: G[]) => boolean, fallback: (p: THREE.Object3D) => InstancedModel, cap = CAP): InstancedModel {
  const n: G[] = [], t: G[] = [];
  if (!build(n, t) || !n.length) return fallback(parent);
  if (!t.length) t.push(new THREE.BoxGeometry(0.01, 0.01, 0.01).translate(0, -1, 0));
  return model(n, t, parent, cap);
}


/** Interpolated render view of one sim entity. */
export interface RenderEnt {
  id: number;
  kind: number;
  owner: number;
  hp: number;
  px: number; pz: number; // previous snapshot
  x: number; z: number;   // current snapshot
  rx: number; rz: number; // rendered (interpolated)
  heading: number;
  /** Visible to the local player this frame. */
  seen: boolean;
  /** Construction progress ‰ (1000 = finished). */
  build: number;
  task: number;
  working: boolean;
  attacking: boolean;
  /** Plane parked at an airbase. */
  landed: boolean;
  /** When it last lost health (performance.now), for the fading health line. */
  hitAt?: number;
  /** Rendered aircraft position (for picking, bars, rings). */
  airX?: number; airY?: number; airZ?: number;
  /** Workers (buildings) or task target (units). */
  aux: number;
  /** Full health (cities grow with their owner's age; capitals have double). */
  maxHp: number;
  /** Captured city still joining its new nation: ticks left (0 otherwise). */
  assim: number;
  /** Generation of the id (it changes when a dead entity's id is reused). */
  gen: number;
  /** Raw fixed-point position. */
  fx: number;
  fy: number;
}

function citizenModel(parent: THREE.Object3D) {
  const legs = part(new THREE.CylinderGeometry(0.09, 0.1, 0.28, 6).translate(0, 0.14, 0), '#5b4a3c');
  const head = part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 0.66, 0), '#e7c3a2');
  const tool = part(new THREE.BoxGeometry(0.03, 0.4, 0.03).translate(0.17, 0.4, 0.05), '#8a6a4a');
  const body = new THREE.CylinderGeometry(0.11, 0.14, 0.32, 6).translate(0, 0.44, 0);
  return new InstancedModel(mergeGeometries([legs, head, tool])!, body, parent);
}

function scoutModel(parent: THREE.Object3D) {
  const horse = part(new THREE.BoxGeometry(0.22, 0.24, 0.7).translate(0, 0.38, 0), '#7a5a3f');
  const neck = part(new THREE.BoxGeometry(0.14, 0.32, 0.14).rotateX(-0.5).translate(0, 0.58, -0.32), '#7a5a3f');
  const legs = part(new THREE.BoxGeometry(0.2, 0.28, 0.6).translate(0, 0.14, 0), '#5d4330');
  const head = part(new THREE.SphereGeometry(0.08, 8, 6).translate(0, 0.98, 0.02), '#e7c3a2');
  const rider = new THREE.CylinderGeometry(0.09, 0.12, 0.34, 6).translate(0, 0.72, 0.04);
  return new InstancedModel(mergeGeometries([horse, neck, legs, head])!, rider, parent);
}

/** City: keep + surrounding houses. Team color on the roofs and banner. */
function cityModel(parent: THREE.Object3D) {
  const stone = '#b9b2a3';
  const wood = '#9b7a58';
  const neutral: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(1.6, 1.4, 1.6).translate(0, 0.7, 0), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.32, 0.36, 2.0, 8).translate(0.85, 1.0, 0.85), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.32, 0.36, 2.0, 8).translate(-0.85, 1.0, -0.85), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.02, 0.02, 1.0, 4).translate(0, 2.3, 0), '#5d4330'));
  team.push(new THREE.ConeGeometry(1.25, 0.8, 4).rotateY(Math.PI / 4).translate(0, 1.8, 0));
  team.push(new THREE.ConeGeometry(0.42, 0.6, 8).translate(0.85, 2.3, 0.85));
  team.push(new THREE.ConeGeometry(0.42, 0.6, 8).translate(-0.85, 2.3, -0.85));
  team.push(new THREE.BoxGeometry(0.4, 0.24, 0.02).translate(0.2, 2.65, 0));
  const houses: [number, number, number][] = [[2.1, -0.6, 0.2], [-2.0, 0.9, 1.1], [1.0, 2.1, 0.5], [-1.2, -2.0, -0.3], [2.0, 1.6, 0.8], [-2.2, -1.0, 0.9]];
  for (const [hx, hz, rot] of houses) {
    neutral.push(part(new THREE.BoxGeometry(0.7, 0.5, 0.55).rotateY(rot).translate(hx, 0.25, hz), wood));
    team.push(new THREE.ConeGeometry(0.55, 0.4, 4).rotateY(rot + Math.PI / 4).translate(hx, 0.7, hz));
  }
  // low stone ring wall segments
  for (let a = 0; a < 12; a++) {
    if (a === 3) continue; // gate
    const ang = (a / 12) * Math.PI * 2;
    neutral.push(
      part(new THREE.BoxGeometry(1.25, 0.35, 0.18).rotateY(-ang + Math.PI / 2).translate(Math.cos(ang) * 3.1, 0.17, Math.sin(ang) * 3.1), stone),
    );
  }
  const teamGeo = mergeGeometries(team.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  return new InstancedModel(mergeGeometries(neutral)!, teamGeo, parent);
}

/** Farm: tilled 3×3 field with crop rows and a small hut (team roof). */
function farmModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(2.9, 0.08, 2.9).translate(0, 0.04, 0), '#7a5c3e'));
  for (let i = 0; i < 6; i++) {
    const z = -1.15 + i * 0.4;
    neutral.push(part(new THREE.BoxGeometry(2.0, 0.16, 0.16).translate(-0.3, 0.12, z), i % 2 ? '#c9b458' : '#a7b84f'));
  }
  neutral.push(part(new THREE.BoxGeometry(0.5, 0.4, 0.5).translate(1.1, 0.2, -1.05), '#9b7a58'));
  team.push(new THREE.ConeGeometry(0.42, 0.34, 4).rotateY(Math.PI / 4).translate(1.1, 0.57, -1.05));
  // fence posts on the corners
  for (const [fx, fz] of [[-1.42, -1.42], [1.42, 1.42], [-1.42, 1.42]]) {
    neutral.push(part(new THREE.BoxGeometry(0.07, 0.3, 0.07).translate(fx, 0.15, fz), '#6b4f3a'));
  }
  const teamGeo = mergeGeometries(team.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  return new InstancedModel(mergeGeometries(neutral)!, teamGeo, parent);
}

/** Woodcutter's camp: hut, log pile and chopping block. */
function woodCampModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(0.9, 0.6, 0.8).translate(-0.3, 0.3, -0.2), '#8a6a4a'));
  for (let i = 0; i < 3; i++) {
    neutral.push(part(new THREE.CylinderGeometry(0.11, 0.11, 1.0, 6).rotateZ(Math.PI / 2).translate(0.35, 0.11 + (i === 2 ? 0.19 : 0), 0.45 + (i === 2 ? 0 : i * 0.22 - 0.11)), '#a07a52'));
  }
  neutral.push(part(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 7).translate(0.55, 0.11, -0.45), '#7a5a3f'));
  const roof = new THREE.ConeGeometry(0.72, 0.45, 4).rotateY(Math.PI / 4).translate(-0.3, 0.82, -0.2);
  return new InstancedModel(mergeGeometries(neutral)!, roof, parent);
}

/** Mine: rocky mound with a timbered entrance and a shed (team roof). */
function mineModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.DodecahedronGeometry(0.85, 0).scale(1, 0.6, 1).translate(-0.15, 0.25, -0.2), '#7d7a78'));
  neutral.push(part(new THREE.BoxGeometry(0.42, 0.42, 0.1).translate(-0.15, 0.25, 0.42), '#2a2520'));
  neutral.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(-0.4, 0.25, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(0.1, 0.25, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.6, 0.08, 0.1).translate(-0.15, 0.52, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.5, 0.4, 0.45).translate(0.62, 0.2, 0.35), '#9b7a58'));
  neutral.push(part(new THREE.BoxGeometry(0.3, 0.16, 0.2).translate(0.15, 0.1, 0.8), '#5d4330'));
  const roof = new THREE.ConeGeometry(0.42, 0.3, 4).rotateY(Math.PI / 4).translate(0.62, 0.55, 0.35);
  return new InstancedModel(mergeGeometries(neutral)!, roof, parent);
}


function footSoldier(parent: THREE.Object3D, weapon: 'spear' | 'bow', look = 0) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.CylinderGeometry(0.09, 0.1, 0.28, 6).translate(0, 0.14, 0), '#4d3f33'));
  n.push(part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 0.68, 0), SKIN));
  const helm = (c: string) => part(new THREE.SphereGeometry(0.115, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.7, 0), c);
  if (weapon === 'spear') {
    n.push(helm(look >= 2 ? IRON : BRONZE));
    if (look === 1) n.push(part(new THREE.BoxGeometry(0.03, 0.1, 0.2).translate(0, 0.84, 0), '#8c2f25')); // crest
    // shield: small round → big hoplon → none (two-handed pike / halberd)
    if (look <= 1) n.push(part(new THREE.CylinderGeometry(look ? 0.22 : 0.17, look ? 0.22 : 0.17, 0.04, 12).rotateX(Math.PI / 2).translate(-0.18, 0.44, 0.06), BRONZE));
    if (look >= 2) n.push(part(new THREE.CylinderGeometry(0.15, 0.15, 0.22, 6).translate(0, 0.47, 0), IRON)); // breastplate
    const len = look === 2 ? 2.0 : 1.15 + look * 0.1;
    n.push(part(new THREE.CylinderGeometry(0.015, 0.015, len, 4).translate(0.17, 0.05 + len / 2, 0.02), WOOD));
    if (look === 3) n.push(part(new THREE.BoxGeometry(0.03, 0.16, 0.14).translate(0.17, 0.05 + len - 0.1, 0.07), IRON)); // halberd blade
    else n.push(part(new THREE.ConeGeometry(0.035, 0.14, 4).translate(0.17, 0.12 + len, 0.02), IRON));
  } else if (look === 3) {
    // Musketeer: broad hat and a musket held across the body.
    n.push(part(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 10).translate(0, 0.77, 0), '#2b2622'));
    n.push(part(new THREE.CylinderGeometry(0.08, 0.1, 0.12, 8).translate(0, 0.83, 0), '#2b2622'));
    n.push(part(new THREE.CylinderGeometry(0.018, 0.018, 0.9, 5).rotateX(Math.PI / 2 - 0.5).translate(0.1, 0.55, 0.12), '#3a2e25'));
  } else if (look === 2) {
    // Crossbowman: iron helm and a crossbow.
    n.push(helm(IRON));
    n.push(part(new THREE.BoxGeometry(0.05, 0.05, 0.42).translate(0.12, 0.5, 0.12), WOOD));
    n.push(part(new THREE.BoxGeometry(0.42, 0.03, 0.03).translate(0.12, 0.5, 0.3), DARK_WOOD));
  } else {
    if (look === 1) n.push(helm(BRONZE));
    n.push(part(new THREE.TorusGeometry(0.22 + look * 0.04, 0.015, 4, 10, Math.PI).rotateZ(-Math.PI / 2).translate(0.16, 0.5, 0.06), WOOD));
    n.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 6).rotateX(0.3).translate(-0.06, 0.52, -0.13), DARK_WOOD));
  }
  const body = new THREE.CylinderGeometry(0.115, 0.145, 0.34, 6).translate(0, 0.45, 0);
  return model(n, [body], parent);
}

function riderModel(parent: THREE.Object3D, look = 0) {
  const n: THREE.BufferGeometry[] = [];
  const coat = look >= 2 ? '#e2d6c0' : '#5e4431';
  n.push(part(new THREE.BoxGeometry(0.26, 0.28, 0.78).translate(0, 0.42, 0), coat));
  n.push(part(new THREE.BoxGeometry(0.16, 0.36, 0.16).rotateX(-0.5).translate(0, 0.66, -0.36), coat));
  n.push(part(new THREE.BoxGeometry(0.24, 0.3, 0.66).translate(0, 0.15, 0), look >= 2 ? '#c9bca4' : '#3f2d21'));
  n.push(part(new THREE.SphereGeometry(0.085, 8, 6).translate(0, 1.07, 0.02), SKIN));
  n.push(part(new THREE.SphereGeometry(0.095, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.09, 0.02), look ? IRON : BRONZE));
  if (look >= 2) n.push(part(new THREE.CylinderGeometry(0.11, 0.13, 0.2, 6).translate(0, 0.86, 0.04), IRON)); // breastplate
  if (look === 3) n.push(part(new THREE.BoxGeometry(0.02, 0.5, 0.04).rotateX(-0.6).translate(0.17, 0.95, -0.12), IRON)); // sabre
  else n.push(part(new THREE.CylinderGeometry(0.014, 0.014, 1.3 + (look === 2 ? 0.5 : 0), 4).rotateX(Math.PI / 2 - 0.25).translate(0.16, 0.95, -0.2), WOOD));
  const team = [
    new THREE.CylinderGeometry(0.1, 0.13, 0.36, 6).translate(0, 0.8, 0.04),
    // Knights get a full caparison in team colors; others a saddle cloth.
    look === 2 ? new THREE.BoxGeometry(0.3, 0.26, 0.8).translate(0, 0.38, 0) : new THREE.BoxGeometry(0.32, 0.06, 0.4).translate(0, 0.58, 0.05),
  ];
  return model(n, team, parent);
}

function catapultModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  for (const x of [-0.28, 0.28]) {
    n.push(part(new THREE.BoxGeometry(0.08, 0.1, 1.0).translate(x, 0.2, 0), WOOD));
    for (const z of [-0.35, 0.35]) n.push(part(new THREE.CylinderGeometry(0.15, 0.15, 0.06, 10).rotateZ(Math.PI / 2).translate(x * 1.25, 0.15, z), DARK_WOOD));
  }
  n.push(part(new THREE.BoxGeometry(0.64, 0.08, 0.08).translate(0, 0.25, 0.3), WOOD));
  n.push(part(new THREE.BoxGeometry(0.64, 0.4, 0.08).translate(0, 0.42, 0.05), WOOD));
  n.push(part(new THREE.BoxGeometry(0.06, 0.06, 0.95).rotateX(0.55).translate(0, 0.52, -0.15), DARK_WOOD));
  n.push(part(new THREE.SphereGeometry(0.1, 6, 4).translate(0, 0.78, -0.55), STONE));
  const team = [new THREE.BoxGeometry(0.5, 0.18, 0.02).translate(0, 0.52, 0.1)];
  return model(n, team, parent);
}

function trebuchetModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  for (const x of [-0.3, 0.3]) {
    n.push(part(new THREE.BoxGeometry(0.08, 0.1, 1.1).translate(x, 0.1, 0), DARK_WOOD));
    n.push(part(new THREE.BoxGeometry(0.07, 1.2, 0.07).rotateX(0.25).translate(x, 0.6, 0.12), WOOD));
    n.push(part(new THREE.BoxGeometry(0.07, 1.2, 0.07).rotateX(-0.25).translate(x, 0.6, -0.12), WOOD));
  }
  n.push(part(new THREE.BoxGeometry(0.7, 0.06, 0.06).translate(0, 1.15, 0), WOOD));
  n.push(part(new THREE.BoxGeometry(0.06, 0.06, 1.7).rotateX(0.7).translate(0, 1.2, -0.1), DARK_WOOD));
  n.push(part(new THREE.BoxGeometry(0.3, 0.3, 0.3).translate(0, 0.75, 0.55), STONE));
  return model(n, [new THREE.BoxGeometry(0.62, 0.16, 0.02).translate(0, 0.35, 0.3)], parent);
}

function bombardModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  for (const x of [-0.26, 0.26]) n.push(part(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 12).rotateZ(Math.PI / 2).translate(x, 0.2, 0.05), DARK_WOOD));
  n.push(part(new THREE.BoxGeometry(0.4, 0.14, 0.8).translate(0, 0.22, 0.1), WOOD));
  n.push(part(new THREE.CylinderGeometry(0.13, 0.16, 0.95, 10).rotateX(Math.PI / 2 - 0.15).translate(0, 0.38, -0.25), '#4a4d50'));
  return model(n, [new THREE.BoxGeometry(0.42, 0.05, 0.3).translate(0, 0.31, 0.32)], parent);
}


/** Gunpowder-to-modern infantry. `role` picks the weapon; `look` 4..7 the era. */
function modernSoldier(parent: THREE.Object3D, role: 'line' | 'grenadier' | 'mg' | 'at' | 'missile', look: number) {
  const n: THREE.BufferGeometry[] = [];
  const trousers = look >= 6 ? OLIVE : look === 5 ? KHAKI : '#e2d6c0';
  n.push(part(new THREE.CylinderGeometry(0.09, 0.1, 0.28, 6).translate(0, 0.14, 0), trousers));
  n.push(part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 0.68, 0), SKIN));
  // Headgear by era: tricorne, kepi, steel helmet, modern helmet.
  if (look === 4) {
    n.push(part(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 3).translate(0, 0.77, 0), '#2b2622'));
  } else if (look === 5) {
    n.push(part(new THREE.CylinderGeometry(0.1, 0.11, 0.1, 8).translate(0, 0.79, 0), '#3b3a33'));
    n.push(part(new THREE.BoxGeometry(0.14, 0.02, 0.08).translate(0, 0.74, -0.09), '#2b2622'));
  } else {
    n.push(part(new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1).translate(0, 0.71, 0), look >= 7 ? '#55594a' : OLIVE));
  }
  if (look >= 7) n.push(part(new THREE.BoxGeometry(0.26, 0.22, 0.2).translate(0, 0.46, 0), '#4b4f3e')); // body armor
  if (role === 'line' || role === 'grenadier') {
    n.push(part(new THREE.CylinderGeometry(0.016, 0.016, look >= 6 ? 0.6 : 0.85, 5).rotateX(Math.PI / 2 - 0.4).translate(0.12, 0.55, -0.12), look >= 6 ? GUNMETAL : '#4a3a2c'));
    if (role === 'grenadier') n.push(part(new THREE.BoxGeometry(0.12, 0.1, 0.06).translate(-0.12, 0.38, 0.1), '#6b4f3a'));
  } else if (role === 'mg') {
    n.push(part(new THREE.BoxGeometry(0.06, 0.07, 0.55).translate(0, 0.24, -0.35), GUNMETAL));
    for (const a of [-0.5, 0.5]) n.push(part(new THREE.CylinderGeometry(0.01, 0.01, 0.26, 4).rotateZ(a).translate(Math.sin(a) * 0.1, 0.11, -0.5), GUNMETAL));
  } else {
    // Shoulder-fired tube (thicker for guided missiles).
    const r = role === 'missile' ? 0.06 : 0.045;
    n.push(part(new THREE.CylinderGeometry(r, r, 0.7, 8).rotateX(Math.PI / 2).translate(0.13, 0.66, -0.05), role === 'missile' ? '#4b5240' : OLIVE));
    if (role === 'missile') n.push(part(new THREE.BoxGeometry(0.12, 0.09, 0.12).translate(0.13, 0.58, 0.18), GUNMETAL));
  }
  const body = new THREE.CylinderGeometry(0.115, 0.145, 0.34, 6).translate(0, 0.45, 0);
  return model(n, [body], parent);
}

/** Field gun family: carriage, wheels, barrel; rocket artillery is a truck. */
function artilleryModel(parent: THREE.Object3D, look: number) {
  const n: THREE.BufferGeometry[] = [];
  if (look === 6) {
    // Rocket truck
    n.push(part(new THREE.BoxGeometry(0.5, 0.3, 1.2).translate(0, 0.35, 0), OLIVE));
    n.push(part(new THREE.BoxGeometry(0.46, 0.3, 0.35).translate(0, 0.62, -0.42), OLIVE));
    for (const z of [-0.4, 0.05, 0.4]) for (const x of [-0.28, 0.28]) n.push(part(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 10).rotateZ(Math.PI / 2).translate(x, 0.14, z), '#202224'));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) n.push(part(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 6).rotateX(Math.PI / 2 - 0.5).translate(-0.12 + i * 0.08, 0.72 + j * 0.08, 0.2), GUNMETAL));
    return model(n, [new THREE.BoxGeometry(0.52, 0.04, 0.5).translate(0, 0.51, 0.2)], parent);
  }
  const big = look >= 5;
  const wheel = big ? 0.24 : 0.2;
  for (const x of [-0.3, 0.3]) n.push(part(new THREE.CylinderGeometry(wheel, wheel, 0.06, 12).rotateZ(Math.PI / 2).translate(x, wheel, 0.05), big ? '#2a2b2c' : DARK_WOOD));
  n.push(part(new THREE.BoxGeometry(0.12, 0.08, 0.9).rotateX(-0.15).translate(0, 0.18, 0.45), big ? OLIVE : WOOD));
  if (look >= 4) n.push(part(new THREE.BoxGeometry(0.62, 0.32, 0.04).translate(0, 0.42, -0.08), big ? OLIVE : WOOD)); // shield
  const len = look === 5 ? 1.4 : look === 4 ? 1.05 : 0.9;
  const tilt = look === 5 ? 0.45 : 0.18;
  n.push(part(new THREE.CylinderGeometry(0.06, 0.09, len, 10).rotateX(Math.PI / 2 - tilt).translate(0, 0.38 + Math.sin(tilt) * len * 0.3, -len * 0.4), big ? GUNMETAL : '#3f3a33'));
  return model(n, [new THREE.BoxGeometry(0.3, 0.05, 0.3).translate(0, 0.3, 0.3)], parent);
}

/** Armor: wheeled car (0), tank (1), main battle tank (2). */
function armorModel(parent: THREE.Object3D, look: number) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const hullC = look === 2 ? '#7a7461' : OLIVE;
  if (look === 0) {
    n.push(part(new THREE.BoxGeometry(0.6, 0.32, 1.05).translate(0, 0.36, 0), hullC));
    for (const z of [-0.33, 0.33]) for (const x of [-0.34, 0.34]) n.push(part(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 10).rotateZ(Math.PI / 2).translate(x, 0.16, z), '#202224'));
    n.push(part(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 8).translate(0, 0.61, 0.05), hullC));
    n.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 6).rotateX(Math.PI / 2).translate(0, 0.63, -0.3), GUNMETAL));
    team.push(new THREE.BoxGeometry(0.62, 0.04, 0.3).translate(0, 0.53, 0.32));
  } else {
    const L = look === 2 ? 1.35 : 1.2, W = look === 2 ? 0.82 : 0.76;
    n.push(part(new THREE.BoxGeometry(W, 0.28, L).translate(0, 0.32, 0), hullC));
    for (const x of [-W / 2 + 0.07, W / 2 - 0.07]) n.push(part(new THREE.BoxGeometry(0.16, 0.24, L + 0.06).translate(x, 0.14, 0), '#2a2b2c'));
    const turret = look === 2 ? new THREE.BoxGeometry(0.56, 0.2, 0.62) : new THREE.CylinderGeometry(0.26, 0.3, 0.22, 10);
    n.push(part(turret.translate(0, 0.57, 0.08), hullC));
    n.push(part(new THREE.CylinderGeometry(0.035, 0.04, look === 2 ? 0.95 : 0.75, 8).rotateX(Math.PI / 2).translate(0, 0.58, -0.55), GUNMETAL));
    team.push(new THREE.BoxGeometry(W + 0.02, 0.04, 0.25).translate(0, 0.47, L / 2 - 0.15));
  }
  return model(n, team, parent);
}

function factoryModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.6, 0.9, 1.8).translate(0, 0.45, -0.3), '#8b5a45'));
  for (let i = 0; i < 3; i++) {
    n.push(part(new THREE.BoxGeometry(0.85, 0.35, 1.8).translate(-0.85 + i * 0.85, 1.07, -0.3), '#6d6a64'));
  }
  for (const x of [-0.9, -0.4]) n.push(part(new THREE.CylinderGeometry(0.12, 0.15, 1.4, 10).translate(x, 1.2, -0.95), '#7a4c3a'));
  n.push(part(new THREE.BoxGeometry(0.9, 0.6, 0.06).translate(0.6, 0.3, 0.61), '#3c4044'));
  return model(n, [roof(0.9, 0.2, 1.85, 0.85, 1.25, -0.3)], parent);
}

/** Oil well: pumpjack beside a storage tank. */
function oilWellModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(1.8, 0.06, 1.8).translate(0, 0.03, 0), '#5d5a52'));
  n.push(part(new THREE.BoxGeometry(0.1, 0.7, 0.1).rotateZ(0.25).translate(-0.15, 0.38, 0), '#3c4044'));
  n.push(part(new THREE.BoxGeometry(0.1, 0.7, 0.1).rotateZ(-0.25).translate(0.15, 0.38, 0), '#3c4044'));
  n.push(part(new THREE.BoxGeometry(1.1, 0.1, 0.1).rotateZ(0.15).translate(0, 0.78, 0), '#c8a36a'));
  n.push(part(new THREE.BoxGeometry(0.2, 0.3, 0.12).translate(-0.58, 0.74, 0), '#3c4044'));
  n.push(part(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 6).translate(-0.6, 0.35, 0), '#2a2b2c'));
  n.push(part(new THREE.CylinderGeometry(0.32, 0.32, 0.6, 14).translate(0.45, 0.3, 0.5), '#b9b4a6'));
  return model(n, [new THREE.CylinderGeometry(0.33, 0.33, 0.08, 14).translate(0.45, 0.6, 0.5)], parent);
}

// ---------------------------------------------------------------- ships

/** Hull with a pointed bow (bow faces -z, like every unit model). */
function hull(len: number, w: number, h: number, color: string, y = 0): THREE.BufferGeometry[] {
  return [
    part(new THREE.BoxGeometry(w, h, len * 0.78).translate(0, y + h / 2, len * 0.11), color),
    part(new THREE.ConeGeometry(w * 0.72, len * 0.3, 4).rotateY(Math.PI / 4).scale(1, 1, 1).rotateX(-Math.PI / 2).scale(1, h / (w * 1.44), 1).translate(0, y + h / 2, -len * 0.42), color),
  ];
}

function sailShip(parent: THREE.Object3D, look: 'transport' | 'galley' | 'wargalley' | 'galleon' | 'frigate') {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const len = look === 'transport' ? 1.5 : look === 'galley' ? 1.8 : look === 'wargalley' ? 2.1 : look === 'galleon' ? 2.2 : 2.4;
  const wid = look === 'transport' ? 0.7 : look.endsWith('galley') ? 0.5 : 0.75;
  n.push(...hull(len, wid, 0.32, '#7a5a3f', -0.12));
  n.push(part(new THREE.BoxGeometry(wid * 0.9, 0.04, len * 0.7).translate(0, 0.21, 0.1), '#a7865f')); // deck
  const masts = look === 'frigate' ? [-0.6, 0.1, 0.75] : look === 'galleon' ? [-0.45, 0.45] : [0];
  for (const z of masts) {
    const h = look === 'transport' || look.endsWith('galley') ? 1.2 : 1.6;
    n.push(part(new THREE.CylinderGeometry(0.03, 0.035, h, 5).translate(0, 0.2 + h / 2, z), DARK_WOOD));
    team.push(new THREE.BoxGeometry(wid * 1.25, h * 0.45, 0.02).translate(0, 0.2 + h * 0.62, z + 0.04));
  }
  if (look.endsWith('galley')) {
    for (let i = 0; i < 6; i++) for (const sd of [-1, 1]) {
      n.push(part(new THREE.BoxGeometry(0.5, 0.02, 0.04).rotateZ(sd * 0.35).translate(sd * (wid / 2 + 0.2), 0.02, -0.55 + i * 0.22), WOOD));
    }
    if (look === 'wargalley') n.push(part(new THREE.ConeGeometry(0.06, 0.35, 6).rotateX(-Math.PI / 2).translate(0, -0.02, -len * 0.62), BRONZE));
  }
  if (look === 'galleon' || look === 'frigate') {
    n.push(part(new THREE.BoxGeometry(wid + 0.02, 0.06, len * 0.6).translate(0, 0.08, 0.1), '#2b2622')); // gun deck stripe
    n.push(part(new THREE.BoxGeometry(wid * 0.9, 0.3, 0.45).translate(0, 0.36, len * 0.36), '#7a5a3f')); // stern castle
  }
  if (look === 'transport') n.push(part(new THREE.BoxGeometry(0.4, 0.2, 0.4).translate(0, 0.32, 0.35), '#9b7a58')); // cargo
  return model(n, team, parent);
}

function steelShip(parent: THREE.Object3D, look: 'ironclad' | 'destroyer' | 'cruiser') {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const len = look === 'ironclad' ? 2.3 : look === 'destroyer' ? 2.6 : 3.0;
  const wid = look === 'ironclad' ? 0.75 : 0.62;
  const hullC = look === 'ironclad' ? '#3a3d40' : '#7d848b';
  n.push(...hull(len, wid, 0.34, hullC, -0.12));
  n.push(part(new THREE.BoxGeometry(wid * 0.92, 0.03, len * 0.7).translate(0, 0.23, 0.1), look === 'ironclad' ? '#4a4d50' : '#8d949b'));
  if (look === 'ironclad') {
    n.push(part(new THREE.CylinderGeometry(0.22, 0.25, 0.22, 10).translate(0, 0.35, -0.3), '#2f3235'));
    n.push(part(new THREE.CylinderGeometry(0.045, 0.045, 0.6, 6).rotateX(Math.PI / 2).translate(0, 0.36, -0.65), '#2a2b2c'));
    n.push(part(new THREE.CylinderGeometry(0.09, 0.1, 0.55, 8).translate(0, 0.5, 0.3), '#2a2b2c'));
  } else {
    n.push(part(new THREE.BoxGeometry(0.4, 0.32, 0.65).translate(0, 0.4, 0.15), '#9aa1a8'));
    n.push(part(new THREE.BoxGeometry(0.3, 0.2, 0.35).translate(0, 0.66, 0.1), '#9aa1a8'));
    n.push(part(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 4).translate(0, 0.95, 0.05), '#4a4d50'));
    n.push(part(new THREE.CylinderGeometry(0.1, 0.12, 0.35, 8).translate(0, 0.45, 0.6), '#5d6369'));
    for (const z of [-0.8, -0.45]) {
      n.push(part(new THREE.BoxGeometry(0.22, 0.12, 0.22).translate(0, 0.31, z), '#6a7177'));
      n.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 6).rotateX(Math.PI / 2).translate(0, 0.33, z - 0.28), '#3c4044'));
    }
    if (look === 'cruiser') for (const x of [-0.18, 0.18]) n.push(part(new THREE.BoxGeometry(0.14, 0.14, 0.45).translate(x, 0.32, 0.95), '#5d6369'));
  }
  team.push(new THREE.BoxGeometry(wid + 0.01, 0.06, 0.35).translate(0, 0.15, len * 0.35));
  return model(n, team, parent);
}

/** Dock: shore building with a pier; the pier side is rotated toward the water per instance. */
/** A small fishing boat: open hull, a stub mast with a sail in team colours, a net boom. */
function fishingBoatModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  n.push(...hull(1.0, 0.4, 0.22, '#7a5a3f', -0.08));
  n.push(part(new THREE.BoxGeometry(0.36, 0.03, 0.6).translate(0, 0.14, 0.05), '#a7865f'));
  n.push(part(new THREE.CylinderGeometry(0.02, 0.025, 0.7, 5).translate(0, 0.49, -0.05), DARK_WOOD));
  team.push(new THREE.BoxGeometry(0.02, 0.32, 0.34).translate(0, 0.58, 0.1));
  n.push(part(new THREE.CylinderGeometry(0.012, 0.012, 0.6, 4).rotateZ(1.0).translate(0.22, 0.38, 0.28), DARK_WOOD)); // net boom
  n.push(part(new THREE.BoxGeometry(0.16, 0.1, 0.16).translate(0.08, 0.2, 0.3), '#c9b48a')); // catch basket
  return model(n, team, parent);
}

/** Offshore oil platform: a deck on four legs, a lattice derrick, a crane and a flare stack. */
function platformModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const STEEL = '#8a8f93', RUST = '#8a5a3c';
  for (const [x, z] of [[-0.65, -0.65], [0.65, -0.65], [0.65, 0.65], [-0.65, 0.65]]) {
    n.push(part(new THREE.CylinderGeometry(0.09, 0.11, 1.1, 8).translate(x, -0.15, z), RUST));
  }
  n.push(part(new THREE.BoxGeometry(1.75, 0.14, 1.75).translate(0, 0.45, 0), STEEL));
  n.push(part(new THREE.BoxGeometry(0.6, 0.35, 0.5).translate(0.45, 0.7, 0.5), '#b9b2a3')); // quarters
  team.push(new THREE.BoxGeometry(0.62, 0.06, 0.52).translate(0.45, 0.9, 0.5));
  // Derrick: four tapering legs and cross braces.
  const H = 1.7, b0 = 0.28, b1 = 0.07;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const g = new THREE.CylinderGeometry(0.02, 0.02, H, 4);
    const lean = Math.atan2(b0 - b1, H);
    g.rotateZ(-sx * lean).rotateX(sz * lean);
    n.push(part(g.translate(sx * (b0 + b1) / 2 - 0.3, 0.52 + H / 2, sz * (b0 + b1) / 2 - 0.3), GUNMETAL));
  }
  for (let k = 1; k < 4; k++) {
    const y = 0.52 + (k * H) / 4, w = b0 - ((b0 - b1) * k) / 4;
    n.push(part(new THREE.BoxGeometry(w * 2, 0.03, w * 2).translate(-0.3, y, -0.3), GUNMETAL));
  }
  n.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.9, 5).rotateZ(0.9).translate(0.5, 0.95, -0.4), '#d9a23b')); // crane jib
  n.push(part(new THREE.CylinderGeometry(0.04, 0.05, 0.8, 6).rotateZ(-0.5).translate(-0.8, 0.85, 0.6), STEEL)); // flare boom
  n.push(part(new THREE.ConeGeometry(0.06, 0.18, 6).translate(-1.0, 1.3, 0.6), '#f0a040'));
  return model(n, team, parent);
}

function dockModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(1.4, 0.7, 1.2).translate(-0.6, 0.35, 0.4), '#8f6c4a'));
  n.push(part(new THREE.BoxGeometry(1.0, 0.08, 3.0).translate(0.7, 0.12, -0.9), '#a7865f')); // pier, reaching toward -z
  for (let i = 0; i < 5; i++) for (const x of [0.25, 1.15]) n.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 5).translate(x, -0.15, 0.4 - i * 0.65), DARK_WOOD));
  n.push(part(new THREE.BoxGeometry(0.08, 1.4, 0.08).translate(-1.1, 0.7, -0.6), WOOD)); // crane
  n.push(part(new THREE.BoxGeometry(0.08, 0.08, 0.9).translate(-1.1, 1.35, -0.95), WOOD));
  return model(n, [roof(1.55, 0.45, 1.35, -0.6, 0.7, 0.4)], parent);
}

// ---------------------------------------------------------------- aircraft

const ALT_PLANE = 4.6;
const ALT_HELI = 2.6;

/** Planes point their nose to -z like every unit. */
function planeModel(parent: THREE.Object3D, look: 'biplane' | 'fighter' | 'jet' | 'bomber' | 'heavy' | 'stealth') {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const body = look === 'stealth' ? '#2f3336' : look === 'jet' ? '#8d949b' : look === 'biplane' ? '#a68a5c' : OLIVE;
  if (look === 'stealth') {
    // Flying wing
    n.push(part(new THREE.ConeGeometry(1.1, 0.9, 3).rotateX(-Math.PI / 2).rotateY(Math.PI).scale(1, 0.12, 1).translate(0, 0, 0.1), body));
    team.push(new THREE.BoxGeometry(0.5, 0.03, 0.1).translate(0, 0.07, 0.3));
    return model(n, team, parent);
  }
  const len = look === 'heavy' ? 1.6 : look === 'bomber' ? 1.3 : look === 'jet' ? 1.1 : 0.85;
  const span = look === 'heavy' ? 2.4 : look === 'bomber' ? 1.9 : look === 'jet' ? 0.9 : 1.1;
  n.push(part(new THREE.CylinderGeometry(0.09 * (len > 1.2 ? 1.5 : 1), 0.06, len, 8).rotateX(Math.PI / 2), body));
  if (look === 'jet') {
    n.push(part(new THREE.ConeGeometry(span / 2, 0.8, 3).rotateX(-Math.PI / 2).rotateY(Math.PI).scale(1, 0.08, 1).translate(0, 0, 0.12), body));
  } else {
    n.push(part(new THREE.BoxGeometry(span, 0.03, 0.22 + (len > 1.2 ? 0.1 : 0)).translate(0, 0, -0.05), body));
    if (look === 'biplane') n.push(part(new THREE.BoxGeometry(span, 0.03, 0.2).translate(0, 0.22, -0.05), body));
  }
  n.push(part(new THREE.BoxGeometry(span * 0.38, 0.03, 0.12).translate(0, 0, len * 0.42), body)); // tailplane
  n.push(part(new THREE.BoxGeometry(0.03, 0.2, 0.14).translate(0, 0.1, len * 0.44), body)); // fin
  if (look === 'bomber' || look === 'heavy') {
    const engines = look === 'heavy' ? [-0.75, -0.38, 0.38, 0.75] : [-0.45, 0.45];
    for (const x of engines) n.push(part(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 6).rotateX(Math.PI / 2).translate(x, -0.03, -0.18), '#3c4044'));
  } else if (look !== 'jet') {
    n.push(part(new THREE.CylinderGeometry(0.18, 0.18, 0.01, 10).rotateX(Math.PI / 2).translate(0, 0, -len / 2 - 0.02), '#2a2b2c')); // prop disc
  }
  team.push(new THREE.BoxGeometry(span * 0.22, 0.035, 0.18).translate(span * 0.34, 0.005, -0.05));
  team.push(new THREE.BoxGeometry(span * 0.22, 0.035, 0.18).translate(-span * 0.34, 0.005, -0.05));
  return model(n, team, parent);
}

function heliModel(parent: THREE.Object3D, look: number) {
  const n: THREE.BufferGeometry[] = [];
  const c = look ? '#4b5240' : OLIVE;
  n.push(part(new THREE.SphereGeometry(0.28, 10, 8).scale(0.8, 0.8, 1.3).translate(0, 0, -0.1), c));
  n.push(part(new THREE.BoxGeometry(0.08, 0.08, 0.9).translate(0, 0.05, 0.55), c));
  n.push(part(new THREE.BoxGeometry(0.03, 0.22, 0.12).translate(0, 0.14, 0.98), c));
  for (const x of [-0.2, 0.2]) n.push(part(new THREE.BoxGeometry(0.03, 0.03, 0.6).translate(x, -0.3, -0.05), '#2a2b2c'));
  // Rotor: two thin crossed blades.
  n.push(part(new THREE.BoxGeometry(1.5, 0.015, 0.06).translate(0, 0.3, 0), '#3c4044'));
  n.push(part(new THREE.BoxGeometry(0.06, 0.015, 1.5).translate(0, 0.3, 0), '#3c4044'));
  if (look) for (const x of [-0.3, 0.3]) n.push(part(new THREE.BoxGeometry(0.08, 0.06, 0.3).translate(x, -0.08, -0.05), '#3c4044'));
  return model(n, [new THREE.BoxGeometry(0.3, 0.12, 0.05).translate(0, 0.02, 0.35)], parent);
}

function flakModel(parent: THREE.Object3D, sam: boolean) {
  const n: THREE.BufferGeometry[] = [];
  if (sam) {
    n.push(part(new THREE.BoxGeometry(0.5, 0.28, 1.1).translate(0, 0.3, 0), OLIVE));
    for (const z of [-0.35, 0.35]) for (const x of [-0.28, 0.28]) n.push(part(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 10).rotateZ(Math.PI / 2).translate(x, 0.13, z), '#202224'));
    n.push(part(new THREE.BoxGeometry(0.42, 0.26, 0.6).rotateX(0.6).translate(0, 0.62, 0.15), '#4b5240'));
  } else {
    n.push(part(new THREE.CylinderGeometry(0.32, 0.36, 0.14, 10).translate(0, 0.07, 0), OLIVE));
    n.push(part(new THREE.BoxGeometry(0.3, 0.2, 0.3).translate(0, 0.24, 0), GUNMETAL));
    for (const x of [-0.07, 0.07]) n.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.8, 6).rotateX(Math.PI / 2 - 0.9).translate(x, 0.55, -0.22), GUNMETAL));
  }
  return model(n, [new THREE.BoxGeometry(0.34, 0.04, 0.2).translate(0, 0.35, 0.3)], parent);
}

/**
 * Fixed air defence on a 2×2 footprint: a sandbagged flak pit (Industrial), a
 * radar-laid gun beside a dish (Modern), or a SAM launcher with its radar
 * (Information).
 */
function airDefenseModel(parent: THREE.Object3D, stage: 0 | 1 | 2) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.CylinderGeometry(0.95, 1.0, 0.08, 16).translate(0, 0.04, 0), stage ? '#8f8d86' : '#a39272'));
  if (stage === 0) {
    // Ring of sandbags round the pit.
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      n.push(part(new THREE.BoxGeometry(0.34, 0.18, 0.2).rotateY(-a).translate(Math.cos(a) * 0.78, 0.17, Math.sin(a) * 0.78), '#b8a57c'));
    }
  } else {
    n.push(part(new THREE.BoxGeometry(1.7, 0.22, 0.12).translate(0, 0.15, 0.85), '#7b7a74'));
    n.push(part(new THREE.BoxGeometry(0.12, 0.22, 1.7).translate(-0.85, 0.15, 0), '#7b7a74'));
  }
  if (stage < 2) {
    // Twin (or quad) flak barrels on a turntable.
    n.push(part(new THREE.CylinderGeometry(0.3, 0.34, 0.14, 12).translate(0.05, 0.15, 0.05), OLIVE));
    n.push(part(new THREE.BoxGeometry(0.34, 0.24, 0.34).translate(0.05, 0.34, 0.05), GUNMETAL));
    const xs = stage ? [-0.12, -0.04, 0.04, 0.12] : [-0.07, 0.07];
    for (const x of xs) n.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.95, 6).rotateX(Math.PI / 2 - 0.9).translate(0.05 + x, 0.68, -0.25), GUNMETAL));
    team.push(new THREE.BoxGeometry(0.36, 0.05, 0.12).translate(0.05, 0.48, 0.22));
  } else {
    // Launcher with four missile tubes, raised.
    n.push(part(new THREE.BoxGeometry(0.5, 0.2, 0.6).translate(0.1, 0.18, 0.15), OLIVE));
    for (const [x, y] of [[-0.12, 0], [0.12, 0], [-0.12, 0.22], [0.12, 0.22]]) {
      n.push(part(new THREE.CylinderGeometry(0.09, 0.09, 0.9, 8).rotateX(Math.PI / 2 - 0.7).translate(0.1 + x, 0.62 + y, 0.0), '#5c6352'));
      n.push(part(new THREE.ConeGeometry(0.08, 0.16, 8).rotateX(-(Math.PI / 2 - 0.7) + Math.PI).translate(0.1 + x, 0.62 + y + 0.37, -0.32), '#e6e1d4'));
    }
    team.push(new THREE.BoxGeometry(0.52, 0.05, 0.3).translate(0.1, 0.3, 0.4));
  }
  if (stage > 0) {
    // Radar: a mast and a tilted dish (Information: a flat panel array).
    n.push(part(new THREE.CylinderGeometry(0.04, 0.05, 0.8, 6).translate(-0.55, 0.45, -0.5), GUNMETAL));
    n.push(stage === 1
      ? part(new THREE.CylinderGeometry(0.28, 0.06, 0.12, 14).rotateX(-1.0).translate(-0.55, 0.9, -0.5), '#d9d6cc')
      : part(new THREE.BoxGeometry(0.55, 0.4, 0.05).rotateX(-0.35).translate(-0.55, 0.95, -0.5), '#d9d6cc'));
  }
  return model(n, team, parent);
}

/** Airbase: runway, hangar (team roof) and a control tower. */
/** Airfield inside its 3×3 footprint: concrete apron with parking marks, a hangar and a control tower. */
function airbaseModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  const t: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.9, 0.04, 2.9).translate(0, 0.02, 0), '#8f8d86')); // apron
  n.push(part(new THREE.BoxGeometry(2.7, 0.045, 0.05).translate(0, 0.025, 0.2), '#b9b5aa')); // taxi line
  for (const x of [-0.8, 0, 0.8]) n.push(part(new THREE.BoxGeometry(0.6, 0.045, 0.04).translate(x, 0.025, 0.75), '#d8d2c2')); // parking bays
  for (const x of [-1.1, -0.5, 0.1, 0.7, 1.3]) n.push(part(new THREE.BoxGeometry(0.04, 0.045, 0.55).translate(x - 0.3, 0.025, 1.02), '#d8d2c2'));
  // Hangar: arched roof over a back wall.
  n.push(part(new THREE.CylinderGeometry(0.62, 0.62, 1.7, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).rotateY(Math.PI / 2).translate(-0.35, 0, -0.75), '#7d848b'));
  n.push(part(new THREE.BoxGeometry(1.7, 0.6, 0.04).translate(-0.35, 0.3, -1.25), '#5d6369'));
  t.push(new THREE.BoxGeometry(1.72, 0.07, 0.2).rotateX(0).translate(-0.35, 0.6, -0.75)); // team roof band
  // Control tower.
  n.push(part(new THREE.BoxGeometry(0.28, 0.85, 0.28).translate(1.05, 0.43, -0.95), '#cfc4ad'));
  n.push(part(new THREE.BoxGeometry(0.44, 0.22, 0.44).translate(1.05, 0.95, -0.95), '#3c4044'));
  t.push(new THREE.BoxGeometry(0.46, 0.04, 0.46).translate(1.05, 1.08, -0.95));
  return model(n, t, parent);
}

// ---------------------------------------------------------------- wonders & silo

const SANDSTONE = '#d8c08a', MARBLE = '#ece3cf', LACQUER = '#9c3a2c', GOLD = '#c8a36a', COPPER = '#6fa89a';

function wonderModel(parent: THREE.Object3D, kind: EntityKind) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  const base = (c: string) => n.push(part(new THREE.BoxGeometry(3.8, 0.15, 3.8).translate(0, 0.075, 0), c));
  switch (kind) {
    case EntityKind.Pyramids:
      base(SANDSTONE);
      n.push(part(new THREE.ConeGeometry(2.3, 2.6, 4).rotateY(Math.PI / 4).translate(-0.3, 1.45, -0.3), SANDSTONE));
      n.push(part(new THREE.ConeGeometry(0.9, 1.0, 4).rotateY(Math.PI / 4).translate(1.25, 0.65, 1.25), '#cdb37c'));
      team.push(new THREE.ConeGeometry(0.28, 0.32, 4).rotateY(Math.PI / 4).translate(-0.3, 2.62, -0.3));
      break;
    case EntityKind.Colossus:
      base('#a7a08e');
      n.push(part(new THREE.CylinderGeometry(0.9, 1.1, 0.9, 8).translate(0, 0.6, 0), '#bdb5a0'));
      n.push(part(new THREE.CylinderGeometry(0.28, 0.35, 1.6, 8).translate(0, 1.85, 0), COPPER)); // body
      for (const x of [-0.15, 0.15]) n.push(part(new THREE.CylinderGeometry(0.1, 0.12, 0.9, 6).translate(x, 1.3, 0), COPPER));
      n.push(part(new THREE.SphereGeometry(0.22, 10, 8).translate(0, 2.85, 0), COPPER));
      n.push(part(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6).rotateZ(-0.3).translate(0.45, 3.1, 0), COPPER)); // raised arm
      team.push(new THREE.ConeGeometry(0.12, 0.3, 8).translate(0.6, 3.7, 0)); // torch flame
      break;
    case EntityKind.GreatLibrary:
      base(MARBLE);
      n.push(part(new THREE.BoxGeometry(3.2, 0.3, 2.6).translate(0, 0.3, 0), MARBLE));
      n.push(part(new THREE.BoxGeometry(2.4, 1.4, 1.8).translate(0, 1.15, -0.2), '#e4d3b2'));
      for (let i = 0; i < 8; i++) n.push(part(new THREE.CylinderGeometry(0.09, 0.1, 1.4, 8).translate(-1.4 + i * 0.4, 1.15, 0.95), MARBLE));
      n.push(part(new THREE.CylinderGeometry(0.7, 0.7, 0.3, 16).translate(0, 2.0, -0.2), MARBLE));
      team.push(new THREE.SphereGeometry(0.7, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 2.15, -0.2));
      break;
    case EntityKind.GreatWall:
      base('#9a917e');
      for (let i = 0; i < 4; i++) n.push(part(new THREE.BoxGeometry(0.9, 0.9, 0.55).translate(-1.4 + i * 0.95, 0.6, 0.6 - i * 0.4), '#b4ab99'));
      for (const [x, z] of [[-1.7, 0.85], [1.75, -0.85]]) {
        n.push(part(new THREE.BoxGeometry(0.75, 1.6, 0.75).translate(x, 0.95, z), '#b4ab99'));
        team.push(roof(0.9, 0.45, 0.9, x, 1.75, z));
      }
      break;
    case EntityKind.ForbiddenCity:
      base('#b4ab99');
      for (let t = 0; t < 3; t++) {
        const w = 3.0 - t * 0.8;
        n.push(part(new THREE.BoxGeometry(w * 0.8, 0.55, w * 0.65).translate(0, 0.42 + t * 0.85, 0), LACQUER));
        team.push(roof(w, 0.35, w * 0.85, 0, 0.7 + t * 0.85, 0));
      }
      n.push(part(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 3.0, 0), GOLD));
      break;
    case EntityKind.RoyalPalace:
      base('#cfc4ad');
      n.push(part(new THREE.BoxGeometry(3.4, 1.1, 1.2).translate(0, 0.7, -0.9), MARBLE));
      for (const x of [-1.4, 1.4]) n.push(part(new THREE.BoxGeometry(0.7, 1.1, 2.4).translate(x, 0.7, 0.3), MARBLE));
      n.push(part(new THREE.BoxGeometry(1.0, 1.5, 1.0).translate(0, 0.9, -0.9), MARBLE));
      team.push(roof(3.5, 0.35, 1.3, 0, 1.25, -0.9));
      team.push(new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.65, -0.9));
      for (let i = 0; i < 5; i++) n.push(part(new THREE.ConeGeometry(0.15, 0.5, 6).translate(-0.8 + i * 0.4, 0.4, 1.3), '#5e7a46')); // garden
      break;
    case EntityKind.LibertyStatue:
      base('#8a8f86');
      n.push(part(new THREE.BoxGeometry(1.4, 1.3, 1.4).translate(0, 0.8, 0), '#b4ab99'));
      n.push(part(new THREE.CylinderGeometry(0.3, 0.45, 1.6, 10).translate(0, 2.25, 0), COPPER));
      n.push(part(new THREE.SphereGeometry(0.2, 10, 8).translate(0, 3.2, 0), COPPER));
      n.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6).translate(0.32, 3.4, 0), COPPER));
      for (let i = 0; i < 7; i++) n.push(part(new THREE.ConeGeometry(0.035, 0.18, 4).rotateZ((i - 3) * 0.35).translate(Math.sin((i - 3) * 0.35) * 0.18, 3.42, 0), COPPER)); // crown
      team.push(new THREE.ConeGeometry(0.11, 0.28, 8).translate(0.32, 3.98, 0));
      break;
    case EntityKind.SpaceProgram:
      base('#5d5a52');
      n.push(part(new THREE.BoxGeometry(0.4, 3.6, 0.4).translate(-0.6, 1.85, 0), '#c9564a')); // gantry
      n.push(part(new THREE.CylinderGeometry(0.3, 0.32, 3.0, 12).translate(0.2, 1.65, 0), '#ece3cf'));
      n.push(part(new THREE.ConeGeometry(0.3, 0.7, 12).translate(0.2, 3.5, 0), '#ece3cf'));
      for (const a of [0, 2.1, 4.2]) n.push(part(new THREE.BoxGeometry(0.06, 0.6, 0.4).rotateY(a).translate(0.2 + Math.sin(a) * 0.3, 0.45, Math.cos(a) * 0.3), '#3c4044'));
      n.push(part(new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-1.0).translate(1.3, 0.6, 1.2), '#cfc4ad')); // dish
      team.push(new THREE.CylinderGeometry(0.31, 0.31, 0.25, 12).translate(0.2, 2.4, 0));
      break;
  }
  return model(n, team, parent);
}

function siloModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.8, 0.12, 2.8).translate(0, 0.06, 0), '#6d6a64'));
  n.push(part(new THREE.CylinderGeometry(0.75, 0.75, 0.2, 16).translate(0.4, 0.15, 0.2), '#3c4044'));
  n.push(part(new THREE.BoxGeometry(0.75, 0.08, 1.5).translate(0.02, 0.26, 0.2), '#c9564a'));
  n.push(part(new THREE.BoxGeometry(0.9, 0.6, 0.7).translate(-0.85, 0.36, -0.85), '#8d949b'));
  for (let i = 0; i < 6; i++) n.push(part(new THREE.BoxGeometry(0.04, 0.5, 0.04).translate(-1.35 + i * 0.54, 0.3, 1.35), '#3c4044'));
  return model(n, [new THREE.BoxGeometry(0.92, 0.06, 0.72).translate(-0.85, 0.69, -0.85)], parent);
}

/** Library: a small colonnaded temple of learning. */
function libraryModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.4, 0.18, 1.8).translate(0, 0.09, 0), '#cfc4ad'));
  n.push(part(new THREE.BoxGeometry(1.7, 0.85, 1.1).translate(0, 0.6, -0.15), '#e4d3b2'));
  for (let i = 0; i < 6; i++) n.push(part(new THREE.CylinderGeometry(0.07, 0.08, 0.85, 8).translate(-1.0 + i * 0.4, 0.6, 0.6), '#efe3c8'));
  n.push(part(new THREE.BoxGeometry(2.3, 0.1, 1.7).translate(0, 1.07, 0), '#cfc4ad'));
  return model(n, [roof(2.3, 0.45, 1.7, 0, 1.12, 0)], parent);
}

/** Market: open stalls under team-colored awnings. */
function marketModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.6, 0.06, 2.6).translate(0, 0.03, 0), '#bfae8c'));
  for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
    for (const [px, pz] of [[-0.3, -0.25], [0.3, -0.25], [-0.3, 0.25], [0.3, 0.25]]) n.push(part(new THREE.BoxGeometry(0.04, 0.55, 0.04).translate(x + px, 0.3, z + pz), WOOD));
    n.push(part(new THREE.BoxGeometry(0.6, 0.2, 0.4).translate(x, 0.2, z), '#9b7a58'));
    n.push(part(new THREE.SphereGeometry(0.07, 6, 4).translate(x - 0.1, 0.35, z), ['#c98b55', '#9cba6a', '#e0b866', '#b4a6d2'][(x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)]));
    team.push(new THREE.BoxGeometry(0.72, 0.04, 0.62).rotateX(0.2).translate(x, 0.6, z));
  }
  return model(n, team, parent);
}

function barracksModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.4, 0.75, 1.2).translate(0, 0.375, -0.45), STONE));
  n.push(part(new THREE.BoxGeometry(0.35, 0.5, 0.06).translate(0, 0.25, 0.16), DARK_WOOD));
  // training yard posts and a weapon rack
  for (const x of [-1.0, -0.3, 0.4, 1.1]) n.push(part(new THREE.CylinderGeometry(0.04, 0.04, 0.35, 5).translate(x, 0.17, 1.15), WOOD));
  n.push(part(new THREE.BoxGeometry(2.1, 0.04, 0.05).translate(0.05, 0.32, 1.15), WOOD));
  n.push(part(new THREE.CylinderGeometry(0.08, 0.1, 0.5, 6).translate(0.9, 0.25, 0.55), '#a88a5e'));
  for (const x of [-0.95, -0.85, -0.75]) n.push(part(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 4).translate(x, 0.4, 0.5), WOOD));
  const team = [roof(2.6, 0.55, 1.4, 0, 0.75, -0.45), new THREE.BoxGeometry(0.32, 0.22, 0.02).translate(0.5, 1.25, 0.25)];
  n.push(part(new THREE.CylinderGeometry(0.015, 0.015, 0.9, 4).translate(0.3, 0.95, 0.25), DARK_WOOD));
  return model(n, team, parent);
}

function stableModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(1.8, 0.7, 1.1).translate(-0.25, 0.35, -0.55), '#8f6c4a'));
  n.push(part(new THREE.BoxGeometry(0.5, 0.45, 0.05).translate(-0.25, 0.23, 0.01), DARK_WOOD));
  // paddock fence
  for (let i = 0; i < 6; i++) n.push(part(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 5).translate(-1.2 + i * 0.5, 0.15, 1.2), WOOD));
  n.push(part(new THREE.BoxGeometry(2.6, 0.04, 0.04).translate(0.05, 0.25, 1.2), WOOD));
  n.push(part(new THREE.BoxGeometry(0.04, 0.04, 1.0).translate(1.25, 0.25, 0.7), WOOD));
  n.push(part(new THREE.CylinderGeometry(0.22, 0.24, 0.3, 8).rotateZ(Math.PI / 2).translate(1.0, 0.24, -0.6), '#d0b36a'));
  return model(n, [roof(2.0, 0.5, 1.3, -0.25, 0.7, -0.55)], parent);
}

function siegeWorksModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-1.1, -0.9], [1.1, -0.9], [-1.1, 0.3], [1.1, 0.3]]) n.push(part(new THREE.BoxGeometry(0.12, 0.9, 0.12).translate(x, 0.45, z), DARK_WOOD));
  n.push(part(new THREE.BoxGeometry(2.4, 0.5, 0.1).translate(0, 0.25, -0.95), STONE));
  // crane
  n.push(part(new THREE.BoxGeometry(0.1, 1.5, 0.1).translate(0.9, 0.75, 0.95), WOOD));
  n.push(part(new THREE.BoxGeometry(0.08, 0.08, 1.0).rotateX(0.35).translate(0.9, 1.4, 0.6), WOOD));
  // logs and a half-built frame
  for (let i = 0; i < 3; i++) n.push(part(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 6).rotateZ(Math.PI / 2).translate(-0.5, 0.08 + (i === 2 ? 0.14 : 0), 0.9 + (i === 2 ? 0.08 : i * 0.16)), '#a07a52'));
  n.push(part(new THREE.BoxGeometry(0.7, 0.08, 0.08).translate(-0.3, 0.3, -0.3), WOOD));
  return model(n, [roof(2.6, 0.4, 1.6, 0, 0.9, -0.3)], parent);
}

export class EntityRenderer {
  readonly group = new THREE.Group();
  readonly ents = new Map<number, RenderEnt>();
  private models: Record<number, InstancedModel>;
  private eraModels: Partial<Record<number, InstancedModel[]>>;
  /** Animated people (baked poses); kinds without a look keep their hand-built model. */
  private chars: CharacterBank;
  /** Each player's current age (drives building architecture). */
  playerAges: number[] = [];
  private rings = new HealthRings(CAP);
  private bigRings: THREE.InstancedMesh;
  private contacts: THREE.InstancedMesh;
  private lastSnapTime = 0;
  private colors = PLAYER_COLORS.map((_, o) => new THREE.Color(colorOf(o).tint));
  private scaffold = new THREE.Color('#9b8f7a');
  selected = new Set<number>();
  /** Local citizens with nothing to do (updated every frame). */
  idleCitizens: RenderEnt[] = [];
  private bars = new HealthLines(CAP);
  private barDt = 0;

  /** Called when an id now belongs to a different entity (so lists of ids can drop it). */
  onReplaced: (id: number) => void = () => {};
  /** Called once for every building that appears (to level the ground). */
  onNewBuilding: (kind: number, fx: number, fy: number) => void = () => {};
  /** The local player; other players' units are hidden outside your vision. */
  localPlayer = 0;

  constructor(private map: MapData, private fog: FogLayer) {
    this.eraModels = eraBuildings(this.group);
    this.chars = new CharacterBank(this.group);
    this.models = {
      [EntityKind.City]: cityModel(this.group),
      [EntityKind.Citizen]: citizenModel(this.group),
      [EntityKind.Scout]: scoutModel(this.group),
      [EntityKind.Farm]: farmModel(this.group),
      [EntityKind.WoodCamp]: woodCampModel(this.group),
      [EntityKind.Mine]: mineModel(this.group),
      [EntityKind.Barracks]: barracksModel(this.group),
      [EntityKind.Stable]: stableModel(this.group),
      [EntityKind.SiegeWorks]: siegeWorksModel(this.group),
      [EntityKind.Spearman]: footSoldier(this.group, 'spear'),
      [EntityKind.Hoplite]: footSoldier(this.group, 'spear', 1),
      [EntityKind.Pikeman]: footSoldier(this.group, 'spear', 2),
      [EntityKind.Halberdier]: footSoldier(this.group, 'spear', 3),
      [EntityKind.Bowman]: footSoldier(this.group, 'bow'),
      [EntityKind.CompositeBowman]: footSoldier(this.group, 'bow', 1),
      [EntityKind.Crossbowman]: footSoldier(this.group, 'bow', 2),
      [EntityKind.Musketeer]: footSoldier(this.group, 'bow', 3),
      [EntityKind.Rider]: riderModel(this.group),
      [EntityKind.Horseman]: riderModel(this.group, 1),
      [EntityKind.Knight]: riderModel(this.group, 2),
      [EntityKind.Cuirassier]: riderModel(this.group, 3),
      [EntityKind.Catapult]: kitOr(this.group, (n, t) => fit(n, t, 'castle-kit/siege-catapult', 0, 0, 0.98, 0, 0.5, Math.PI / 2)
        && !!t.push(new THREE.BoxGeometry(0.45, 0.16, 0.02).translate(0, 0.42, 0.33)), catapultModel),
      [EntityKind.Trebuchet]: kitOr(this.group, (n, t) => fit(n, t, 'castle-kit/siege-trebuchet', 0, 0, 1.02, 0, 0.7, Math.PI / 2)
        && !!t.push(new THREE.BoxGeometry(0.6, 0.16, 0.02).translate(0, 0.3, 0.46)), trebuchetModel),
      [EntityKind.Bombard]: kitOr(this.group, (n, t) => fit(n, t, 'pp/bombard', 0, 0, 0.5, -1, 0.8, Math.PI), bombardModel),
      [EntityKind.Library]: libraryModel(this.group),
      [EntityKind.Fusilier]: modernSoldier(this.group, 'line', 4),
      [EntityKind.Rifleman]: modernSoldier(this.group, 'line', 5),
      [EntityKind.Infantry]: modernSoldier(this.group, 'line', 6),
      [EntityKind.AssaultInfantry]: modernSoldier(this.group, 'line', 7),
      [EntityKind.Grenadier]: modernSoldier(this.group, 'grenadier', 4),
      [EntityKind.MachineGunner]: modernSoldier(this.group, 'mg', 5),
      [EntityKind.AntiTank]: modernSoldier(this.group, 'at', 6),
      [EntityKind.MissileTeam]: modernSoldier(this.group, 'missile', 7),
      [EntityKind.Dragoon]: riderModel(this.group, 3),
      [EntityKind.Cannon]: kitOr(this.group, (n, t) => fit(n, t, 'pirate-kit/cannon-mobile', 0, 0, 0.6, 0, 0.9, 0)
        && !!t.push(new THREE.BoxGeometry(0.3, 0.05, 0.25).translate(0, 0.3, 0.35)), (p) => artilleryModel(p, 3)),
      [EntityKind.FieldGun]: kitOr(this.group, (n, t) => fit(n, t, 'pp/fieldgun', 0, 0, 0.66, -1, 0.98, 0), (p) => artilleryModel(p, 4)),
      [EntityKind.Howitzer]: kitOr(this.group, (n, t) => fit(n, t, 'pp/howitzer', 0, 0, 1.02, -1, 0.6, -Math.PI / 2), (p) => artilleryModel(p, 5)),
      [EntityKind.RocketArtillery]: kitOr(this.group, (n, t) => {
        if (!fit(n, t, 'pp/truck', 0, 0, 0.5, -1, 1.02, -Math.PI / 2)) return false;
        // Rocket rack on the bed, raised toward the front; team-coloured frame.
        for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
          n.push(part(new THREE.CylinderGeometry(0.035, 0.035, 0.62, 6).rotateX(Math.PI / 2 - 0.45).translate(-0.12 + i * 0.08, 0.62 + j * 0.075, 0.28), GUNMETAL));
        }
        t.push(new THREE.BoxGeometry(0.36, 0.04, 0.5).rotateX(-0.45).translate(0, 0.54, 0.3));
        return true;
      }, (p) => artilleryModel(p, 6)),
      [EntityKind.ArmoredCar]: kitOr(this.group, (n, t) => fit(n, t, 'zsky/scoutcar', 0, 0, 0.66, -1, 1.0, Math.PI), (p) => armorModel(p, 0)),
      // Scouts trade their horse for a jeep in the Industrial age (drawn only; see motorScout).
      // Supply wagon: a cart under a team-coloured canvas; from the Industrial age a truck with a covered bed.
      [EntityKind.SupplyWagon]: kitOr(this.group, (n, t) => {
        if (!fit(n, t, 'fantasy-town-kit/cart', 0, 0, 0.62, -1, 0.95, Math.PI / 2)) return false;
        t.push(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 0.42, 0));
        return true;
      }, (p) => artilleryModel(p, 1)),
      [SUPPLY_TRUCK]: kitOr(this.group, (n, t) => {
        // The model is scaled before it is turned: w is its length. About 0.37 wide, 0.42 tall, 1.0 long.
        if (!fit(n, t, 'pp/truck', 0, 0, 1.0, -1, 2.04, -Math.PI / 2)) return false;
        // Team-coloured tarp over the cargo bed (a half cylinder along the truck).
        t.push(new THREE.CylinderGeometry(0.16, 0.16, 0.48, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 0.3, 0.2));
        return true;
      }, (p) => armorModel(p, 0)),
      [MOTOR_SCOUT]: kitOr(this.group, (n, t) => fit(n, t, 'zsky/jeep', 0, 0, 0.55, -1, 0.85, Math.PI), (p) => armorModel(p, 0)),
      [EntityKind.Tank]: kitOr(this.group, (n, t) => fit(n, t, 'q/tanks/tank0', 0, 0, 1.14, -1, 0.75, Math.PI / 2), (p) => armorModel(p, 1)),
      [EntityKind.BattleTank]: kitOr(this.group, (n, t) => fit(n, t, 'q/tanks/tank2', 0, 0, 1.22, -1, 0.8, Math.PI / 2), (p) => armorModel(p, 2)),
      [EntityKind.Factory]: kitOr(this.group, (n, t) => fit(n, t, 'city-kit-industrial/building-a', -0.15, -0.3, 2.5, 1.3, 1.6)
        && fit(n, t, 'city-kit-industrial/chimney-large', 1.0, -0.8, 0.6, 1.9, 0.6)
        && fit(n, t, 'city-kit-industrial/detail-tank', 0.9, 0.85, 0.8, 0.4, 0.5)
        && !!t.push(new THREE.BoxGeometry(2.52, 0.1, 0.02).translate(-0.15, 1.0, 0.51)), factoryModel),
      [EntityKind.OilWell]: oilWellModel(this.group),
      [EntityKind.Dock]: dockModel(this.group),
      [EntityKind.FishingBoat]: fishingBoatModel(this.group),
      [EntityKind.OilPlatform]: platformModel(this.group),
      [EntityKind.Airbase]: airbaseModel(this.group),
      [EntityKind.MissileSilo]: siloModel(this.group),
      [EntityKind.AirDefenseGun]: airDefenseModel(this.group, 0),
      [EntityKind.RadarAirDefense]: airDefenseModel(this.group, 1),
      [EntityKind.SamSite]: airDefenseModel(this.group, 2),
      [EntityKind.Pyramids]: wonderModel(this.group, EntityKind.Pyramids),
      [EntityKind.Colossus]: wonderModel(this.group, EntityKind.Colossus),
      [EntityKind.GreatLibrary]: wonderModel(this.group, EntityKind.GreatLibrary),
      [EntityKind.GreatWall]: wonderModel(this.group, EntityKind.GreatWall),
      [EntityKind.ForbiddenCity]: wonderModel(this.group, EntityKind.ForbiddenCity),
      [EntityKind.RoyalPalace]: wonderModel(this.group, EntityKind.RoyalPalace),
      [EntityKind.LibertyStatue]: wonderModel(this.group, EntityKind.LibertyStatue),
      [EntityKind.SpaceProgram]: wonderModel(this.group, EntityKind.SpaceProgram),
      [EntityKind.Biplane]: kitOr(this.group, (n, t) => fit(n, t, 'pp/biplane', 0, 0, 1.4, -1, 1.4, 0), (p) => planeModel(p, 'biplane')),
      [EntityKind.Fighter]: kitOr(this.group, (n, t) => fit(n, t, 'pp/fighter', 0, 0, 1.5, -1, 1.5, Math.PI), (p) => planeModel(p, 'fighter')),
      [EntityKind.JetFighter]: kitOr(this.group, (n, t) => fit(n, t, 'pp/jet', 0, 0, 1.6, -1, 1.6, Math.PI), (p) => planeModel(p, 'jet')),
      [EntityKind.Bomber]: kitOr(this.group, (n, t) => fit(n, t, 'pp/bomber', 0, 0, 1.9, -1, 1.9, Math.PI), (p) => planeModel(p, 'bomber')),
      [EntityKind.HeavyBomber]: kitOr(this.group, (n, t) => fit(n, t, 'pp/heavybomber', 0, 0, 2.3, -1, 2.3, Math.PI), (p) => planeModel(p, 'heavy')),
      [EntityKind.StealthBomber]: kitOr(this.group, (n, t) => fit(n, t, 'pp/flyingwing', 0, 0, 2.4, -1, 2.4, Math.PI), (p) => planeModel(p, 'stealth')),
      [EntityKind.Gunship]: kitOr(this.group, (n, t) => fit(n, t, 'zsky/helicopter', 0, 0, 1.3, -1, 1.3, Math.PI), (p) => heliModel(p, 0)),
      [EntityKind.AttackHelicopter]: kitOr(this.group, (n, t) => fit(n, t, 'zsky/helicopter', 0, 0, 1.45, -1, 1.45, Math.PI), (p) => heliModel(p, 1)),
      [EntityKind.AAGun]: kitOr(this.group, (n, t) => fit(n, t, 'pp/aagun', 0, 0, 0.8, -1, 0.8, Math.PI), (p) => flakModel(p, false)),
      [EntityKind.MobileSAM]: kitOr(this.group, (n, t) => fit(n, t, 'pp/sam', 0, 0, 0.85, -1, 0.85, Math.PI), (p) => flakModel(p, true)),
      [EntityKind.Transport]: kitOr(this.group, (n, t) => fit(n, t, 'pp/transport', 0, 0, 1.7, -1, 0.8, Math.PI / 2, -0.1), (p) => sailShip(p, 'transport')),
      [EntityKind.Galley]: kitOr(this.group, (n, t) => fit(n, t, 'pp/longship', 0, 0, 0.8, -1, 1.9, Math.PI, -0.12), (p) => sailShip(p, 'galley')),
      [EntityKind.WarGalley]: kitOr(this.group, (n, t) => fit(n, t, 'pp/drakkar', 0, 0, 0.9, -1, 2.0, 0.4, -0.12), (p) => sailShip(p, 'wargalley')),
      [EntityKind.Galleon]: kitOr(this.group, (n, t) => fit(n, t, 'pirate-kit/ship-medium', 0, 0, 0.9, 0, 2.1, Math.PI, -0.2), (p) => sailShip(p, 'galleon')),
      [EntityKind.Frigate]: kitOr(this.group, (n, t) => fit(n, t, 'pirate-kit/ship-large', 0, 0, 0.85, 0, 2.2, Math.PI, -0.2), (p) => sailShip(p, 'frigate')),
      [EntityKind.Ironclad]: steelShip(this.group, 'ironclad'),
      [EntityKind.Destroyer]: kitOr(this.group, (n, t) => fit(n, t, 'pp/destroyer', 0, 0, 2.3, -1, 0.7, Math.PI / 2, -0.15), (p) => steelShip(p, 'destroyer')),
      [EntityKind.Cruiser]: kitOr(this.group, (n, t) => fit(n, t, 'pp/cruiser', 0, 0, 0.85, -1, 2.45, 0, -0.15), (p) => steelShip(p, 'cruiser')),
      [EntityKind.Market]: marketModel(this.group),
    };
    // Soft contact at feet and foundations, even when the sun is behind them.
    const disk = new THREE.CircleGeometry(0.5, 12).rotateX(-Math.PI / 2);
    const tint = new Float32Array(disk.attributes.position.count * 4);
    tint[3] = 0.52; // Fade from the centre vertex to a transparent rim.
    disk.setAttribute('color', new THREE.BufferAttribute(tint, 4));
    this.contacts = new THREE.InstancedMesh(disk, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false,
    }), CAP);
    this.contacts.frustumCulled = false;
    this.group.add(this.contacts);
    // Health bars: camera-facing quads, shown for damaged or selected entities.
    this.group.add(this.bars.mesh);
    // Selected units: the ground ring is their health (see HealthRings).
    this.group.add(this.rings.mesh);
    // Building ring: band is ~0.1 tile after scaling by 8.5.
    this.bigRings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.4, 0.412, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: FX.select, transparent: true, opacity: 0.95, depthWrite: false }),
      64,
    );
    this.bigRings.frustumCulled = false;
    this.bigRings.renderOrder = 2;
    this.group.add(this.bigRings);
  }

  private dockFacings = new Map<number, number>();
  /** Turn a dock so its pier points at the most water around it. */
  private dockFacing(e: RenderEnt): number {
    let a = this.dockFacings.get(e.id);
    if (a !== undefined) return a;
    const S = this.map.size;
    const water = (x: number, z: number) => {
      const tx = Math.floor(x), tz = Math.floor(z);
      if (tx < 0 || tz < 0 || tx >= S || tz >= S) return 0;
      const t = this.map.terrain[tz * S + tx];
      return t === 0 || t === 1 ? 1 : 0;
    };
    // Model pier points to -z (heading 0 = facing +z in atan2 terms → rotate by angle).
    const dirs: [number, number, number][] = [[0, -1, 0], [1, 0, -Math.PI / 2], [0, 1, Math.PI], [-1, 0, Math.PI / 2]];
    let best = 0, bw = -1;
    for (const [dx, dz, ang] of dirs) {
      let wv = 0;
      for (let k = 2; k <= 4; k++) for (let s2 = -1; s2 <= 1; s2++) wv += water(e.rx + dx * k + dz * s2, e.rz + dz * k + dx * s2);
      if (wv > bw) { bw = wv; best = ang; }
    }
    a = best;
    this.dockFacings.set(e.id, a);
    return a;
  }

  /** Idle citizens (for the HUD's idle button). No badge is drawn: working citizens animate, idle ones stand still. */
  private updateIdle(_now: number) {
    this.idleCitizens = [];
    for (const e of this.ents.values()) {
      if (e.owner !== this.localPlayer || e.kind !== EntityKind.Citizen) continue;
      const still = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) < 1e-3;
      if (e.task !== 0 || !still) continue;
      this.idleCitizens.push(e);
    }
  }

  /**
   * Buildings: a framed line while damaged or selected. Units: a slim line over
   * selected units (with their ground ring) and over ones just hit, fading out
   * a few seconds after the last hit.
   */
  private updateBars(camera: THREE.Camera, now: number) {
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const q = camera.quaternion;
    const dt = this.barDt;
    for (const e of this.ents.values()) {
      if (!e.seen) continue;
      const def = ENTITY_DEFS[e.kind];
      const frac = Math.max(0, Math.min(1, e.hp / (e.maxHp || def.hp)));
      const selected = this.selected.has(e.id);
      let alpha = 1;
      if (def.building) {
        if (frac >= 1 && !selected) { this.bars.full(e.id); continue; }
        if (e.build < 1000 && !selected) continue;
      } else {
        // Selected units show the line all the time, on top of their ground ring.
        if (!selected) {
          if (frac >= 1) { this.bars.full(e.id); continue; }
          const since = now - (e.hitAt ?? -1e9);
          if (since > 5000) { this.bars.track(e.id, frac, dt); continue; }
          alpha = since < 4000 ? 1 : 1 - (since - 4000) / 1000;
        }
      }
      const w = def.building ? Math.min(3.2, def.footprint * 0.8) : def.naval ? 0.95 : 0.62;
      const h = def.building ? 0.13 : 0.055;
      const above = def.building ? 1.6 + def.footprint * 0.25 : def.armor === 'cavalry' || def.armor === 'siege' ? 1.7 : def.armor === 'armor' ? 1.35 : 1.15;
      const y = def.air && e.airY !== undefined ? e.airY + 0.6 : (def.naval ? WATER_Y + 0.4 : sampleHeight(this.map, e.rx, e.rz)) + above;
      p.set(def.air && e.airX !== undefined ? e.airX : e.rx, y, def.air && e.airZ !== undefined ? e.airZ : e.rz);
      m.compose(p, q, one);
      const ticks = def.building ? Math.min(12, Math.floor(def.hp / 500)) : 0;
      const style = def.building ? (e.owner === this.localPlayer ? 1 : 2) : 0;
      this.bars.push(e.id, m, w, h, style, frac, ticks, alpha, this.colors[e.owner] ?? this.colors[0], dt);
    }
    this.bars.end((id) => this.ents.has(id));
  }

  applySnapshot(buf: Int32Array, count: number, now: number) {
    const seen = new Set<number>();
    for (let n = 0; n < count; n++) {
      const o = n * SNAP_STRIDE;
      const id = buf[o];
      const x = buf[o + 3] / FP;
      const z = buf[o + 4] / FP;
      seen.add(id);
      let e = this.ents.get(id);
      // The simulation reuses the ids of the dead: a new generation under a known id is a new
      // entity (say a soldier where a razed market stood). Without this the old model would follow
      // the new unit around, or a new soldier would inherit the dead one's place and selection.
      if (e && e.gen !== buf[o + 11]) { this.ents.delete(id); this.selected.delete(id); this.onReplaced(id); e = undefined; }
      // Same entity, new kind: a unit upgraded in place.
      else if (e && e.kind !== buf[o + 1]) e.kind = buf[o + 1];
      if (!e) {
        if (ENTITY_DEFS[buf[o + 1]]?.building) this.onNewBuilding(buf[o + 1], buf[o + 3], buf[o + 4]);
        e = {
          id, kind: buf[o + 1], owner: buf[o + 2], hp: buf[o + 5], px: x, pz: z, x, z, rx: x, rz: z, heading: 0, seen: false,
          build: 0, task: 0, working: false, attacking: false, landed: false, aux: 0, fx: 0, fy: 0, maxHp: buf[o + 9], assim: 0, gen: buf[o + 11],
        };
        this.ents.set(id, e);
      } else {
        e.px = e.rx; e.pz = e.rz;
        e.x = x; e.z = z;
        if (buf[o + 5] < e.hp) e.hitAt = now;
        e.hp = buf[o + 5];
        e.owner = buf[o + 2];
        // Models face -z: heading turns -z toward the direction of travel.
        if (Math.abs(x - e.px) + Math.abs(z - e.pz) > 1e-3) e.heading = Math.atan2(-(x - e.px), -(z - e.pz));
      }
      e.fx = buf[o + 3];
      e.fy = buf[o + 4];
      e.build = buf[o + 6];
      e.task = buf[o + 7] & 3;
      e.working = (buf[o + 7] & 4) !== 0;
      e.attacking = (buf[o + 7] & 8) !== 0;
      e.landed = (buf[o + 7] & 16) !== 0;
      e.aux = buf[o + 8];
      e.maxHp = buf[o + 9] || ENTITY_DEFS[e.kind].hp;
      e.assim = buf[o + 10];
    }
    for (const id of this.ents.keys()) if (!seen.has(id)) { this.ents.delete(id); this.selected.delete(id); }
    this.lastSnapTime = now;
  }

  /** Would a hull centred here touch land? */
  private hullOnLand(x: number, z: number, heading: number, radius: number): boolean {
    const fx = -Math.sin(heading), fz = -Math.cos(heading), sx = -fz, sz = fx;
    const half = radius * 1.35, beam = radius * 0.5;
    for (const [a, b] of [[0, 0], [half, 0], [-half, 0], [0, beam], [0, -beam]]) {
      if (sampleHeight(this.map, x + fx * a + sx * b, z + fz * a + sz * b) > WATER_Y - 0.08) return true;
    }
    return false;
  }

  /** Shift a ship's drawn position (e.rx/e.rz) until its whole hull is over water. */
  private keepOffShore(e: RenderEnt, radius: number) {
    const fx = -Math.sin(e.heading), fz = -Math.cos(e.heading); // forward
    const sx = -fz, sz = fx; // starboard
    const half = radius * 1.35, beam = radius * 0.5;
    const probes: [number, number][] = [[0, 0], [half, 0], [-half, 0], [half * 0.5, 0], [-half * 0.5, 0], [0, beam], [0, -beam],
      [half * 0.6, beam], [half * 0.6, -beam], [-half * 0.6, beam], [-half * 0.6, -beam], [half * 0.9, beam * 0.5], [half * 0.9, -beam * 0.5]];
    // Anything not clearly under water counts as shore (beaches sit right at the waterline).
    const land = (x: number, z: number) => sampleHeight(this.map, x, z) > WATER_Y - 0.08;
    for (let it = 0; it < 30; it++) {
      let px = 0, pz = 0, hits = 0;
      for (const [a, b] of probes) {
        const x = e.rx + fx * a + sx * b, z = e.rz + fz * a + sz * b;
        if (land(x, z)) { px -= fx * a + sx * b || fx * 0.01; pz -= fz * a + sz * b; hits++; }
      }
      if (!hits) return;
      if (Math.hypot(px, pz) < 1e-6) {
        // Only the centre touches: head for the nearest deeper water.
        let best = -1, bh = Infinity;
        for (let k = 0; k < 8; k++) {
          const h = sampleHeight(this.map, e.rx + Math.cos(k * Math.PI / 4), e.rz + Math.sin(k * Math.PI / 4));
          if (h < bh) { bh = h; best = k; }
        }
        px = Math.cos(best * Math.PI / 4); pz = Math.sin(best * Math.PI / 4);
      }
      const l = Math.hypot(px, pz) || 1;
      e.rx += (px / l) * 0.08;
      e.rz += (pz / l) * 0.08;
    }
  }

  private shipOffsets = new Map<number, [number, number]>();

  /**
   * Ships are long and the sim treats them as circles on water tiles, so their drawn hulls
   * can reach the shore or each other. Ease every drawn hull off land and away from
   * neighbours (a few relaxation passes); the sim positions are untouched.
   */
  private placeShips(a: number) {
    this.shipOffsets.clear();
    const ships: { e: RenderEnt; r: number; x: number; z: number; x0: number; z0: number }[] = [];
    for (const e of this.ents.values()) {
      const def = ENTITY_DEFS[e.kind];
      if (!def.naval) continue;
      const x = e.px + (e.x - e.px) * a, z = e.pz + (e.z - e.pz) * a;
      ships.push({ e, r: def.radius, x, z, x0: x, z0: z });
    }
    if (!ships.length) return;
    for (let pass = 0; pass < 6; pass++) {
      for (const s of ships) { s.e.rx = s.x; s.e.rz = s.z; this.keepOffShore(s.e, s.r); s.x = s.e.rx; s.z = s.e.rz; }
      for (let i = 0; i < ships.length; i++) for (let j = i + 1; j < ships.length; j++) {
        const A = ships[i], B = ships[j];
        const dx = B.x - A.x, dz = B.z - A.z, d = Math.hypot(dx, dz) || 0.001;
        const min = (A.r + B.r) * 1.4; // about a hull length: no overlap whatever the headings
        if (d >= min) continue;
        const push = (min - d) / 2;
        const ax = A.x - (dx / d) * push, az = A.z - (dz / d) * push;
        const bx = B.x + (dx / d) * push, bz = B.z + (dz / d) * push;
        const aLand = this.hullOnLand(ax, az, A.e.heading, A.r), bLand = this.hullOnLand(bx, bz, B.e.heading, B.r);
        if (aLand && !bLand) { B.x += (dx / d) * push * 2; B.z += (dz / d) * push * 2; }
        else if (bLand && !aLand) { A.x -= (dx / d) * push * 2; A.z -= (dz / d) * push * 2; }
        else { A.x = ax; A.z = az; B.x = bx; B.z = bz; }
      }
    }
    // The shore wins over spacing. (keepOffShore works on e.rx/e.rz: put them back afterwards.)
    for (const s of ships) {
      s.e.rx = s.x; s.e.rz = s.z;
      this.keepOffShore(s.e, s.r);
      this.shipOffsets.set(s.e.id, [s.e.rx - s.x0, s.e.rz - s.z0]);
      s.e.rx = s.x0; s.e.rz = s.z0;
    }
  }

  update(now: number, tickMs: number, camera: THREE.Camera) {
    const a = Math.min(1, (now - this.lastSnapTime) / tickMs);
    this.placeShips(a);
    for (const m of Object.values(this.models)) m.begin();
    for (const set of Object.values(this.eraModels)) for (const m of set!) m.begin();
    this.chars.begin();
    const mat = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const scl = new THREE.Vector3();
    // Land units are drawn a size up for readability, as in RoN.
    const unitScale = new THREE.Vector3(1.25, 1.25, 1.25);
    const tilt = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    let r = 0;
    let br = 0;
    this.barDt = this.bars.begin(now);
    this.rings.begin(now);
    this.contacts.count = 0;
    for (const e of this.ents.values()) {
      e.rx = e.px + (e.x - e.px) * a;
      e.rz = e.pz + (e.z - e.pz) * a;
      e.seen = e.owner === this.localPlayer || (e.kind === EntityKind.City ? this.fog.exploredAt(e.rx, e.rz) : this.fog.visibleAt(e.rx, e.rz));
      if (!e.seen) { this.selected.delete(e.id); continue; }
      const def = ENTITY_DEFS[e.kind];
      let y: number;
      if (def.building) {
        // The ground under every building is levelled (see flattenUnder), so the center is the floor.
        y = sampleHeight(this.map, e.rx, e.rz);
        // Shore buildings (docks) stand on their land side, never below the waterline.
        if (y < WATER_Y + 0.1) y = Math.max(WATER_Y + 0.1, sampleHeight(this.map, e.rx, e.rz));
        if (e.kind === EntityKind.Dock) q.setFromAxisAngle(up, this.dockFacing(e));
        else q.identity();
        const k = e.build >= 1000 ? 1 : 0.12 + 0.88 * (e.build / 1000);
        mat.compose(v.set(e.rx, y, e.rz), q, scl.set(1, k, 1));
        const variants = this.eraModels[e.kind];
        const mdl = variants ? variants[eraOf(this.playerAges[e.owner] ?? 0)] : this.models[e.kind];
        mdl?.push(mat, e.build >= 1000 ? (this.colors[e.owner] ?? this.colors[0]) : this.scaffold);
      } else if (def.air) {
        const ground = sampleHeight(this.map, e.rx, e.rz);
        let ax = e.rx, az = e.rz, heading = e.heading, bank = 0;
        let alt = def.heli ? ALT_HELI : ALT_PLANE;
        const still = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) < 1e-3;
        if (e.landed) {
          alt = 0.25;
        } else if (still && !def.heli) {
          // Planes cannot hover: circle over their spot.
          const r = 1.4, w = (def.speed / r) * 0.5;
          const t = now / 1000 * w + e.id;
          ax += Math.cos(t) * r;
          az += Math.sin(t) * r;
          heading = Math.atan2(-Math.sin(t), Math.cos(t)) + Math.PI;
          bank = 0.35;
        } else if (def.heli) {
          alt += Math.sin(now / 500 + e.id) * 0.08;
        }
        y = Math.max(ground, WATER_Y) + alt;
        q.setFromAxisAngle(up, heading);
        if (bank) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), bank));
        // Parked planes are drawn smaller so a full airfield fits on its apron without overlaps.
        const k = e.landed ? 0.5 : 1;
        mat.compose(v.set(ax, y, az), q, scl.set(k, k, k));
        this.models[e.kind]?.push(mat, this.colors[e.owner] ?? this.colors[0]);
        e.airX = ax; e.airY = y; e.airZ = az;
      } else if (def.naval) {
        y = WATER_Y + Math.sin(now / 700 + e.id * 1.7) * 0.04;
        // Drawn ship position, resolved for the whole fleet before this loop (see placeShips).
        // Only the drawing moves: e.rx/e.rz stay the interpolated sim position, otherwise the
        // offset leaks into the next snapshot's motion and heading and the ship shakes.
        const off = this.shipOffsets.get(e.id);
        const dx = off ? off[0] : 0, dz = off ? off[1] : 0;
        q.setFromAxisAngle(up, e.heading);
        const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.sin(now / 900 + e.id) * 0.04);
        q.multiply(roll);
        mat.compose(v.set(e.rx + dx, y, e.rz + dz), q, one);
        this.models[e.kind]?.push(mat, this.colors[e.owner] ?? this.colors[0]);
      } else if (e.kind === EntityKind.Scout && (this.playerAges[e.owner] ?? 0) >= 5) {
        y = sampleHeight(this.map, e.rx, e.rz);
        q.setFromAxisAngle(up, e.heading);
        mat.compose(v.set(e.rx, y, e.rz), q, unitScale);
        this.models[MOTOR_SCOUT]?.push(mat, this.colors[e.owner] ?? this.colors[0]);
      } else if (this.chars.has(e.kind)) {
        y = sampleHeight(this.map, e.rx, e.rz);
        if (e.attacking) {
          const t = this.ents.get(e.aux);
          if (t) e.heading = Math.atan2(-(t.rx - e.rx), -(t.rz - e.rz));
        }
        const moving = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > 1e-3;
        const pose = e.attacking ? Pose.Attack : moving ? Pose.Walk : e.working ? Pose.Work : Pose.Idle;
        q.setFromAxisAngle(up, e.heading);
        mat.compose(v.set(e.rx, y, e.rz), q, unitScale);
        this.chars.push(e.kind, e.id, pose, now, mat, this.colors[e.owner] ?? this.colors[0]);
      } else {
        y = sampleHeight(this.map, e.rx, e.rz);
        // Working citizens bob gently so the economy looks alive.
        const bob = e.working ? Math.abs(Math.sin(now / 180 + e.id)) * 0.06 : 0;
        let lx = 0, lz = 0;
        if (e.attacking) {
          const t = this.ents.get(e.aux);
          if (t) e.heading = Math.atan2(-(t.rx - e.rx), -(t.rz - e.rz));
          // Melee units lunge; ranged and siege recoil slightly.
          const melee = (def.attack?.range ?? 0) < 1;
          const k = Math.max(0, Math.sin(now / (melee ? 90 : 160) + e.id)) * (melee ? 0.16 : 0.05);
          lx = -Math.sin(e.heading) * k * (melee ? 1 : -1);
          lz = -Math.cos(e.heading) * k * (melee ? 1 : -1);
        }
        q.setFromAxisAngle(up, e.heading);
        // Walking gait: a quick bounce and a slight sway while moving.
        const moving = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > 1e-3;
        let walk = 0;
        if (moving) {
          const ph = now / (def.armor === 'cavalry' ? 110 : 140) + e.id;
          walk = Math.abs(Math.sin(ph)) * (def.armor === 'cavalry' ? 0.08 : 0.06);
          q.multiply(tilt.setFromAxisAngle(zAxis, Math.sin(ph) * 0.06));
        }
        mat.compose(v.set(e.rx + lx, y + bob + walk, e.rz + lz), q, unitScale);
        const drawn = e.kind === EntityKind.SupplyWagon && (this.playerAges[e.owner] ?? 0) >= 5 ? SUPPLY_TRUCK : e.kind;
        this.models[drawn]?.push(mat, this.colors[e.owner] ?? this.colors[0]);
      }
      if (!def.air && !def.naval && y > WATER_Y && this.contacts.count < CAP) {
        const width = def.building ? def.footprint * 1.65 : Math.max(0.88, def.radius * 3.1);
        mat.makeScale(width, 1, width).setPosition(e.rx, y + 0.036, e.rz);
        this.contacts.setMatrixAt(this.contacts.count++, mat);
      }
      if (this.selected.has(e.id)) {
        // Rings keep a thin, constant stroke: scale the radius, not the band.
        const s = def.building ? (def.footprint * 0.62 + 0.5) / 0.4 : 1;
        // Aircraft get their ring on the ground beneath them.
        const rx = def.air && e.airX !== undefined ? e.airX : e.rx, rz = def.air && e.airZ !== undefined ? e.airZ : e.rz;
        const ry = def.air ? Math.max(sampleHeight(this.map, rx, rz), WATER_Y) : y;
        mat.compose(v.set(rx, ry + 0.05, rz), q.identity(), new THREE.Vector3(s, 1, s));
        if (s > 1) { this.bigRings.setMatrixAt(br++, mat); continue; }
        // Units: the ring is the health ring, sized to the body.
        const k = def.radius > 0.45 ? def.radius / 0.4 : 1;
        mat.compose(v.set(rx, ry + 0.05, rz), q.identity(), new THREE.Vector3(k, 1, k));
        const frac = Math.max(0, Math.min(1, e.hp / (e.maxHp || def.hp)));
        this.rings.push(mat, frac, this.bars.peek(e.id, frac), this.colors[e.owner] ?? this.colors[0]);
        r++;
      }
    }
    for (const m of Object.values(this.models)) m.end();
    for (const set of Object.values(this.eraModels)) for (const m of set!) m.end();
    this.chars.end();
    this.updateBars(camera, now);
    this.updateIdle(now);
    this.rings.end();
    this.contacts.instanceMatrix.needsUpdate = true;
    void r;
    this.bigRings.count = br;
    this.bigRings.instanceMatrix.needsUpdate = true;
  }
}
