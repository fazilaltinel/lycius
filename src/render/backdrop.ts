import * as THREE from 'three';
import { hash2 } from '../sim/rng';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { setOwnerColors } from '../data/players';
import { Terrain } from '../data/terrain';
import { SNAP_STRIDE } from '../protocol';
import { FP } from '../sim/fixed';
import { generateMap, MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { GameScene } from './scene';
import { sampleHeight } from './terrain';
import { weaponOf } from './weapons';

// The film runs even before the browser unlocks sound. Each shot is two
// bars of the theme, so starting the music never needs to jump the camera.
// Open on the winter battle, then reveal the city behind it. Keep each
// pair together so the second camera move reuses an already loaded map.
const SHOTS = [3, 2, 0, 1, 4, 5, 6, 7];
const AGE_SECONDS = 8 * 60 / 85;
const FADE = .28;
const TICK_MS = 100;

/** What marches, sails and flies in each age. */
const ARMY: EntityKind[][] = [
  [EntityKind.Spearman, EntityKind.Bowman, EntityKind.Rider],
  [EntityKind.Hoplite, EntityKind.CompositeBowman, EntityKind.Horseman, EntityKind.Catapult],
  [EntityKind.Pikeman, EntityKind.Crossbowman, EntityKind.Knight, EntityKind.Trebuchet],
  [EntityKind.Halberdier, EntityKind.Musketeer, EntityKind.Cuirassier, EntityKind.Bombard],
  [EntityKind.Fusilier, EntityKind.Grenadier, EntityKind.Dragoon, EntityKind.Cannon],
  [EntityKind.Rifleman, EntityKind.MachineGunner, EntityKind.ArmoredCar, EntityKind.FieldGun],
  [EntityKind.Infantry, EntityKind.AntiTank, EntityKind.Tank, EntityKind.Howitzer],
  [EntityKind.AssaultInfantry, EntityKind.MissileTeam, EntityKind.BattleTank, EntityKind.RocketArtillery],
];
const FLEET: EntityKind[][] = [
  [EntityKind.Galley], [EntityKind.Galley, EntityKind.WarGalley], [EntityKind.WarGalley, EntityKind.Transport],
  [EntityKind.Galleon, EntityKind.WarGalley], [EntityKind.Frigate, EntityKind.Galleon], [EntityKind.Ironclad, EntityKind.Frigate],
  [EntityKind.Destroyer, EntityKind.Ironclad], [EntityKind.Cruiser, EntityKind.Destroyer],
];
const AIR: EntityKind[][] = [[], [], [], [], [], [EntityKind.Biplane, EntityKind.Biplane],
  [EntityKind.Bomber, EntityKind.Fighter, EntityKind.Fighter, EntityKind.Bomber, EntityKind.Bomber],
  [EntityKind.JetFighter, EntityKind.JetFighter, EntityKind.StealthBomber]];

/** Ages whose shot is a battle (the Gunpowder age in the snow, the Modern age air raid). */
const BATTLE = [3, 6];

/** The four places, two ages each: map style, seed and painted sky (zenith, horizon). */
const PLACES: { type: string; seed: number; sky: [string, string]; haze: [number, number] }[] = [
  { type: 'lycian-coast', seed: 12, sky: ['#7fa3cc', '#f4dcb4'], haze: [95, 200] },
  { type: 'taurus-range', seed: 4, sky: ['#7d9cc4', '#e4e9ee'], haze: [80, 190] },
  { type: 'syrian-desert', seed: 2, sky: ['#86a7c9', '#f3d3a0'], haze: [85, 190] },
  { type: 'aegean-shores', seed: 4, sky: ['#6d8dbd', '#f6c896'], haze: [95, 210] },
];

/** Light per age: sun direction (from the focus), colour and strength, sky and ground light. */
const LIGHT: [number, number, number, string, number, string, string, number][] = [
  [-50, 40, 34, '#fff0d2', 3.4, '#d6e6ff', '#9a8664', 1.55], // coast: morning
  [-48, 34, 40, '#ffe4b4', 3.5, '#dce6ff', '#988260', 1.5],
  [-40, 44, 30, '#fff6ea', 3.2, '#d8e6ff', '#9aa0a8', 1.6], // snow: clear winter day
  [-46, 36, 36, '#ffeedc', 3.2, '#dce6f8', '#9a9ca2', 1.55],
  [-56, 32, 30, '#ffd9a0', 3.6, '#f0e0c8', '#a08060', 1.45], // desert: hot gold
  [-58, 26, 26, '#ffca88', 3.6, '#f2dcc0', '#987656', 1.4],
  [-56, 28, 34, '#ffc890', 3.5, '#f0d8c0', '#907058', 1.4], // islands: late afternoon
  [-62, 20, 20, '#ffb070', 3.6, '#f4d2b4', '#94735a', 1.45], // sunset
];

interface Placed { kind: EntityKind; x: number; z: number; minAge: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

/** One filmed place: its map and scene, the town laid out on it, and its life. */
interface Place {
  map: MapData;
  scene: GameScene;
  centre: THREE.Vector3;
  /** Unit vector from the town toward the middle of the map (the camera looks this way). */
  fwd: THREE.Vector2;
  buildings: Placed[];
  farms: Placed[];
  march: [number, number, number, number] | null;
  sea: [number, number, number, number][];
  clouds: THREE.Mesh;
  birds: THREE.InstancedMesh;
  dust: THREE.Points;
}

/** Menu film directed with scripted snapshots, independent of the simulation. */
export class Backdrop {
  private canvas: HTMLCanvasElement;
  private grade: HTMLElement;
  private tilt: HTMLElement;
  private fade: HTMLElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private places: (Place | null)[] = PLACES.map(() => null);
  private P!: Place;
  private cam = new THREE.PerspectiveCamera(30, 1, 0.5, 600);
  private raf = 0;
  private t0 = performance.now();
  private lastTick = 0;
  private lastFrame = performance.now();
  private age = -1;
  private disposed = false;
  private nextPlume = 0;
  private nextShot = 0;
  // Two companies, their supporting cast and the town fit in 192 slots.
  private readonly actors = new Int32Array(192 * SNAP_STRIDE);
  private battleIds = { ours: [] as number[], theirs: [] as number[] };
  private light = {
    sun: new THREE.Vector3(), sunColor: new THREE.Color(), sunIntensity: 2.8,
    sky: new THREE.Color(), ground: new THREE.Color(), ambient: 1.2,
  };

  constructor(assetsReady: Promise<unknown>) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'backdrop';
    document.body.prepend(this.canvas);
    // A warm grade and vignette, a tilt-shift blur at top and bottom, and a fade for the cuts.
    this.grade = document.createElement('div');
    this.grade.id = 'intro-grade';
    this.tilt = document.createElement('div');
    this.tilt.id = 'intro-tilt';
    this.fade = document.createElement('div');
    this.fade.id = 'intro-fade';
    this.canvas.after(this.tilt, this.grade, this.fade);
    void assetsReady.then(() => {
      if (this.disposed) return;
      setOwnerColors([0, 1]);
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
      this.P = this.place(SHOTS[0] >> 1);
      // Start the film from its first shot (the still shown while loading), then fade it in.
      this.t0 = this.lastFrame = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (this.disposed) return;
        this.canvas.classList.add('live');
        setTimeout(() => document.getElementById('intro-poster')?.remove(), 1200);
      }));
      this.resize();
      window.addEventListener('resize', this.resize);
      this.raf = requestAnimationFrame(this.loop);
    });
  }

  // ------------------------------------------------------------ places

  /** The place for slot i, built on first use. */
  private place(i: number): Place {
    const have = this.places[i];
    if (have) return have;
    const def = PLACES[i];
    const map = generateMap({ seed: def.seed, size: 'small', type: def.type, players: 2 });
    const lay = layout(map);
    const scene = new GameScene(this.canvas, map, this.renderer!);
    scene.fog.enabled = false;
    scene.entities.capitals.add(1000);
    scene.setCinematicSky(def.sky[0], def.sky[1], def.haze[0], def.haze[1]);
    const p: Place = { map, scene, ...lay, ...addLife(scene.scene, map, lay.centre) };
    this.places[i] = p;
    return p;
  }

  // ------------------------------------------------------------ the film

  /** Camera position and look target for shot `age`, at progress u (0–1). */
  private shot(age: number, u: number, t: number, g: number): [THREE.Vector3, THREE.Vector3] {
    const P = this.P;
    const C = new THREE.Vector3(P.centre.x, g, P.centre.z);
    const fx = P.fwd.x, fz = P.fwd.y;           // toward the map's middle
    const k = .64 * u + .36 * ease(u);
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const [ax, az, bx, bz] = P.march ?? [C.x + fx * 12, C.z + fz * 12, C.x + fx * 12 - fz * 14, C.z + fz * 12 + fx * 14];
    const len = Math.hypot(bx - ax, bz - az);
    const lx = (bx - ax) / len, lz = (bz - az) / len;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    switch (age) {
      case 0: { // The coast opens out beyond the harvest as we arc over the valley.
        const a = lerp(.86, .22, k), r = lerp(26, 22, k);
        return [V(C.x + Math.sin(a) * r, g + lerp(14, 17, k), C.z + Math.cos(a) * r),
          V(C.x - 1, g + .75, C.z - 1)];
      }
      case 1: { // Keep both the fleet and the growing city in view.
        const ship = P.sea.length ? this.shipPoint(t, 0) : C;
        return [V(ship.x - 16, g + lerp(15, 11, k), ship.z + lerp(12, 6, k)),
          V(ship.x + 5, g + .45, ship.z - 1)];
      }
      case 2: { // Return from the battlefield to the winter capital.
        const a = lerp(-.9, -.17, k), r = lerp(26, 21, k);
        return [V(C.x + Math.sin(a) * r, g + lerp(18, 13, k), C.z + Math.cos(a) * r),
          V(lerp(C.x, mx, .46 * (1 - k)), g + 1, lerp(C.z, mz, .46 * (1 - k)))];
      }
      case 3: { // Sweep down the valley as the lines converge.
        const a = Math.atan2(lz, lx) + lerp(-.42, .28, k), r = lerp(27, 22, k);
        return [V(mx + Math.cos(a) * r, g + lerp(20, 15, k), mz + Math.sin(a) * r), V(mx, g + .55, mz)];
      }
      case 4: { // Follow the column past the desert city.
        const h = this.columnPoint(t, 5);
        const side = Math.sign((mx - C.x) * -lz + (mz - C.z) * lx) || 1;
        const dx = -lz * side, dz = lx * side;
        const d = lerp(17, 23, k), ahead = lerp(12, -2, k);
        return [V(h.x + lx * ahead + dx * d, g + lerp(11, 17, k), h.z + lz * ahead + dz * d),
          V(h.x - dx * 6, g + 1, h.z - dz * 6)];
      }
      case 5: { // Bank around the pyramids as aircraft take to the skies.
        const a = lerp(1.6, .78, k), r = lerp(28, 22, k);
        return [V(C.x + Math.cos(a) * r, g + lerp(18, 12, k), C.z + Math.sin(a) * r), V(C.x, g + 1, C.z)];
      }
      case 6: { // Follow the formation partway so the aircraft overtake the camera.
        const d = lerp(-30, -15, k), offset = lerp(12, 4, k);
        return [V(mx + lx * d - lz * offset, g + lerp(18, 14, k), mz + lz * d + lx * offset),
          V(mx + lx * (d + 22), g + 2, mz + lz * (d + 22))];
      }
      default: { // Pull back from the skyline as the jets cross the harbour.
        const a = Math.atan2(fz, fx) + lerp(-.15, .54, k), r = lerp(22, 35, k);
        return [V(C.x + Math.cos(a) * r, g + lerp(14, 24, k), C.z + Math.sin(a) * r), V(C.x, g + 1.45, C.z)];
      }
    }
  }

  /** Aircraft paths: a pass over the town, or (the air raid) along the battle line. */
  private flight(t: number, i: number): THREE.Vector3 {
    const P = this.P;
    const local = (t % AGE_SECONDS) / AGE_SECONDS;
    let ox = P.centre.x, oz = P.centre.z, h = .35;
    if (this.age === 6 && P.march) {
      const [ax, az, bx, bz] = P.march;
      ox = (ax + bx) / 2; oz = (az + bz) / 2;
      h = Math.atan2(bz - az, bx - ax);
    }
    // The lead plane crosses the action on the middle downbeat.
    const d = lerp(-12, 13, local) - Math.ceil(i / 2) * 2.2;
    const side = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 1.8;
    return new THREE.Vector3(ox + Math.cos(h) * d - Math.sin(h) * side, 0, oz + Math.sin(h) * d + Math.cos(h) * side);
  }

  /** Two files advance without doubling back into each other. */
  private columnPoint(t: number, k: number): THREE.Vector3 {
    const P = this.P;
    const [ax, az, bx, bz] = P.march ?? [P.centre.x + 10, P.centre.z, P.centre.x + 10, P.centre.z + 14];
    const len = Math.hypot(bx - ax, bz - az);
    const lx = (bx - ax) / len, lz = (bz - az) / len, nx = -lz, nz = lx;
    const d = lerp(9, len, (t % AGE_SECONDS) / AGE_SECONDS) - Math.floor(k / 2) * 1.55;
    const row = ((k % 2) - .5) * 1.4;
    return new THREE.Vector3(ax + lx * d + nx * row, 0, az + lz * d + nz * row);
  }

  /** Where ship i is on its sea lane at time t. */
  private shipPoint(t: number, i: number): THREE.Vector3 {
    const [ax, az, bx, bz] = this.P.sea[i];
    const len = Math.hypot(bx - ax, bz - az);
    const d = 1 + ((t % AGE_SECONDS) / AGE_SECONDS) * (len - 2);
    return new THREE.Vector3(ax + ((bx - ax) / len) * d, 0, az + ((bz - az) / len) * d);
  }

  private loop = () => {
    if (this.disposed || !this.renderer) return;
    let now = performance.now();
    let t = (now - this.t0) / 1000;
    const age = SHOTS[Math.floor(t / AGE_SECONDS) % SHOTS.length];
    if (age !== this.age) {
      // At the black of the cut: move to this shot's place (building it the first time) and resume the clock.
      const before = performance.now();
      this.P = this.place(age >> 1);
      this.age = age;
      this.P.scene.effects.clearForCut();
      this.P.scene.entities.playerAges = [age, age];
      this.P.scene.setOilVisible(age >= 5);
      this.P.scene.resize();
      this.t0 += performance.now() - before;
      now = performance.now();
      t = (now - this.t0) / 1000;
      this.lastTick = 0;
    }
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (now - this.lastTick >= TICK_MS) {
      this.lastTick = now;
      this.snapshot(t, now);
    }
    const local = (t % AGE_SECONDS) / AGE_SECONDS;
    const g = sampleHeight(this.P.map, this.P.centre.x, this.P.centre.z);
    const [pos, look] = this.shot(age, local, t, g);
    // A slow breath in the camera, as if held on a crane arm.
    pos.x += Math.sin(t * 0.37) * 0.18;
    pos.y += Math.sin(t * 0.29 + 1) * 0.12;
    pos.z += Math.cos(t * 0.31) * 0.18;
    this.cam.position.copy(pos);
    this.cam.lookAt(look);
    // Cuts: fade through a warm dark at the end of each shot and back up at the start of the next.
    const sec = t % AGE_SECONDS;
    const f = Math.max(0, 1 - sec / FADE, 1 - (AGE_SECONDS - sec) / FADE);
    const fade = t < FADE ? 0 : ease(Math.min(1, f));
    this.fade.style.opacity = fade.toFixed(3);
    const L = LIGHT[age];
    this.light.sun.set(L[0], L[1], L[2]);
    this.light.sunColor.set(L[3]);
    this.light.sunIntensity = L[4];
    this.light.sky.set(L[5]);
    this.light.ground.set(L[6]);
    this.light.ambient = L[7];
    animateLife(this.P, t, dt, look);
    this.sceneryEffects(t, now);
    this.P.scene.renderCinematic(this.cam, look, dt, now, TICK_MS, this.light);
    if (import.meta.env.DEV && (window as unknown as { __poster?: boolean }).__poster === true) {
      (window as unknown as { __poster?: boolean | string }).__poster = this.canvas.toDataURL('image/webp', 0.82);
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Chimney and hearth smoke, and the fire of the battle shots. */
  private sceneryEffects(t: number, now: number) {
    const P = this.P;
    const fx = P.scene.effects;
    const age = this.age;
    if (now >= this.nextPlume) {
      this.nextPlume = now + 220;
      const city = P.buildings[0];
      const g = sampleHeight(P.map, city.x, city.z);
      if (age <= 4) fx.plume(city.x + 0.7, g + 1.7, city.z - 0.4, '#d9d2c6', 0.5, 3.2);
      for (const b of P.buildings) {
        if (b.kind === EntityKind.Factory && age >= 5) fx.plume(b.x + 1.0, g + 2.4, b.z - 0.8, '#5d5953', 0.9, 4.5);
        if (b.kind === EntityKind.SiegeWorks && age >= 2 && age <= 4) fx.plume(b.x - 0.5, g + 1.2, b.z + 0.3, '#cfc8bb', 0.35, 2.4);
      }
      // Smoke hanging over the battlefield.
      if (BATTLE.includes(age) && P.march) {
        const [ax, az, bx, bz] = P.march;
        const u = (now / 977) % 1;
        const x = lerp(ax, bx, u) + Math.sin(now) * 2, z = lerp(az, bz, u) + Math.cos(now) * 2;
        fx.plume(x, sampleHeight(P.map, x, z) + 0.3, z, age === 6 ? '#4f4b46' : '#d8d3ca', 0.8, 4);
      }
    }
    // The battle shots: both lines trade fire.
    if (BATTLE.includes(age) && now >= this.nextShot && this.battleIds.ours.length && this.battleIds.theirs.length) {
      this.nextShot = now + (age === 3 ? 90 : 110);
      const ours = this.battleIds.ours, theirs = this.battleIds.theirs;
      const ents = P.scene.entities.ents;
      const fire = (from: number[], to: number[], salt: number) => {
        const a = ents.get(from[(Math.floor(t * 11) * 7 + salt) % from.length]);
        const b = ents.get(to[Math.floor((t * 11 + salt * 3) % to.length)]);
        if (!a || !b) return;
        const heavy = ENTITY_DEFS[a.kind].armor === 'siege' || ENTITY_DEFS[a.kind].armor === 'armor';
        const missile = heavy ? 'shell' : 'shot';
        fx.shot(missile, weaponOf(a.kind, missile), a.id, a.rx, a.rz, b.id, heavy ? 8 : 4, TICK_MS);
      };
      fire(ours, theirs, 0);
      fire(theirs, ours, 5);
      if (age === 3) {
        const volley = Math.floor(t * 2) % 2;
        for (let i = 1; i <= 3; i++) fire(volley ? ours : theirs, volley ? theirs : ours, i * 6);
      }
      // Bombs from the raid.
      if (age === 6 && Math.floor(now / 110) % 4 === 0) {
        const bomber = ents.get(400 + (Math.floor(now / 440) % 2 ? 3 : 0));
        const b = ents.get(theirs[Math.floor((t * 5) % theirs.length)]);
        if (bomber && b && Math.hypot((bomber.airX ?? bomber.rx) - b.rx, (bomber.airZ ?? bomber.rz) - b.rz) < 6) {
          fx.shot('shell', 'bomb', bomber.id, bomber.airX ?? bomber.rx, bomber.airZ ?? bomber.rz, b.id, 6, TICK_MS);
        }
      }
    }
  }

  /** Build this tick's scripted snapshot and hand it to the renderer. */
  private snapshot(t: number, now: number) {
    const P = this.P;
    const age = this.age;
    const buf = this.actors;
    let count = 0;
    let id = 1;
    const push = (kind: EntityKind, x: number, z: number, flags = 0, aux = 0, owner = 0) => {
      const o = count++ * SNAP_STRIDE;
      buf[o] = id++;
      buf[o + 1] = kind;
      buf[o + 2] = owner;
      buf[o + 3] = Math.round(x * FP);
      buf[o + 4] = Math.round(z * FP);
      buf[o + 5] = buf[o + 9] = ENTITY_DEFS[kind].hp;
      buf[o + 6] = 1000;
      buf[o + 7] = flags;
      buf[o + 8] = aux;
      buf[o + 11] = ENTITY_DEFS[kind].building ? 1 : age + 1;
    };
    // Buildings standing in this age (ids by slot so they persist across ages).
    P.buildings.forEach((b, i) => {
      if (age < b.minAge) return;
      id = 1000 + i;
      push(b.kind, b.x, b.z, 0, 2);
    });
    // Citizens: walk to a farm, work it, walk back.
    const city = P.buildings[0];
    P.farms.forEach((f, i) => {
      if (age < f.minAge) return;
      const farmId = 1000 + P.buildings.indexOf(f);
      for (let k = 0; k < 2; k++) {
        const phase = ((t + i * 3 + k * 7) % 16) / 16;
        const go = Math.min(1, phase / 0.3), back = Math.max(0, (phase - 0.7) / 0.3);
        const u = phase < 0.3 ? go : phase < 0.7 ? 1 : 1 - back;
        const x = lerp(city.x + 1.8, f.x + (k - .5) * 1.42, u);
        const z = lerp(city.z + 2.25, f.z + .47, u);
        id = 100 + i * 2 + k;
        push(EntityKind.Citizen, x, z, phase >= 0.3 && phase < 0.7 ? 2 | 4 : 0, farmId);
      }
    });
    this.battleIds.ours.length = this.battleIds.theirs.length = 0;
    const kinds = ARMY[age];
    if (P.march && BATTLE.includes(age)) {
      // The battle: two lines facing each other across the field, their horse (or armour) charging in.
      const [ax, az, bx, bz] = P.march;
      const len = Math.hypot(bx - ax, bz - az);
      const lx = (bx - ax) / len, lz = (bz - az) / len, nx = -lz, nz = lx;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      const u = (t % AGE_SECONDS) / AGE_SECONDS;
      // Give the winter set piece four ranks per side. Keep the ground
      // forces smaller under the flyover so the aircraft read clearly.
      const ranks = age === 3 ? 4 : 2;
      const files = age === 3 ? 13 : 9;
      const infantry = ranks * files;
      const count = infantry + 12;
      for (let side = 0; side < 2; side++) {
        const sgn = side ? 1 : -1;
        const list = side ? this.battleIds.theirs : this.battleIds.ours;
        for (let k = 0; k < count; k++) {
          id = 200 + side * count + k;
          const target = 200 + (1 - side) * count + k;
          let kind: EntityKind, along: number, across: number;
          if (k < infantry) {
            const rank = Math.floor(k / files);
            const file = k % files;
            const advance = ease(Math.max(0, Math.min(1, (u - rank * .07 - side * .1) * 1.55)));
            kind = kinds[rank % 2];
            along = (file - (files - 1) / 2) * .84 + (rank % 2) * .22;
            across = 3.5 + rank * .91 - advance * 2.45;
          } else if (k < infantry + 8) {
            const flank = k - infantry;
            kind = kinds[2];
            along = (flank % 2 ? 1 : -1) * (5.95 + (flank % 4 >= 2 ? 1.36 : 0));
            across = lerp(6, 1, ease(Math.min(1, u * 1.35))) + Math.floor(flank / 4) * 1.6;
          } else {
            kind = kinds[3];
            along = (k - count + 2.5) * 3.1;
            across = 7.55;
          }
          if (kind === kinds[1] || kind === kinds[3] || age === 6) list.push(id);
          push(kind, mx + lx * along + nx * across * sgn, mz + lz * along + nz * across * sgn, 1 << 3, target, side);
        }
      }
    } else if (P.march) {
      // The army marches the parade route in a column.
      const n = kinds.length * 3;
      for (let k = 0; k < n; k++) {
        const p = this.columnPoint(t, k);
        id = 500 + k;
        push(kinds[Math.floor(k / 3)], p.x, p.z);
      }
    }
    // The fleet sails its lanes.
    const fleet = FLEET[age];
    P.sea.forEach((_, i) => {
      const p = this.shipPoint(t, i);
      id = 350 + i;
      push(fleet[i % fleet.length], p.x, p.z);
    });
    // Aircraft (they keep moving, so the renderer flies them straight).
    AIR[age].forEach((kind, i) => {
      id = 400 + i;
      const p = this.flight(t, i);
      push(kind, p.x, p.z);
    });
    P.scene.entities.applySnapshot(buf, count, now);
  }

  private resize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    this.cam.aspect = w / h;
    // Frame the action right of the menu column: shift the picture, not the camera.
    this.cam.setViewOffset(w, h, -Math.min(186, Math.round(w * .24)), 0, w, h);
    this.cam.updateProjectionMatrix();
    this.P?.scene.resize();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    for (const p of this.places) p?.scene.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.canvas.remove();
    this.grade.remove();
    this.tilt.remove();
    this.fade.remove();
    document.getElementById('intro-poster')?.remove();
  }
}

