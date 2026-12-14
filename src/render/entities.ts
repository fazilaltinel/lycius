import * as THREE from 'three';
import { FX } from '../data/palette';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BRONZE, CAP, DARK_WOOD, GUNMETAL, instanceUpdates, InstancedModel, IRON, KHAKI, model, OLIVE, part, SKIN, STONE, WOOD } from './kit';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { PLAYER_COLORS, colorOf } from '../data/players';
import { MapData } from '../sim/mapgen';
import { FP } from '../sim/fixed';
import { Task } from '../sim/world';
import { forestHeading } from './woodland';
import { Activity, jobTool } from './activity';
import type { Street } from './roads';
import { SNAP_STRIDE } from '../protocol';
import { sampleHeight, WATER_Y } from './terrain';
import { FogLayer } from './fog';
import { Architecture } from './architecture';
import { fit } from './assets';
import { CharacterBank, LOOKS } from './characters';
import { gait, MotionState, Pose } from './gait';
import { CraftBank } from './craft';
import { aircraftGeometry, arrangeAprons } from './aircraft';
import { shipGeometry } from './ships';
import { APRON_RISE, FlightState, spaceFlights, updateFlight } from './flight';
import { TravelTrails } from './trails';
import { tracked, transport } from './vehicles';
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
export interface RenderEnt extends MotionState, FlightState {
  id: number;
  kind: number;
  owner: number;
  hp: number;
  px: number; pz: number; // previous snapshot
  x: number; z: number;   // current snapshot
  rx: number; rz: number; // rendered (interpolated)
  heading: number;
  /** Visual steering and wheel travel never feed back into the snapshots. */
  facing?: number;
  travel?: number;
  trail?: number;
  collapse?: number;
  plot?: number;
  /** Renderer-only parking assignments are refreshed from each snapshot. */
  apron?: RenderEnt;
  bays?: Set<number>; parkCount?: number; bay?: number;
  parkX?: number; parkZ?: number; parkScale?: number;
  /** Visible to the local player this frame. */
  seen: boolean;
  /** Construction progress ‰ (1000 = finished). */
  build: number;
  task: number;
  working: boolean;
  /** Local training queue progress. A rally point alone is not production. */
  production?: number;
  /** Visual step onto the first crop row, clear of the barn and mill. */
  furrow?: number;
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

// ---------------------------------------------------------------- aircraft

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

function siloModel(parent: THREE.Object3D) {
  const n: THREE.BufferGeometry[] = [];
  n.push(part(new THREE.BoxGeometry(2.8, 0.12, 2.8).translate(0, 0.06, 0), '#6d6a64'));
  n.push(part(new THREE.CylinderGeometry(0.75, 0.75, 0.2, 16).translate(0.4, 0.15, 0.2), '#3c4044'));
  n.push(part(new THREE.BoxGeometry(0.75, 0.08, 1.5).translate(0.02, 0.26, 0.2), '#c9564a'));
  n.push(part(new THREE.BoxGeometry(0.9, 0.6, 0.7).translate(-0.85, 0.36, -0.85), '#8d949b'));
  for (let i = 0; i < 6; i++) n.push(part(new THREE.BoxGeometry(0.04, 0.5, 0.04).translate(-1.35 + i * 0.54, 0.3, 1.35), '#3c4044'));
  return model(n, [new THREE.BoxGeometry(0.92, 0.06, 0.72).translate(-0.85, 0.69, -0.85)], parent);
}

export class EntityRenderer {
  readonly group = new THREE.Group();
  readonly ents = new Map<number, RenderEnt>();
  private models: Record<number, InstancedModel>;
  private batches: InstancedModel[];
  private lastDraw = 0;
  private road: Record<number, ReturnType<typeof transport>>;
  /** Capitals use the same city name list as the HUD. */
  readonly capitals = new Set<number>();
  private architecture: Architecture;
  private trails: TravelTrails;
  private craft: CraftBank;
  // Retain the last rendered pose only until this snapshot's death events arrive.
  private removed = new Map<number, RenderEnt>();
  private wrecks: RenderEnt[] = [];
  private airfields: RenderEnt[] = [];
  private parked: RenderEnt[] = [];
  private airborne: RenderEnt[] = [];
  /** Current camera frustum, shared with wildlife after the entity update. */
  readonly view = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private bounds = new THREE.Sphere();
  /** Animated people (baked poses); kinds without a look keep their hand-built model. */
  private chars: CharacterBank;
  private activity?: Activity;
  /** Roads only need to consider the building list when a new snapshot arrives. */
  readonly buildings: RenderEnt[] = [];
  revision = 0;
  /** Each player's current age (drives building architecture). */
  playerAges: number[] = [];
  playerRegions: number[] = [];
  private rings = new HealthRings(CAP);
  private bigRings: THREE.InstancedMesh;
  private contacts: THREE.InstancedMesh;
  private uploadContacts: (count: number) => void;
  private uploadBuildingRings: (count: number) => void;
  private lastSnapTime = 0;
  private colors = PLAYER_COLORS.map((_, o) => new THREE.Color(colorOf(o).tint));
  private scaffold = new THREE.Color('#9b8f7a');
  selected = new Set<number>();
  /** Local citizens with nothing to do (updated every frame). */
  idleCitizens: RenderEnt[] = [];
  private bars = new HealthLines(CAP);
  private barDt = 0;

