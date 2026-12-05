import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { setOwnerColors } from '../data/players';
import { Terrain } from '../data/terrain';
import { SNAP_STRIDE } from '../protocol';
import { FP } from '../sim/fixed';
import { generateMap, MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { GameScene } from './scene';
import { sampleHeight } from './terrain';

/**
 * The main-menu film: one seaside town drawn with the real game renderer,
 * living through all eight ages. Each age is its own shot (a crane down from
 * the sky, a low glide beside the marching army, an orbit of the keep, a view
 * from the sea, a field battle, a pass over factory smoke, an air chase, a
 * sunset sweep), cut together with soft fades. Golden-hour light, a painted
 * sky with haze, drifting cloud shadows, birds, chimney smoke and dust in the
 * sun give it life. Nothing is simulated: positions are scripted and fed to
 * the renderer as snapshots.
 */
const AGE_SECONDS = 9;
const FADE = 0.75;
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
const AIR: EntityKind[][] = [[], [], [], [], [], [EntityKind.Biplane], [EntityKind.Fighter, EntityKind.Fighter, EntityKind.Bomber],
  [EntityKind.JetFighter, EntityKind.JetFighter, EntityKind.StealthBomber]];

/** Light per age: sun direction (from the focus), colour and strength, sky and ground light. */
const LIGHT: [number, number, number, string, number, string, string, number][] = [
  [-50, 40, 34, '#fff0d2', 3.4, '#d6e6ff', '#9a8664', 1.55], // early morning
  [-48, 34, 40, '#ffe4b4', 3.5, '#dce6ff', '#988260', 1.5],
  [-44, 36, 44, '#ffe8c0', 3.5, '#dde8ff', '#948266', 1.5],
  [-56, 30, 30, '#ffd49a', 3.6, '#f0e0c8', '#987a58', 1.45], // golden
  [-58, 26, 26, '#ffca88', 3.6, '#f2dcc0', '#987656', 1.4],
  [-52, 32, 38, '#ffdcaa', 3.4, '#e8e2d6', '#8c7a62', 1.45],
  [-46, 36, 42, '#ffeac6', 3.4, '#dce8f8', '#8e806a', 1.5],
  [-62, 20, 20, '#ffb070', 3.5, '#f0cdb0', '#8a6a50', 1.3], // sunset
];

interface Placed { kind: EntityKind; x: number; z: number; minAge: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

export class Backdrop {
  private canvas: HTMLCanvasElement;
  private grade: HTMLElement;
  private fade: HTMLElement;
  private scene: GameScene | null = null;
  private cam = new THREE.PerspectiveCamera(34, 1, 0.5, 600);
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
  // Life
  private clouds: THREE.Mesh | null = null;
  private birds: THREE.InstancedMesh | null = null;
  private dust: THREE.Points | null = null;
  private nextPlume = 0;
  private nextShot = 0;
  private light = {
    sun: new THREE.Vector3(), sunColor: new THREE.Color(), sunIntensity: 2.8,
    sky: new THREE.Color(), ground: new THREE.Color(), ambient: 1.2,
  };

  constructor(assetsReady: Promise<unknown>) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'backdrop';
    document.body.prepend(this.canvas);
    // A warm grade and vignette over the film, and a fade for the cuts between shots.
    this.grade = document.createElement('div');
    this.grade.id = 'intro-grade';
    this.fade = document.createElement('div');
    this.fade.id = 'intro-fade';
    this.canvas.after(this.grade, this.fade);
    this.map = generateMap({ seed: 12, size: 'small', type: 'lycian-coast', players: 2 });
    this.layout();
    void assetsReady.then(() => {
      if (this.disposed) return;
      setOwnerColors([0, 1]);
      this.scene = new GameScene(this.canvas, this.map);
      this.scene.fog.enabled = false;
      this.scene.setCinematicSky('#7fa3cc', '#f4dcb4', 95, 200);
      this.addLife();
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
    // Parade route: a straight run of open land a little way out (also the battlefield).
    for (let r = 12; r <= 16 && !this.march; r++) {
      for (let k = 0; k < 16 && !this.march; k++) {
        const a = (k / 16) * Math.PI * 2;
        const ax = st.x + Math.cos(a) * r, az = st.y + Math.sin(a) * r;
        const dx = -Math.sin(a), dz = Math.cos(a);
        const bx = ax + dx * 14, bz = az + dz * 14;
        let ok = true;
        for (let s = 0; s <= 28 && ok; s++) {
          const x = Math.floor(ax + (bx - ax) * (s / 28)), z = Math.floor(az + (bz - az) * (s / 28));
          for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]]) {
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

  // ------------------------------------------------------------ life

  /** Cloud shadows drifting over the land, a flock of birds and dust in the sunlight. */
  private addLife() {
    const scn = this.scene!.scene;
    const S = this.map.size;
    const g = sampleHeight(this.map, this.centre.x, this.centre.z);
    // Cloud shadows: soft dark blotches on a plane just over the (flat) ground, sliding with the wind.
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
    this.clouds = new THREE.Mesh(
      new THREE.PlaneGeometry(S + 120, S + 120).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.32, depthWrite: false, color: '#1b1610' }),
    );
    this.clouds.position.set(S / 2, g + 0.07, S / 2);
    this.clouds.renderOrder = 1;
    scn.add(this.clouds);
    // Birds: little dark V's, flapping.
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0.08, -0.55, 0.12, -0.1, 0, 0, -0.08,
      0, 0, 0.08, 0, 0, -0.08, 0.55, 0.12, -0.1,
    ], 3));
    wing.computeVertexNormals();
    this.birds = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ color: '#2a241e', side: THREE.DoubleSide }), 14);
    this.birds.frustumCulled = false;
    scn.add(this.birds);
    // Dust and pollen catching the light around the focus.
    const n = 160;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 30;
      pos[i * 3 + 1] = Math.abs(Math.sin(i * 78.233) * 12345.678 % 1) * 9;
      pos[i * 3 + 2] = (Math.sin(i * 39.425) * 24634.6345 % 1) * 30;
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
    this.dust = new THREE.Points(geo, new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(glow), color: '#ffe2a8', size: 0.16, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.dust.frustumCulled = false;
    scn.add(this.dust);
  }

  private animateLife(t: number, dt: number, focus: THREE.Vector3) {
    if (this.clouds) {
      const m = this.clouds.material as THREE.MeshBasicMaterial;
      m.map!.offset.set(t * 0.004, t * 0.0025);
    }
    if (this.birds) {
      const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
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
          this.centre.x + hx * (along - back) - hz * side,
          focus.y + 11 + flock * 3 + Math.sin(t * 0.7 + k) * 0.3,
          this.centre.z + hz * (along - back) + hx * side,
        );
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -dir + Math.PI / 2);
        const flap = 0.35 + Math.abs(Math.sin(t * 7 + i * 1.3)) * 1.1;
        mat.compose(p, q, s.set(1, flap, 1));
        this.birds.setMatrixAt(i, mat);
      }
      this.birds.instanceMatrix.needsUpdate = true;
    }
    if (this.dust) {
      // A cube of motes travels with the focus; each drifts up and wraps.
      const pos = this.dust.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + dt * (0.12 + (i % 5) * 0.03);
        if (y > 9) y -= 9;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
      this.dust.position.set(focus.x - 15, focus.y + 0.5, focus.z - 15);
    }
  }

  // ------------------------------------------------------------ the film

  /** Camera position and look target for shot `age`, at progress u (0–1). */
  private shot(age: number, u: number, t: number, g: number): [THREE.Vector3, THREE.Vector3] {
    const C = new THREE.Vector3(this.centre.x, g, this.centre.z);
    const k = ease(u);
    const [ax, az, bx, bz] = this.march ?? [C.x + 10, C.z, C.x + 10, C.z + 14];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    // Unit vector from the town out to the parade field, and its normal.
    let ox = mx - C.x, oz = mz - C.z;
    const ol = Math.hypot(ox, oz) || 1;
    ox /= ol; oz /= ol;
    switch (age) {
      case 0: { // Crane down out of the sky onto the young town.
        const a = 1.45 + k * 0.45;
        return [new THREE.Vector3(C.x + Math.cos(a) * lerp(44, 26, k), g + lerp(36, 15, k), C.z + Math.sin(a) * lerp(44, 26, k)), C.clone()];
      }
      case 1: { // Low glide beside the column as it marches, the town behind it.
        const P = this.columnPoint(t, 4);
        const lx = (bx - ax) / 14, lz = (bz - az) / 14;
        const slide = lerp(-2.5, 2.5, k);
        return [new THREE.Vector3(P.x + ox * 6 + lx * slide, g + 2.4, P.z + oz * 6 + lz * slide), new THREE.Vector3(P.x - ox * 1.5, g + 0.9, P.z - oz * 1.5)];
      }
      case 2: { // Slow orbit round the keep.
        const a = 2.2 + k * 1.1;
        return [new THREE.Vector3(C.x + Math.cos(a) * 15, g + 8.5, C.z + Math.sin(a) * 15), new THREE.Vector3(C.x, g + 1.2, C.z)];
      }
      case 3: { // Low over the water behind a ship, the town across the bay.
        const S = this.shipPoint(t, 0);
        let vx = C.x - S.x, vz = C.z - S.z;
        const vl = Math.hypot(vx, vz) || 1;
        vx /= vl; vz /= vl;
        const back = lerp(9, 5.5, k);
        return [new THREE.Vector3(S.x - vx * back - vz * 2.5, g + lerp(2.6, 3.4, k), S.z - vz * back + vx * 2.5),
          new THREE.Vector3(S.x + vx * vl * 0.45, g + 0.6, S.z + vz * vl * 0.45)];
      }
      case 4: { // The field battle from three-quarters on, pushing in.
        const lx = (bx - ax) / 14, lz = (bz - az) / 14;
        const d = lerp(12, 9.5, k);
        return [new THREE.Vector3(mx + lx * d + ox * 2.5, g + lerp(4.6, 3.6, k), mz + lz * d + oz * 2.5), new THREE.Vector3(mx - lx * 1, g + 0.6, mz - lz * 1)];
      }
      case 5: { // From beyond the works, their smoke against the town.
        const f = this.buildings.find((b) => b.kind === EntityKind.Factory) ?? this.buildings[0];
        const a = Math.atan2(f.z - C.z, f.x - C.x) + lerp(-0.45, 0.25, k);
        const r = lerp(15, 12, k);
        return [new THREE.Vector3(f.x + Math.cos(a) * r, g + lerp(7, 5.5, k), f.z + Math.sin(a) * r), new THREE.Vector3(lerp(f.x, C.x, 0.3), g + 2, lerp(f.z, C.z, 0.3))];
      }
      case 6: { // Chasing the aircraft over the town.
        const lead = this.flight(t, 0);
        const drawn = this.scene!.entities.ents.get(400);
        const p = drawn?.airY !== undefined ? new THREE.Vector3(drawn.airX, drawn.airY, drawn.airZ) : lead.p;
        const fx = Math.cos(lead.h), fz = Math.sin(lead.h);
        return [new THREE.Vector3(p.x - fx * 7 + fz * 2.5, p.y + 1.6, p.z - fz * 7 - fx * 2.5), new THREE.Vector3(p.x + fx * 8, p.y - 2.2, p.z + fz * 8)];
      }
      default: { // High sunset sweep over the whole coast.
        const a = 4.0 + k * 0.8;
        return [new THREE.Vector3(C.x + Math.cos(a) * 40, g + 26, C.z + Math.sin(a) * 40), new THREE.Vector3(C.x, g, C.z)];
      }
    }
  }

  /** Aircraft flight path (Modern and Information ages): a wide pass over the town. */
  private flight(t: number, i: number): { p: THREE.Vector3; h: number } {
    const g = sampleHeight(this.map, this.centre.x, this.centre.z);
    const local = (t % AGE_SECONDS) / AGE_SECONDS;
    const h = 0.35;
    const d = lerp(-22, 26, local) - i * 2.4;
    const side = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2.2;
    return {
      p: new THREE.Vector3(this.centre.x + Math.cos(h) * d - Math.sin(h) * side, g + 6, this.centre.z + Math.sin(h) * d + Math.cos(h) * side),
      h,
    };
  }

  /** Where marcher k of the parade column is at time t. */
  private columnPoint(t: number, k: number): THREE.Vector3 {
    const [ax, az, bx, bz] = this.march ?? [this.centre.x + 10, this.centre.z, this.centre.x + 10, this.centre.z + 14];
    const len = Math.hypot(bx - ax, bz - az);
    const lx = (bx - ax) / len, lz = (bz - az) / len, nx = -lz, nz = lx;
    const cycle = (len - 2) * 2;
    let s = (t * 1.2 - k * 1.25) % cycle;
    if (s < 0) s += cycle;
    const d = s < cycle / 2 ? 1 + s : 1 + cycle - s;
    const row = (k % 2) - 0.5;
    return new THREE.Vector3(ax + lx * d + nx * row * 0.9, 0, az + lz * d + nz * row * 0.9);
  }

  /** Where ship i is on its sea lane at time t. */
  private shipPoint(t: number, i: number): THREE.Vector3 {
    const [ax, az, bx, bz] = this.sea[i] ?? [this.centre.x - 20, this.centre.z - 20, this.centre.x - 20, this.centre.z - 8];
    const len = Math.hypot(bx - ax, bz - az);
    const s = (t * 0.9 + i * 5) % (len * 2);
    const d = s < len ? s : len * 2 - s;
    return new THREE.Vector3(ax + ((bx - ax) / len) * d, 0, az + ((bz - az) / len) * d);
  }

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
    const local = (t % AGE_SECONDS) / AGE_SECONDS;
    const g = sampleHeight(this.map, this.centre.x, this.centre.z);
    const [pos, look] = this.shot(age, local, t, g);
    this.cam.position.copy(pos);
    this.cam.lookAt(look);
    // Cuts: fade through a warm dark at the end of each shot and back up at the start of the next.
    const sec = t % AGE_SECONDS;
    const f = Math.max(0, 1 - sec / FADE, 1 - (AGE_SECONDS - sec) / FADE);
    this.fade.style.opacity = (t < FADE ? 0 : ease(Math.min(1, f))).toFixed(3);
    // Light for this age, eased toward the next near the cut.
    const L = LIGHT[age];
    this.light.sun.set(L[0], L[1], L[2]);
    this.light.sunColor.set(L[3]);
    this.light.sunIntensity = L[4];
    this.light.sky.set(L[5]);
    this.light.ground.set(L[6]);
    this.light.ambient = L[7];
    this.animateLife(t, dt, look);
    this.sceneryEffects(t, now);
    this.scene.renderCinematic(this.cam, look, dt, now, TICK_MS, this.light);
    if (import.meta.env.DEV && (window as unknown as { __poster?: boolean }).__poster === true) {
      (window as unknown as { __poster?: boolean | string }).__poster = this.canvas.toDataURL('image/webp', 0.82);
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private enterAge(age: number) {
    this.age = age;
    this.scene!.entities.playerAges = [age, age];
  }

  /** Chimney and hearth smoke, and the musket and cannon fire of the battle shot. */
  private sceneryEffects(t: number, now: number) {
    const fx = this.scene!.effects;
    const age = this.age;
    if (now >= this.nextPlume) {
      this.nextPlume = now + 220;
      const city = this.buildings[0];
      const g = sampleHeight(this.map, city.x, city.z);
      if (age <= 4) fx.plume(city.x + 0.7, g + 1.7, city.z - 0.4, '#d9d2c6', 0.5, 3.2);
      for (const b of this.buildings) {
        if (b.kind === EntityKind.Factory && age >= 5) fx.plume(b.x + 1.0, g + 2.4, b.z - 0.8, '#5d5953', 0.9, 4.5);
        if (b.kind === EntityKind.SiegeWorks && age >= 2 && age <= 4) fx.plume(b.x - 0.5, g + 1.2, b.z + 0.3, '#cfc8bb', 0.35, 2.4);
      }
    }
    // The battle shot: our line trades fire with the enemy across the field.
    if (age === 4 && now >= this.nextShot && this.battleIds.ours.length && this.battleIds.theirs.length) {
      this.nextShot = now + 140;
      const ours = this.battleIds.ours, theirs = this.battleIds.theirs;
      const i = Math.floor((t * 7) % ours.length), j = Math.floor((t * 11) % theirs.length);
      const ents = this.scene!.entities.ents;
      const a = ents.get(ours[i]), b = ents.get(theirs[j]);
      if (a && b) {
        const cannon = ENTITY_DEFS[a.kind].armor === 'siege';
        fx.shot(cannon ? 'shell' : 'shot', cannon ? 'cannon' : 'musket', a.id, a.rx, a.rz, b.id, cannon ? 9 : 4, TICK_MS);
        fx.shot('shot', 'musket', b.id, b.rx, b.rz, a.id, 4, TICK_MS);
      }
    }
  }

  private battleIds = { ours: [] as number[], theirs: [] as number[] };

  /** Build this tick's scripted snapshot and hand it to the renderer. */
  private snapshot(t: number, now: number) {
    const age = this.age;
    const rows: number[][] = [];
    let id = 1;
    const push = (kind: EntityKind, x: number, z: number, flags = 0, aux = 0, owner = 0) => {
      const def = ENTITY_DEFS[kind];
      rows.push([id++, kind, owner, Math.round(x * FP), Math.round(z * FP), def.hp, 1000, flags, aux]);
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
    this.battleIds = { ours: [], theirs: [] };
    if (this.march) {
      const [ax, az, bx, bz] = this.march;
      const len = Math.hypot(bx - ax, bz - az);
      const lx = (bx - ax) / len, lz = (bz - az) / len, nx = -lz, nz = lx;
      const kinds = ARMY[age];
      if (age === 4) {
        // The battle: two lines facing each other across the field, firing.
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        for (let side = 0; side < 2; side++) {
          for (let k = 0; k < 12; k++) {
            const kind = k < 9 ? kinds[k % 2] : kinds[3];
            const along = (k - 5.5) * 0.95;
            const across = (side ? 1 : -1) * (k < 9 ? 3.2 : 4.6);
            id = 200 + side * 20 + k;
            const sid = id;
            (side ? this.battleIds.theirs : this.battleIds.ours).push(sid);
            const target = 200 + (1 - side) * 20 + ((k + 3) % 12);
            push(kind, mx + lx * along + nx * across, mz + lz * along + nz * across, 1 << 3, target, side);
          }
        }
      } else {
        // The army marches up and down the parade route in a column.
        const n = kinds.length * 3;
        for (let k = 0; k < n; k++) {
          const p = this.columnPoint(t, k);
          id = 200 + k;
          push(kinds[Math.floor(k / 3)], p.x, p.z);
        }
      }
    }
    // The fleet sails its lanes.
    const fleet = FLEET[age];
    this.sea.forEach((_, i) => {
      const p = this.shipPoint(t, i);
      id = 300 + i;
      push(fleet[i % fleet.length], p.x, p.z);
    });
    // Aircraft: a formation pass over the town (they keep moving, so the renderer flies them straight).
    AIR[age].forEach((kind, i) => {
      id = 400 + i;
      const { p } = this.flight(t, i);
      push(kind, p.x, p.z);
    });
    const buf = new Int32Array(rows.length * SNAP_STRIDE);
    rows.forEach((r, i) => buf.set(r, i * SNAP_STRIDE));
    this.scene!.entities.applySnapshot(buf, rows.length, now);
  }

  private resize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    this.cam.aspect = w / h;
    // Frame the action right of the menu column: shift the picture, not the camera.
    this.cam.setViewOffset(w, h, -Math.round(w * 0.13), 0, w, h);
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
    this.grade.remove();
    this.fade.remove();
    document.getElementById('intro-poster')?.remove();
  }
}