// ------------------------------------------------------------ layout

/** Lay a town out once: city, buildings on free land, a parade route (also the battlefield) and sea lanes. */
function layout(m: MapData) {
  const S = m.size;
  const st = m.starts[0];
  const centre = new THREE.Vector3(st.x + 0.5, 0, st.y + 0.5);
  const fwd = new THREE.Vector2(S / 2 - centre.x, S / 2 - centre.z);
  if (fwd.lengthSq() < 1) fwd.set(1, 0);
  fwd.normalize();
  const land = (tx: number, ty: number) => {
    if (tx < 1 || ty < 1 || tx >= S - 1 || ty >= S - 1) return false;
    const t = m.terrain[ty * S + tx];
    return t === Terrain.Grass || t === Terrain.Steppe || t === Terrain.Hill;
  };
  const water = (x: number, z: number) => {
    const tx = Math.floor(x), tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= S || tz >= S) return false;
    return m.terrain[tz * S + tx] === Terrain.DeepWater;
  };
  // Open up the land around the town (keep the woods beyond).
  for (let y = st.y - 14; y <= st.y + 14; y++) for (let x = st.x - 14; x <= st.x + 14; x++) {
    if (x < 0 || y < 0 || x >= S || y >= S) continue;
    if ((x - st.x) ** 2 + (y - st.y) ** 2 < 11 * 11) m.forest[y * S + x] = 0;
  }
  const buildings: Placed[] = [];
  const farms: Placed[] = [];
  const occupied = new Set<number>();
  const place = (kind: EntityKind, minAge: number, rMin: number, rMax: number, start = 0): Placed | null => {
    const fp = ENTITY_DEFS[kind].footprint;
    for (let r = rMin; r <= rMax; r++) {
      for (let k = 0; k < 24; k++) {
        const a = start + (k / 24) * Math.PI * 2;
        const tx = Math.round(st.x + Math.cos(a) * r), ty = Math.round(st.y + Math.sin(a) * r);
        const fx = (tx + (fp % 2 ? 0.5 : 0)) * FP, fy = (ty + (fp % 2 ? 0.5 : 0)) * FP;
        const [x0, y0, x1, y1] = footprintRect(kind, fx, fy);
        let ok = true;
        for (let y = y0 - 1; y <= y1 + 1 && ok; y++) for (let x = x0 - 1; x <= x1 + 1 && ok; x++) {
          if (occupied.has(y * S + x) || ((x >= x0 && x <= x1 && y >= y0 && y <= y1) && (!land(x, y) || m.forest[y * S + x]))) ok = false;
        }
        if (!ok) continue;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) occupied.add(y * S + x);
        return { kind, x: fx / FP, z: fy / FP, minAge };
      }
    }
    return null;
  };
  for (let y = st.y - 2; y <= st.y + 1; y++) for (let x = st.x - 2; x <= st.x + 1; x++) occupied.add(y * S + x);
  buildings.push({ kind: EntityKind.City, x: st.x, z: st.y, minAge: 0 });
  const want: [EntityKind, number, number, number][] = [
    [EntityKind.Farm, 0, 4, 6], [EntityKind.Farm, 0, 4, 7], [EntityKind.Farm, 1, 5, 8],
    [EntityKind.Barracks, 0, 6, 9], [EntityKind.WoodCamp, 0, 7, 10], [EntityKind.Mine, 0, 7, 11],
    [EntityKind.Library, 1, 6, 9], [EntityKind.Market, 1, 6, 10], [EntityKind.Stable, 1, 7, 10],
    [EntityKind.SiegeWorks, 2, 7, 11], [EntityKind.Factory, 5, 8, 12], [EntityKind.OilWell, 5, 8, 12],
    [EntityKind.Airbase, 5, 9, 13],
    [EntityKind.Pyramids, 0, 6, 10], [EntityKind.Market, 1, 9, 14],
  ];
  want.forEach(([k, age, a, b], i) => {
    if (k === EntityKind.Pyramids && m.climate !== 'arid' && m.climate !== 'steppe') return;
    const p = place(k, age, a, b, k === EntityKind.Pyramids ? -1.9 : i * 1.7);
    if (!p) return;
    buildings.push(p);
    if (k === EntityKind.Farm) farms.push(p);
  });
  // Parade route: a straight run of open land a little way out, toward the map's middle first.
  let march: [number, number, number, number] | null = null;
  const a0 = Math.atan2(fwd.y, fwd.x);
  for (let r = 17; r <= 30 && !march; r++) {
    for (let k = 0; k < 16 && !march; k++) {
      const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      const cx = st.x + Math.cos(a) * r, cz = st.y + Math.sin(a) * r;
      const dx = -Math.sin(a), dz = Math.cos(a);
      const ax = cx - dx * 7, az = cz - dz * 7, bx = cx + dx * 7, bz = cz + dz * 7;
      let ok = true;
      // Check both ranks, including the flanks. A clear centre line alone
      // can leave the outer companies inside buildings or in the water.
      for (let along = -8; along <= 8 && ok; along++) {
        for (let across = -8; across <= 8; across++) {
          const x = Math.floor(cx + dx * along - dz * across);
          const z = Math.floor(cz + dz * along + dx * across);
          if (!land(x, z) || occupied.has(z * S + x)) { ok = false; break; }
        }
      }
      if (ok) march = [ax, az, bx, bz];
    }
  }
  // Shape groves around the town and keep a continuous clearing for the
  // procession. These are the menu's private map tiles, never the game map.
  for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) {
    const dx = x + .5 - centre.x, dz = z + .5 - centre.z;
    const d = Math.hypot(dx, dz);
    if (d < 18 && d > 6 && land(x, z) && !occupied.has(z * S + x)) {
      const edge = 11 + 2.3 * Math.sin(dx * .57 + dz * .54);
      const cover = m.climate === 'arid' ? .09 : .64;
      if (d > edge && hash2(x, z, 72) < cover) m.forest[z * S + x] = 1;
    }
    if (!march) continue;
    const [ax, az, bx, bz] = march;
    const ox = x + .5 - (ax + bx) * .5, oz = z + .5 - (az + bz) * .5;
    const along = (ox * (bx - ax) + oz * (bz - az)) / 14;
    const across = (oz * (bx - ax) - ox * (bz - az)) / 14;
    if (Math.abs(along) < 9 && Math.abs(across) < 9) m.forest[z * S + x] = 0;
  }
  // Sea lanes: straight runs of deep water near the town.
  const sea: [number, number, number, number][] = [];
  for (let r = 10; r <= 40 && sea.length < 3; r += 2) {
    for (let k = 0; k < 24 && sea.length < 3; k++) {
      const a = (k / 24) * Math.PI * 2;
      const ax = st.x + Math.cos(a) * r, az = st.y + Math.sin(a) * r;
      if (!water(ax, az)) continue;
      const dx = -Math.sin(a), dz = Math.cos(a);
      const bx = ax + dx * 12, bz = az + dz * 12;
      let ok = true;
      for (let s = 0; s <= 24 && ok; s++) {
        const x = ax + (bx - ax) * (s / 24), z = az + (bz - az) * (s / 24);
        for (const [ox, oz] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (!water(x + ox, z + oz)) ok = false;
      }
      if (ok && !sea.some(([x, z]) => Math.hypot(x - ax, z - az) < 6)) sea.push([ax, az, bx, bz]);
    }
  }
  return { centre, fwd, buildings, farms, march, sea };
}

