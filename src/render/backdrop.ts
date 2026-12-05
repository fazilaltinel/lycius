import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { Terrain } from '../data/terrain';
import { SNAP_STRIDE } from '../protocol';
import { FP } from '../sim/fixed';
import { generateMap, MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { GameScene } from './scene';
import { sampleHeight } from './terrain';

/**
 * The main-menu intro: one seaside town drawn with the real game renderer,
 * advancing through all eight ages. Buildings, roads, the marching army, the
 * fleet and (later) aircraft change with each age while the camera circles
 * slowly. Nothing is simulated: positions are
 * scripted and fed to the renderer as snapshots.
 */
const AGE_SECONDS = 8;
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
const AIR: EntityKind[][] = [[], [], [], [], [], [EntityKind.Biplane], [EntityKind.Fighter, EntityKind.Bomber, EntityKind.Gunship],
  [EntityKind.JetFighter, EntityKind.StealthBomber, EntityKind.AttackHelicopter]];

interface Placed { kind: EntityKind; x: number; z: number; minAge: number }

export class Backdrop {
  private canvas: HTMLCanvasElement;
  private scene: GameScene | null = null;
  private cam = new THREE.PerspectiveCamera(30, 1, 0.5, 600);
  private raf = 0;
  private t0 = performance.now();
  private lastTick = 0;
  private lastFrame = performance.now();
  private age = -1;
  private map: MapData;
  private centre = new THREE.Vector3();
  private buildings: Placed[] = [];
  private farms: Placed[] = [];
  private march: [number, number, number, number] | null = null;
  private sea: [number, number, number, number][] = [];
  private disposed = false;

  constructor(assetsReady: Promise<unknown>) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'backdrop';
    document.body.prepend(this.canvas);
    this.map = generateMap({ seed: 12, size: 'small', type: 'lycian-coast', players: 2 });
    this.layout();
    void assetsReady.then(() => {
      if (this.disposed) return;
      this.scene = new GameScene(this.canvas, this.map);
      this.scene.fog.enabled = false;
      // Start the film from its first shot (the still shown while loading), then fade it in.
      this.t0 = this.lastFrame = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        this.canvas.classList.add('live');
        setTimeout(() => document.getElementById('intro-poster')?.remove(), 1200);
      }));
      this.resize();
      window.addEventListener('resize', this.resize);
      this.raf = requestAnimationFrame(this.loop);
    });
  }

  // ------------------------------------------------------------ layout

  private land(tx: number, ty: number) {
    const S = this.map.size;
    if (tx < 1 || ty < 1 || tx >= S - 1 || ty >= S - 1) return false;
    const t = this.map.terrain[ty * S + tx];
    return t === Terrain.Grass || t === Terrain.Steppe || t === Terrain.Hill;
  }

  private water(x: number, z: number) {
    const S = this.map.size, tx = Math.floor(x), tz = Math.floor(z);
    if (tx < 0 || tz < 0 || tx >= S || tz >= S) return false;
    return this.map.terrain[tz * S + tx] === Terrain.DeepWater;
  }

  /** Lay the town out once: city, buildings on free land, a parade route and sea lanes. */
  private layout() {
    const m = this.map, S = m.size;
    const st = m.starts[0];
    const cx = st.x + 0.5, cz = st.y + 0.5;
    this.centre.set(cx, 0, cz);
    // Open up the land around the town (keep the woods beyond).
    for (let y = st.y - 14; y <= st.y + 14; y++) for (let x = st.x - 14; x <= st.x + 14; x++) {
      if (x < 0 || y < 0 || x >= S || y >= S) continue;
      if ((x - st.x) ** 2 + (y - st.y) ** 2 < 11 * 11) m.forest[y * S + x] = 0;
    }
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
            if (occupied.has(y * S + x) || ((x >= x0 && x <= x1 && y >= y0 && y <= y1) && (!this.land(x, y) || m.forest[y * S + x]))) ok = false;
          }
          if (!ok) continue;
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) occupied.add(y * S + x);
          return { kind, x: fx / FP, z: fy / FP, minAge };
        }
      }
      return null;
    };
    // The city itself.
    for (let y = st.y - 2; y <= st.y + 1; y++) for (let x = st.x - 2; x <= st.x + 1; x++) occupied.add(y * S + x);
    this.buildings.push({ kind: EntityKind.City, x: st.x, z: st.y, minAge: 0 });
    const want: [EntityKind, number, number, number][] = [
      [EntityKind.Farm, 0, 4, 6], [EntityKind.Farm, 0, 4, 7], [EntityKind.Farm, 1, 5, 8],
      [EntityKind.Barracks, 0, 6, 9], [EntityKind.WoodCamp, 0, 7, 10], [EntityKind.Mine, 0, 7, 11],
      [EntityKind.Library, 1, 6, 9], [EntityKind.Market, 1, 6, 10], [EntityKind.Stable, 1, 7, 10],
      [EntityKind.SiegeWorks, 2, 7, 11], [EntityKind.Factory, 5, 8, 12], [EntityKind.OilWell, 5, 8, 12],
      [EntityKind.Airbase, 5, 9, 13],
    ];
    want.forEach(([k, age, a, b], i) => {
      const p = place(k, age, a, b, i * 1.7);
      if (!p) return;
      this.buildings.push(p);
      if (k === EntityKind.Farm) this.farms.push(p);
    });
    // Parade route: a straight run of open land a little way out.
    for (let r = 12; r <= 16 && !this.march; r++) {
      for (let k = 0; k < 16 && !this.march; k++) {
        const a = (k / 16) * Math.PI * 2;
        const ax = st.x + Math.cos(a) * r, az = st.y + Math.sin(a) * r;
        const dx = -Math.sin(a), dz = Math.cos(a);
        const bx = ax + dx * 14, bz = az + dz * 14;
        let ok = true;
        for (let s = 0; s <= 28 && ok; s++) {
          const x = Math.floor(ax + (bx - ax) * (s / 28)), z = Math.floor(az + (bz - az) * (s / 28));
          for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (!this.land(x + ox, z + oz) || m.forest[(z + oz) * S + x + ox] || occupied.has((z + oz) * S + x + ox)) ok = false;
          }
        }
        if (ok) this.march = [ax, az, bx, bz];
      }
    }
    // Sea lanes: straight runs of deep water near the town.
    for (let r = 10; r <= 40 && this.sea.length < 3; r += 2) {
      for (let k = 0; k < 24 && this.sea.length < 3; k++) {
        const a = (k / 24) * Math.PI * 2;
        const ax = st.x + Math.cos(a) * r, az = st.y + Math.sin(a) * r;
        if (!this.water(ax, az)) continue;
        const dx = -Math.sin(a), dz = Math.cos(a);
        const bx = ax + dx * 12, bz = az + dz * 12;
        let ok = true;
        for (let s = 0; s <= 24 && ok; s++) {
          const x = ax + (bx - ax) * (s / 24), z = az + (bz - az) * (s / 24);
          for (const [ox, oz] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) if (!this.water(x + ox, z + oz)) ok = false;
        }
        if (ok && !this.sea.some(([x, z]) => Math.hypot(x - ax, z - az) < 6)) this.sea.push([ax, az, bx, bz]);
      }
    }
  }

  // ------------------------------------------------------------ frames

  private loop = () => {
    if (this.disposed || !this.scene) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const t = (now - this.t0) / 1000;
    const age = Math.floor(t / AGE_SECONDS) % 8;
    if (age !== this.age) this.enterAge(age);
    if (now - this.lastTick >= TICK_MS) {
      this.lastTick = now;
      this.snapshot(t, now);
    }
    // Slow orbit around the town, with the town kept right of the menu column.
    const a = t * 0.045 + 0.6;
    const ground = sampleHeight(this.map, this.centre.x, this.centre.z);
    const focus = new THREE.Vector3(this.centre.x, ground, this.centre.z);
    const dist = 30 + Math.sin(t * 0.07) * 4;
    this.cam.position.set(focus.x + Math.cos(a) * dist, ground + 19 + Math.sin(t * 0.05) * 2, focus.z + Math.sin(a) * dist);
    this.cam.lookAt(focus);
    // Shift the view so the town sits in the right two thirds of the screen.
    const right = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0);
    this.cam.position.addScaledVector(right, -7);
    this.cam.lookAt(focus.clone().addScaledVector(right, -7));
    this.scene.renderCinematic(this.cam, focus, dt, now, TICK_MS);
    if (import.meta.env.DEV && (window as unknown as { __poster?: boolean }).__poster === true) {
      (window as unknown as { __poster?: boolean | string }).__poster = this.canvas.toDataURL('image/webp', 0.82);
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private enterAge(age: number) {
    this.age = age;
    this.scene!.entities.playerAges = [age, age];
  }

  /** Build this tick's scripted snapshot and hand it to the renderer. */
  private snapshot(t: number, now: number) {
    const age = this.age;
    const rows: number[][] = [];
    let id = 1;
    const push = (kind: EntityKind, x: number, z: number, flags = 0, aux = 0) => {
      const def = ENTITY_DEFS[kind];
      rows.push([id++, kind, 0, Math.round(x * FP), Math.round(z * FP), def.hp, 1000, flags, aux]);
    };
    // Buildings standing in this age (ids by slot so they persist across ages).
    this.buildings.forEach((b, i) => {
      if (age < b.minAge) { id++; return; }
      rows.push([1000 + i, b.kind, 0, Math.round(b.x * FP), Math.round(b.z * FP), ENTITY_DEFS[b.kind].hp, 1000, 0, 2]);
    });
    // Citizens: walk to a farm, work it, walk back.
    const city = this.buildings[0];
    this.farms.forEach((f, i) => {
      if (age < f.minAge) return;
      for (let k = 0; k < 2; k++) {
        const phase = ((t + i * 3 + k * 7) % 16) / 16;
        const go = Math.min(1, phase / 0.3), back = Math.max(0, (phase - 0.7) / 0.3);
        const u = phase < 0.3 ? go : phase < 0.7 ? 1 : 1 - back;
        const x = city.x + 2 + (f.x - city.x - 2) * u + (k - 0.5) * 0.6, z = city.z + 2 + (f.z - city.z - 2) * u;
        const working = phase >= 0.3 && phase < 0.7;
        id = 100 + i * 2 + k;
        push(EntityKind.Citizen, x, z, working ? 2 | 4 : 0);
      }
    });
    // The army marches up and down the parade route in a column.
    if (this.march) {
      const [ax, az, bx, bz] = this.march;
      const len = Math.hypot(bx - ax, bz - az);
      const kinds = ARMY[age];
      const n = kinds.length * 3;
      const speed = 1.2;
      const cycle = (len - 2) * 2;
      for (let k = 0; k < n; k++) {
        let s = (t * speed - k * 1.25) % cycle;
        if (s < 0) s += cycle;
        const d = s < cycle / 2 ? 1 + s : 1 + cycle - s;
        const row = (k % 2) - 0.5;
        const x = ax + ((bx - ax) / len) * d + (-(bz - az) / len) * row * 0.9;
        const z = az + ((bz - az) / len) * d + ((bx - ax) / len) * row * 0.9;
        id = 200 + k;
        push(kinds[Math.floor(k / 3)], x, z);
      }
    }
    // The fleet sails its lanes.
    const fleet = FLEET[age];
    this.sea.forEach(([ax, az, bx, bz], i) => {
      const kind = fleet[i % fleet.length];
      const len = Math.hypot(bx - ax, bz - az);
      const s = ((t * 0.9 + i * 5) % (len * 2));
      const d = s < len ? s : len * 2 - s;
      id = 300 + i;
      push(kind, ax + ((bx - ax) / len) * d, az + ((bz - az) / len) * d);
    });
    // Aircraft circle over the town (the renderer circles planes that hold still).
    AIR[age].forEach((kind, i) => {
      id = 400 + i;
      const a = i * 2.1;
      push(kind, city.x + Math.cos(a) * 6, city.z + Math.sin(a) * 6);
    });
    const buf = new Int32Array(rows.length * SNAP_STRIDE);
    rows.forEach((r, i) => buf.set(r, i * SNAP_STRIDE));
    this.scene!.entities.applySnapshot(buf, rows.length, now);
  }

  private resize = () => {
    this.cam.aspect = window.innerWidth / window.innerHeight;
    this.cam.updateProjectionMatrix();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.scene?.dispose();
    this.scene?.renderer.dispose();
    this.scene?.renderer.forceContextLoss();
    this.canvas.remove();
    document.getElementById('intro-poster')?.remove();
  }
}