  /** The scene supplies pooled smoke and terrain impacts for visible aircraft. */
  onAirSmoke?: (x: number, y: number, z: number) => void;
  onAirImpact?: (x: number, z: number) => void;
  /** Called when an id now belongs to a different entity (so lists of ids can drop it). */
  onReplaced: (id: number) => void = () => {};
  /** Called once for every building that appears (to level the ground). */
  onNewBuilding: (kind: number, fx: number, fy: number) => void = () => {};
  /** The local player; other players' units are hidden outside your vision. */
  localPlayer = 0;

  constructor(private map: MapData, private fog: FogLayer, private streets?: Street[]) {
    if (streets) this.activity = new Activity(this.group, map, fog);
    this.architecture = new Architecture(this.group, fog, map.climate === 'snow');
    this.craft = new CraftBank(this.group, fog, kind => ENTITY_DEFS[kind].air ? aircraftGeometry(kind) : shipGeometry(kind));
    this.trails = new TravelTrails(this.group, map.climate);
    this.chars = new CharacterBank(this.group, fog);
    this.road = {
      [EntityKind.SupplyWagon]: transport(this.group, 'wagon'),
      [SUPPLY_TRUCK]: transport(this.group, 'truck'),
      [MOTOR_SCOUT]: transport(this.group, 'scout'),
      [EntityKind.ArmoredCar]: transport(this.group, 'car'),
    };
    this.models = {
      ...this.road,
      [EntityKind.Catapult]: kitOr(this.group, (n, t) => fit(n, t, 'castle-kit/siege-catapult', 0, 0, 0.98, 0, 0.5, Math.PI / 2)
        && !!t.push(new THREE.BoxGeometry(0.45, 0.16, 0.02).translate(0, 0.42, 0.33)), catapultModel),
      [EntityKind.Trebuchet]: kitOr(this.group, (n, t) => fit(n, t, 'castle-kit/siege-trebuchet', 0, 0, 1.02, 0, 0.7, Math.PI / 2)
        && !!t.push(new THREE.BoxGeometry(0.6, 0.16, 0.02).translate(0, 0.3, 0.46)), trebuchetModel),
      [EntityKind.Bombard]: kitOr(this.group, (n, t) => fit(n, t, 'pp/bombard', 0, 0, 0.5, -1, 0.8, Math.PI), bombardModel),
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
      [EntityKind.Tank]: kitOr(this.group, (n, t) => tracked(n, t, false), (p) => armorModel(p, 1)),
      [EntityKind.BattleTank]: kitOr(this.group, (n, t) => tracked(n, t, true), (p) => armorModel(p, 2)),
      [EntityKind.OilWell]: oilWellModel(this.group),
      [EntityKind.OilPlatform]: platformModel(this.group),
      [EntityKind.MissileSilo]: siloModel(this.group),
      [EntityKind.AirDefenseGun]: airDefenseModel(this.group, 0),
      [EntityKind.RadarAirDefense]: airDefenseModel(this.group, 1),
      [EntityKind.SamSite]: airDefenseModel(this.group, 2),
      [EntityKind.AAGun]: kitOr(this.group, (n, t) => fit(n, t, 'pp/aagun', 0, 0, 0.8, -1, 0.8, Math.PI), (p) => flakModel(p, false)),
      [EntityKind.MobileSAM]: kitOr(this.group, (n, t) => fit(n, t, 'pp/sam', 0, 0, 0.85, -1, 0.85, Math.PI), (p) => flakModel(p, true)),
    };
    // A loaded animated rig replaces the static fallback entirely.
    const fallbacks: Record<number, () => InstancedModel> = {
      [EntityKind.Citizen]: () => citizenModel(this.group),
      [EntityKind.Scout]: () => scoutModel(this.group),
      [EntityKind.Spearman]: () => footSoldier(this.group, 'spear'),
      [EntityKind.Hoplite]: () => footSoldier(this.group, 'spear', 1),
      [EntityKind.Pikeman]: () => footSoldier(this.group, 'spear', 2),
      [EntityKind.Halberdier]: () => footSoldier(this.group, 'spear', 3),
      [EntityKind.Bowman]: () => footSoldier(this.group, 'bow'),
      [EntityKind.CompositeBowman]: () => footSoldier(this.group, 'bow', 1),
      [EntityKind.Crossbowman]: () => footSoldier(this.group, 'bow', 2),
      [EntityKind.Musketeer]: () => footSoldier(this.group, 'bow', 3),
      [EntityKind.Rider]: () => riderModel(this.group),
      [EntityKind.Horseman]: () => riderModel(this.group, 1),
      [EntityKind.Knight]: () => riderModel(this.group, 2),
      [EntityKind.Cuirassier]: () => riderModel(this.group, 3),
      [EntityKind.Fusilier]: () => modernSoldier(this.group, 'line', 4),
      [EntityKind.Rifleman]: () => modernSoldier(this.group, 'line', 5),
      [EntityKind.Infantry]: () => modernSoldier(this.group, 'line', 6),
      [EntityKind.AssaultInfantry]: () => modernSoldier(this.group, 'line', 7),
      [EntityKind.Grenadier]: () => modernSoldier(this.group, 'grenadier', 4),
      [EntityKind.MachineGunner]: () => modernSoldier(this.group, 'mg', 5),
      [EntityKind.AntiTank]: () => modernSoldier(this.group, 'at', 6),
      [EntityKind.MissileTeam]: () => modernSoldier(this.group, 'missile', 7),
      [EntityKind.Dragoon]: () => riderModel(this.group, 3),
    };
    for (const [kind, make] of Object.entries(fallbacks)) {
      if (!this.chars.available(+kind)) this.models[+kind] = make();
    }
    this.batches = Object.values(this.models);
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
    this.uploadContacts = instanceUpdates(this.contacts);
    this.uploadBuildingRings = instanceUpdates(this.bigRings);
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
  private updateIdle() {
    this.idleCitizens.length = 0;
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

  private removeModel(id: number) {
    const e = this.ents.get(id)!;
    const def = ENTITY_DEFS[e.kind];
    if (e.seen && (def.air || def.naval || def.building)) this.removed.set(id, e);
    this.ents.delete(id);
    this.selected.delete(id);
  }

  /** Keep a destroyed model in its original draw batch without selection or a map presence. */
  destroyed(id: number, kind: number) {
    const e = this.removed.get(id);
    if (!e || e.kind !== kind) return;
    this.removed.delete(id);
    const def = ENTITY_DEFS[kind];
    if (def.air) {
      if (e.landed || e.airY === undefined) return e;
      e.rx = e.airX!; e.rz = e.airZ!;
    } else if (def.naval && !def.building) {
      const offset = this.shipOffsets.get(id);
      e.rx += offset?.[0] ?? 0;
      e.rz += offset?.[1] ?? 0;
    } else {
      e.facing = kind === EntityKind.Dock ? this.dockFacing(e) : 0;
      e.plot = this.plot(e);
    }
    e.collapse = 0;
    if (this.wrecks.length < 48) this.wrecks.push(e);
    return e;
  }

  private plot(e: RenderEnt) {
    return this.capitals.has(e.id) ? 2 : ((e.fx >> 8) * 31 + (e.fy >> 8) * 17 + e.id) & 1;
  }

  applySnapshot(buf: Int32Array, count: number, now: number) {
    const seen = new Set<number>();
    this.revision++;
    this.buildings.length = 0;
    this.removed.clear();
    this.airfields.length = this.parked.length = this.airborne.length = 0;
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
      if (e && e.gen !== buf[o + 11]) { this.removeModel(id); this.onReplaced(id); e = undefined; }
      if (!e || e.kind !== buf[o + 1]) {
        this.chars.prepare(buf[o + 1]);
        if (e) e.kind = buf[o + 1]; // Upgraded in place.
      }
      if (!e) {
        if (ENTITY_DEFS[buf[o + 1]]?.building) this.onNewBuilding(buf[o + 1], buf[o + 3], buf[o + 4]);
        e = {
          id, kind: buf[o + 1], owner: buf[o + 2], hp: buf[o + 5], px: x, pz: z, x, z, rx: x, rz: z, heading: 0, seen: false,
          build: 0, task: 0, working: false, attacking: false, landed: false, aux: 0, fx: 0, fy: 0, maxHp: buf[o + 9], assim: 0, gen: buf[o + 11],
        };
        this.ents.set(id, e);
      } else {
        e.px = e.rx; e.pz = e.rz - (e.furrow ?? 0);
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
      if (ENTITY_DEFS[e.kind].building) {
        this.buildings.push(e);
        e.production = undefined;
      }
      e.task = buf[o + 7] & 3;
      e.working = (buf[o + 7] & 4) !== 0;
      e.attacking = (buf[o + 7] & 8) !== 0;
      e.landed = (buf[o + 7] & 16) !== 0;
      if (e.kind === EntityKind.Airbase) this.airfields.push(e);
      else if (e.landed && ENTITY_DEFS[e.kind].air) this.parked.push(e);
      else if (ENTITY_DEFS[e.kind].air) {
        e.bay = undefined;
        if (e.owner === this.localPlayer || this.fog.visibleAt(e.x,e.z)) this.airborne.push(e);
      }
      e.aux = buf[o + 8];
      e.maxHp = buf[o + 9] || ENTITY_DEFS[e.kind].hp;
      e.assim = buf[o + 10];
    }
    for (const id of this.ents.keys()) if (!seen.has(id)) this.removeModel(id);
    arrangeAprons(this.airfields, this.parked);
    spaceFlights(this.airborne);
    this.updateIdle();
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
    const fx = -Math.sin(e.facing ?? e.heading), fz = -Math.cos(e.facing ?? e.heading); // forward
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
        const aLand = this.hullOnLand(ax, az, A.e.facing ?? A.e.heading, A.r), bLand = this.hullOnLand(bx, bz, B.e.facing ?? B.e.heading, B.r);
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

  private readonly transforms = {
    mat: new THREE.Matrix4(),
    q: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
    v: new THREE.Vector3(),
    one: new THREE.Vector3(1, 1, 1),
    scl: new THREE.Vector3(),
    // Land units are drawn a size up for readability, as in RoN.
    unitScale: new THREE.Vector3(1.25, 1.25, 1.25),
    tilt: new THREE.Quaternion(),
    zAxis: new THREE.Vector3(0, 0, 1),
    xAxis: new THREE.Vector3(1, 0, 0),
  };

  update(now: number, tickMs: number, camera: THREE.Camera, cinematic = false) {
    const dt = Math.max(0, Math.min(100, now - this.lastDraw));
    const helm = 1 - Math.exp(-dt * 0.009);
    const steering = 1 - Math.exp(-dt * 0.012), turning = 1 - Math.exp(-dt * 0.024);
    this.lastDraw = now;
    const a = Math.min(1, (now - this.lastSnapTime) / tickMs);
    this.placeShips(a);
    camera.updateMatrixWorld();
    this.view.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const m of this.batches) m.begin();
    this.architecture.begin(now);
    this.activity?.begin(now);
    this.trails.begin(now);
    this.craft.begin();
    this.chars.begin();
    const { mat, q, up, v, one, scl, unitScale, tilt, zAxis, xAxis } = this.transforms;
    let br = 0;
    this.barDt = this.bars.begin(now);
    this.rings.begin(now);
    this.contacts.count = 0;
    for (const e of this.ents.values()) {
      const oldX = e.rx, oldZ = e.rz;
      e.rx = e.px + (e.x - e.px) * a;
      e.rz = e.pz + (e.z - e.pz) * a;
      e.seen = e.owner === this.localPlayer || (e.kind === EntityKind.City ? this.fog.exploredAt(e.rx, e.rz) : this.fog.visibleAt(e.rx, e.rz));
      if (!e.seen) {
        // Do not replay a hidden takeoff or landing when the aircraft comes back into view.
        if (e.flight !== undefined) {
          e.flight = e.orbit = e.throttle = e.facing = e.bank = undefined;
          e.airX = e.airY = e.airZ = undefined;
        }
        e.furrow = 0; e.trail = 0;
        this.selected.delete(e.id);
        continue;
      }
      const job = e.kind === EntityKind.Citizen && e.working && !e.attacking &&
        (e.task === Task.Build || e.task === Task.Gather) ? this.ents.get(e.aux) : undefined;
      const farming = job?.kind === EntityKind.Farm && e.task === Task.Gather;
      if (farming || e.furrow) {
        const row = farming ? THREE.MathUtils.clamp(job.z - e.z - .03, 0, .84) : 0;
        const offset = THREE.MathUtils.lerp(e.furrow ?? row, row, turning);
        e.furrow = offset < .001 ? 0 : offset;
        e.rz += e.furrow;
      }
      const def = ENTITY_DEFS[e.kind];
      let y = def.naval && !def.building ? WATER_Y : sampleHeight(this.map, e.rx, e.rz);
      // Cull before filling the instance buffers, after interpolation and visibility for the minimap.
      // Allow for shadows, tall spires and selection rings. Ships and planes have separate visual offsets.
      if (!def.air && !def.naval) {
        this.bounds.center.set(e.rx, y + 1, e.rz);
        this.bounds.radius = def.building ? 9 : 5;
        if (!this.view.intersectsSphere(this.bounds)) continue;
      }
      if (def.building) {
        // The ground under every building is levelled (see flattenUnder), so the center is the floor.
        // Shore buildings (docks) stand on their land side, never below the waterline.
        y = Math.max(WATER_Y + 0.1, y);
        if (e.kind === EntityKind.Dock) q.setFromAxisAngle(up, this.dockFacing(e));
        else q.identity();
        mat.compose(v.set(e.rx, y, e.rz), q, one);
        const distant = !cinematic && camera.position.distanceToSquared(v) > 65 * 65;
        const tint = e.build >= 1000 ? (this.colors[e.owner] ?? this.colors[0]) : this.scaffold;
        const variant = this.plot(e);
        const damage = e.maxHp > 0 && e.hp < e.maxHp * 0.43;
        if (this.activity && e.build >= 1000 && !damage && camera.position.distanceToSquared(v) < 48 * 48 &&
            this.fog.visibleAt(e.rx, e.rz) && (e.aux > 0 || e.production !== undefined)) {
          this.activity.production(e.kind, e.rx, y, e.rz, variant, e.aux, e.production ?? -1);
        }
        if (!this.architecture.push(e.kind, this.playerAges[e.owner] ?? 0, mat, tint, variant, distant, e.build, damage, this.playerRegions[e.owner])) {
          this.models[e.kind]?.push(mat, tint);
        }
      } else if (def.air) {
        const floor = e.apron ? sampleHeight(this.map, e.apron.x, e.apron.z) : y;
        updateFlight(e, now, dt, Math.max(y, WATER_Y), Math.max(floor, WATER_Y + .1));
        y = e.airY!;
        this.bounds.center.set(e.airX!, y, e.airZ!);
        this.bounds.radius = 6;
        if (!this.view.intersectsSphere(this.bounds)) continue;
        q.setFromAxisAngle(up, e.facing!);
        q.multiply(tilt.setFromAxisAngle(zAxis, e.bank!));
        q.multiply(tilt.setFromAxisAngle(xAxis, e.pitch!));
        mat.compose(v.set(e.airX!, y, e.airZ!), q, scl.setScalar(e.airScale!));
        this.craft.push(e.kind, mat, this.colors[e.owner] ?? this.colors[0], now * .001, e.rotor!, e.gear);
        if (this.fog.visibleAt(e.airX!, e.airZ!)) {
          const surface = sampleHeight(this.map, e.airX!, e.airZ!);
          const distance = camera.position.distanceToSquared(v);
          const below = e.apron && e.flight! < .52 ? floor + APRON_RISE : Math.max(surface, WATER_Y);
          this.trails.aircraft(e, below, surface < WATER_Y, distance);
          if (!e.landed && distance < 65*65 && e.hp < e.maxHp * .45 && now >= (e.emissionAt ?? 0)) {
            this.onAirSmoke?.(e.airX!,y+.18,e.airZ!);
            e.emissionAt = now + (e.hp < e.maxHp * .23 ? 48 : 104);
          }
        }
      } else if (def.naval) {
        const time = now * 0.001 + e.id * 1.79;
        const underway = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > 0.001;
        const previous = e.facing ?? e.heading;
        const delta = e.heading - previous;
        e.facing = previous + Math.atan2(Math.sin(delta), Math.cos(delta)) * helm;
        y = WATER_Y + Math.sin(time * 1.47) * 0.024;
        // Use the corrected hull position without feeding the visual offset into the next snapshot.
        const off = this.shipOffsets.get(e.id);
        q.setFromAxisAngle(up, e.facing);
        q.multiply(tilt.setFromAxisAngle(zAxis, Math.sin(time * 1.28) * 0.039));
        q.multiply(tilt.setFromAxisAngle(xAxis, Math.sin(time * 1.54) * 0.025));
        mat.compose(v.set(e.rx + (off?.[0] ?? 0), y, e.rz + (off?.[1] ?? 0)), q, one);
        this.craft.push(e.kind, mat, this.colors[e.owner] ?? this.colors[0], time, underway ? 1 : 0);
      } else {
        if (job && ENTITY_DEFS[job.kind].building) {
          e.heading = Math.atan2(e.rx - job.x, e.rz - job.z);
          if (e.task === Task.Gather && job.kind === EntityKind.WoodCamp) {
            e.heading = forestHeading(this.map, e.rx, e.rz, e.heading);
          } else if (e.furrow) e.heading = Math.PI;
        } else if (e.attacking) {
          const target = this.ents.get(e.aux);
          if (target) e.heading = Math.atan2(e.rx - target.rx, e.rz - target.rz);
        }
        const motorized = (this.playerAges[e.owner] ?? 0) >= 5;
        const drawn = motorized && e.kind === EntityKind.Scout ? MOTOR_SCOUT :
          motorized && e.kind === EntityKind.SupplyWagon ? SUPPLY_TRUCK : e.kind;
        const road = this.road[drawn];
        const vehicle = !!road || def.armor === 'armor' || def.armor === 'siege';
        const previous = e.facing ?? e.heading;
        const delta = e.heading - previous;
        const turn = Math.abs(delta) > Math.PI ? Math.atan2(Math.sin(delta), Math.cos(delta)) : delta;
        e.facing = previous + turn * (vehicle ? steering : turning);
        q.setFromAxisAngle(up, e.facing);
        const moving = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > 1e-3;
        const color = this.colors[e.owner] ?? this.colors[0];
        if (vehicle) {
          const distance = Math.hypot(e.rx - oldX, e.rz - oldZ);
          e.travel = (e.travel ?? 0) + distance;
          if (road && road.count < CAP) {
            road.angle.setX(road.count, e.travel / (road.radius * unitScale.x));
            if (!road.count) road.angle.needsUpdate = true;
          }
          const pitch = moving ? 0.016 * Math.sin(e.travel * 10 + e.id) : 0;
          const bank = moving ? THREE.MathUtils.clamp(turn * 0.048, -0.047, 0.047) : 0;
          q.multiply(tilt.setFromAxisAngle(zAxis, bank));
          q.multiply(tilt.setFromAxisAngle(xAxis, pitch));
          mat.compose(v.set(e.rx, y, e.rz), q, unitScale);
          this.models[drawn]?.push(mat, color);
        } else if (this.chars.has(e.kind)) {
          const mounted = !!LOOKS[def.kind]?.mount;
          const distance = moving ? Math.hypot(e.rx - oldX, e.rz - oldZ) : 0;
          const speed = moving ? Math.hypot(e.x - e.px, e.z - e.pz) * 1000 / tickMs : 0;
          const pose = gait(e, mounted, moving, distance, speed, dt, e.attacking, e.working);
          if (moving) {
            const bank = THREE.MathUtils.clamp(turn * (mounted ? .126 : .06), -.115, .115);
            q.multiply(tilt.setFromAxisAngle(zAxis, bank));
          }
          mat.compose(v.set(e.rx, y, e.rz), q, unitScale);
          const far = camera.position.distanceToSquared(v) > 31 * 31;
          const tool = this.activity && job && pose === Pose.Work && !far && this.fog.visibleAt(job.x, job.z)
            ? jobTool(job.kind, e.task === Task.Build) : undefined;
          const phase = this.chars.push(e.kind, e.id, e, pose, now, mat, color, far, tool ? this.activity?.hand : undefined, this.playerRegions[e.owner]);
          if (tool) this.activity?.work(tool, e.facing, phase, e.id);
        } else {
          // Fallback for a missing character asset.
          const phase = now / 140 + e.id;
          const bounce = moving || e.working ? Math.abs(Math.sin(phase)) * 0.06 : 0;
          if (moving) q.multiply(tilt.setFromAxisAngle(zAxis, Math.sin(phase) * 0.06));
          mat.compose(v.set(e.rx, y + bounce, e.rz), q, unitScale);
          this.models[drawn]?.push(mat, color);
        }
      }
      // Sample visibility before adding effects. Use the corrected hull position for the wake.
      if (!def.building && (def.naval || def.armor === 'armor' || def.armor === 'cavalry' || def.armor === 'siege')) {
        const moving = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > 0.001;
        const strength = e.trail ?? 0;
        e.trail = Math.max(0, Math.min(1, strength + dt * (moving ? 0.005 : -0.0025)));
        if (e.trail && (def.naval || y > WATER_Y) && this.fog.visibleAt(e.rx, e.rz)) {
          const off = def.naval ? this.shipOffsets.get(e.id) : undefined;
          const x = e.rx + (off?.[0] ?? 0), z = e.rz + (off?.[1] ?? 0);
          const fade = Math.min(1, (64 - camera.position.distanceTo(v.set(x, y, z))) / 20);
          if (fade > 0) this.trails.push(x, def.naval ? WATER_Y : y, z, e.facing ?? e.heading,
            def.radius, !!def.naval, e.trail * fade, e.id);
        }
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
        const pad = e.apron && e.flight! < .52 ? APRON_RISE : 0;
        const ry = def.air ? Math.max(sampleHeight(this.map, rx, rz), WATER_Y) + pad : y;
        mat.compose(v.set(rx, ry + 0.05, rz), q.identity(), scl.set(s, 1, s));
        if (s > 1) {
          if (br < this.bigRings.instanceMatrix.count) this.bigRings.setMatrixAt(br++, mat);
          continue;
        }
        // Units: the ring is the health ring, sized to the body.
        const k = def.radius > 0.45 ? def.radius / 0.4 : 1;
        mat.compose(v.set(rx, ry + 0.05, rz), q.identity(), scl.set(k, 1, k));
        const frac = Math.max(0, Math.min(1, e.hp / (e.maxHp || def.hp)));
        this.rings.push(mat, frac, this.bars.peek(e.id, frac), this.colors[e.owner] ?? this.colors[0]);
      }
    }
    // Buildings buckle into their foundations. Hulls list and slip below the waves.
    let remaining = 0;
    for (const e of this.wrecks) {
      const def = ENTITY_DEFS[e.kind];
      if (def.air) {
        // Retain only the visible wreck, never a selectable entity or a reused simulation id.
        const k = e.collapse = Math.min(1, e.collapse! + dt / (def.heli ? 780 : 1010));
        const heading = e.facing ?? e.heading;
        const drift = (def.heli ? .69 : 2.56) * k * (1.4 - .4*k);
        const x = e.rx - Math.sin(heading)*drift, z = e.rz - Math.cos(heading)*drift;
        if (!this.fog.visibleAt(x,z)) continue;
        if (k === 1) { this.onAirImpact?.(x,z); continue; }
        this.wrecks[remaining++] = e;
        const ground = Math.max(sampleHeight(this.map,x,z), WATER_Y);
        const y = THREE.MathUtils.lerp(e.airY!, ground, k*k);
        if (now >= (e.emissionAt ?? 0)) {
          this.onAirSmoke?.(x,y+.15,z);
          e.emissionAt = now + 44;
        }
        q.setFromAxisAngle(up, heading + (def.heli ? k * 5 : 0));
        q.multiply(tilt.setFromAxisAngle(xAxis, -k * 1.14));
        q.multiply(tilt.setFromAxisAngle(zAxis, (e.bank ?? 0) + k * (e.id % 2 ? 2.8 : -2.8)));
        mat.compose(v.set(x,y,z), q, scl.setScalar(e.airScale ?? 1));
        this.craft.push(e.kind, mat, this.colors[e.owner] ?? this.colors[0], now*.001, (e.rotor ?? 0) + k*7, e.gear);
        continue;
      }
      const building = def.building;
      const k = e.collapse = e.collapse! + dt / (building ? 840 : 1720);
      if (k >= 1 || !this.fog.visibleAt(e.rx, e.rz)) continue;
      this.wrecks[remaining++] = e;
      const y = building ? Math.max(WATER_Y + .1, sampleHeight(this.map, e.rx, e.rz)) : WATER_Y;
      this.bounds.center.set(e.rx, y, e.rz);
      this.bounds.radius = building ? 9 : 4;
      if (!this.view.intersectsSphere(this.bounds)) continue;
      const tint = this.colors[e.owner] ?? this.colors[0];
      const dir = e.id % 2 ? -1 : 1;
      q.setFromAxisAngle(up, e.facing ?? e.heading);
      q.multiply(tilt.setFromAxisAngle(zAxis, dir * k * (building ? .2 : .96)));
      if (building) {
        mat.compose(v.set(e.rx, y - k * k * .88, e.rz), q, scl.set(1, 1 - k * k, 1));
        const distant = camera.position.distanceToSquared(v) > 65 * 65;
        if (!this.architecture.push(e.kind, this.playerAges[e.owner] ?? 0, mat, tint, e.plot, distant, e.build, e.hp < e.maxHp * .43, this.playerRegions[e.owner])) {
          this.models[e.kind]?.push(mat, tint);
        }
      } else {
        q.multiply(tilt.setFromAxisAngle(xAxis, -.45 * k));
        mat.compose(v.set(e.rx, y - k * k * 2.25, e.rz), q, one);
        this.craft.push(e.kind, mat, tint, now * .001 + e.id * 1.79, 0);
      }
    }
    this.wrecks.length = remaining;
    for (const m of this.batches) m.end();
    this.architecture.end();
    this.trails.end();
    this.craft.end();
    if (this.streets) this.activity?.end(camera, this.view, this.streets);
    this.chars.end();
    this.updateBars(camera, now);
    this.rings.end();
    this.uploadContacts(this.contacts.count);
    this.uploadBuildingRings(br);
  }
}