// ------------------------------------------------------------ life

/** Cloud shadows drifting over the land, flocks of birds and dust in the sunlight. */
function addLife(scn: THREE.Scene, map: MapData, centre: THREE.Vector3) {
  const S = map.size;
  const g = sampleHeight(map, centre.x, centre.z);
  // Cloud shadows: soft dark blotches on a plane just over the ground, sliding with the wind.
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const cx = c.getContext('2d')!;
  for (let k = 0; k < 14; k++) {
    const x = (k * 97) % 256, y = (k * 151) % 256, r = 40 + ((k * 37) % 50);
    for (const [ox, oy] of [[0, 0], [256, 0], [0, 256], [256, 256], [-256, 0], [0, -256]]) {
      const grad = cx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grad.addColorStop(0, 'rgba(0,0,0,0.55)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      cx.fillStyle = grad;
      cx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.2, 2.2);
  const clouds = new THREE.Mesh(
    new THREE.PlaneGeometry(S + 120, S + 120).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.3, depthWrite: false, color: '#1b1610' }),
  );
  clouds.position.set(S / 2, g + 0.07, S / 2);
  clouds.renderOrder = 1;
  scn.add(clouds);
  // Birds: little dark V's, flapping.
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0.08, -0.55, 0.12, -0.1, 0, 0, -0.08,
    0, 0, 0.08, 0, 0, -0.08, 0.55, 0.12, -0.1,
  ], 3));
  wing.computeVertexNormals();
  const birds = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ color: '#2a241e', side: THREE.DoubleSide }), 14);
  birds.frustumCulled = false;
  scn.add(birds);
  // Dust and pollen catching the light around the focus.
  const snow = map.climate === 'snow';
  const n = snow ? 1150 : 160;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = hash2(i, 37, 5) * 32;
    pos[i * 3 + 1] = Math.abs(Math.sin(i * 78.233) * 12345.678 % 1) * 9;
    pos[i * 3 + 2] = hash2(i, 91, 3) * 32;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const glow = document.createElement('canvas');
  glow.width = glow.height = 32;
  const gx = glow.getContext('2d')!;
  const gr = gx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  gx.fillStyle = gr;
  gx.fillRect(0, 0, 32, 32);
  const dust = new THREE.Points(geo, new THREE.PointsMaterial({
    map: new THREE.CanvasTexture(glow), color: snow ? '#e4e9ee' : '#ffe2a8', size: snow ? .29 : .16, transparent: true, opacity: .55,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  dust.frustumCulled = false;
  scn.add(dust);
  return { clouds, birds, dust };
}

const birdPose = {
  mat: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(),
  s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0),
};

function animateLife(P: Place, t: number, dt: number, focus: THREE.Vector3) {
  (P.clouds.material as THREE.MeshBasicMaterial).map!.offset.set(t * 0.004, t * 0.0025);
  const { mat, q, p, s, up } = birdPose;
  for (let i = 0; i < 14; i++) {
    const flock = i < 7 ? 0 : 1;
    const k = i % 7;
    // Each flock crosses the town on a long loop; birds hold a loose V.
    const period = 26 + flock * 7;
    const u = ((t + flock * 11) % period) / period;
    const dir = flock ? -0.6 : 0.9;
    const along = (u - 0.5) * 70;
    const side = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.9;
    const back = Math.ceil(k / 2) * 0.8;
    const hx = Math.cos(dir), hz = Math.sin(dir);
    p.set(
      P.centre.x + hx * (along - back) - hz * side,
      focus.y + 11 + flock * 3 + Math.sin(t * 0.7 + k) * 0.3,
      P.centre.z + hz * (along - back) + hx * side,
    );
    q.setFromAxisAngle(up, -dir + Math.PI / 2);
    const flap = 0.35 + Math.abs(Math.sin(t * 7 + i * 1.3)) * 1.1;
    mat.compose(p, q, s.set(1, flap, 1));
    P.birds.setMatrixAt(i, mat);
  }
  P.birds.instanceMatrix.needsUpdate = true;
  // Snow falls over the winter valley, pollen rises elsewhere.
  const snow = P.map.climate === 'snow';
  const pos = P.dust.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let y = pos.getY(i) + dt * (snow ? -1.35 - (i % 5) * .12 : .12 + (i % 5) * .03);
    if (y < 0) y += 9;
    if (y > 9) y -= 9;
    pos.setY(i, y);
  }
  pos.needsUpdate = true;
  P.dust.position.set(focus.x - 16, focus.y, focus.z - 16);
}
