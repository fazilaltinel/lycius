import { Amount, Layout, MapStyle, resolveStyle } from '../data/maps';
import { Climate, DepositKind, MAP_TILES, MapSize, MapType, SEA_LEVEL, Terrain } from '../data/terrain';
import { fbm } from './noise';
import { Rng } from './rng';

export interface Deposit {
  kind: DepositKind;
  x: number;
  y: number;
}

export interface StartSpot {
  x: number;
  y: number;
}

export interface MapData {
  size: number;
  seed: number;
  /** Map style id (see src/data/maps.ts). */
  type: MapType;
  climate: Climate;
  /** 0..255, SEA_LEVEL is the shoreline. */
  height: Uint8Array;
  terrain: Uint8Array;
  /** 1 = tile is forest (timber, blocks movement for most units). */
  forest: Uint8Array;
  deposits: Deposit[];
  starts: StartSpot[];
}

export interface MapOptions {
  seed: number;
  size: MapSize;
  /** Map style id, or 'random'. */
  type: MapType;
  players: number;
  /** Team per player, so allies can start side by side where the layout splits the map. */
  teams?: number[];
}

/**
 * Start-slot layouts in fractions of the map (no trig, so results are
 * exact on every engine). The seed picks a rotation of the layout.
 */
const SLOT_LAYOUTS: Record<number, [number, number][]> = {
  2: [[0.22, 0.5], [0.78, 0.5]],
  3: [[0.5, 0.2], [0.78, 0.72], [0.22, 0.72]],
  4: [[0.24, 0.24], [0.76, 0.24], [0.76, 0.76], [0.24, 0.76]],
};

function rotateSlot(fx: number, fy: number, rot: number): [number, number] {
  // 90-degree rotations only: exact.
  switch (rot & 3) {
    case 0: return [fx, fy];
    case 1: return [1 - fy, fx];
    case 2: return [1 - fx, 1 - fy];
    default: return [fy, 1 - fx];
  }
}

function rotOffset(x: number, y: number, r: number): [number, number] {
  switch (r & 3) {
    case 0: return [x, y];
    case 1: return [-y, x];
    case 2: return [-x, -y];
    default: return [y, -x];
  }
}

/** How much of a resource, per amount step. */
const STEP = <T>(a: Amount, table: [T, T, T, T]): T => table[a];

const LAND_ONLY: Layout[] = ['open', 'lake', 'lakes', 'mountainCore', 'mesa', 'straits'];

/** Radius of the levelled, clear ground around every start. */
const START_R = 9;

export function generateMap(opts: MapOptions): MapData {
  const style = resolveStyle(opts.type, opts.seed);
  const size = MAP_TILES[opts.size];
  const n = size * size;
  const rng = new Rng(opts.seed);
  const height = new Uint8Array(n);
  const terrain = new Uint8Array(n);
  const forest = new Uint8Array(n);
  const deposits: Deposit[] = [];
  const P = Math.max(1, opts.players);
  const area = (size / 160) * (size / 160);
  const climate = pickClimate(style, rng);
  const at = (x: number, y: number) => y * size + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size;

  // ------------------------------------------------------------------ starts
  const rot = rng.int(4);
  const starts = placeStarts(style.layout, P, rot, size, opts.teams);

  // ------------------------------------------------------------------ land and water
  const shape = buildShape(style.layout, size, starts, rot, rng);
  const hs = opts.seed ^ 0x5a17;
  const landOnly = LAND_ONLY.includes(style.layout);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = fbm(x / 24, y / 24, hs, 5); // ~0.2..0.8
      const mask = shape[at(x, y)];
      let h = v * 200 * mask - 10;
      // Designed land stays land (no stray lakes inside an island); noise only shapes the coasts.
      if (mask >= 0.9) h = Math.max(h, SEA_LEVEL + 6);
      height[at(x, y)] = Math.max(0, Math.min(255, h)) | 0;
    }
  }

  // Fill stray ponds: a dock on one would launch ships that can go nowhere. Designed lakes stay.
  {
    const keepLakes = style.layout === 'lake' || style.layout === 'lakes' || style.layout === 'innerSea';
    const wet = (i: number) => height[i] < SEA_LEVEL;
    const seen = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (seen[i] || !wet(i)) continue;
      const stack = [i], tiles: number[] = [];
      seen[i] = 1;
      let edge = false;
      while (stack.length) {
        const c = stack.pop()!;
        tiles.push(c);
        const x = c % size, y = (c / size) | 0;
        if (x === 0 || y === 0 || x === size - 1 || y === size - 1) edge = true;
        for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
          if (m >= 0 && !seen[m] && wet(m)) { seen[m] = 1; stack.push(m); }
        }
      }
      if (edge || tiles.length >= (keepLakes ? 40 : 160)) continue;
      for (const t of tiles) height[t] = SEA_LEVEL + 6;
    }
  }

  // On sea maps every start sits near a shore, as in RoN, so its first dock is inside its borders.
  if (!landOnly) {
    const wd = bfs(size, (i) => height[i] < SEA_LEVEL);
    const D8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (const s of starts) {
      for (let guard = 0; wd[at(s.x, s.y)] > 9 && guard < 120; guard++) {
        let bx = s.x, by = s.y;
        for (const [dx, dy] of D8) {
          const x = s.x + dx, y = s.y + dy;
          if (inb(x, y) && wd[at(x, y)] < wd[at(bx, by)]) { bx = x; by = y; }
        }
        if (bx === s.x && by === s.y) break;
        s.x = bx; s.y = by;
      }
    }
  }

  // Level a fair, open start for everyone: the city's own ground is always land; farther out
  // the land is smoothed but the sea is left alone, so a nearby shore stays within reach.
  const CORE = 6;
  for (const s of starts) {
    for (let dy = -START_R - 4; dy <= START_R + 4; dy++) {
      for (let dx = -START_R - 4; dx <= START_R + 4; dx++) {
        const x = s.x + dx, y = s.y + dy;
        if (!inb(x, y)) continue;
        const d2 = dx * dx + dy * dy;
        const inner = START_R * START_R, outer = (START_R + 4) * (START_R + 4);
        if (d2 > outer) continue;
        const i = at(x, y);
        if (d2 > CORE * CORE && height[i] < SEA_LEVEL + 4) continue;
        const t = d2 <= inner ? 1 : 1 - (d2 - inner) / (outer - inner);
        height[i] = (height[i] + (92 - height[i]) * t) | 0;
      }
    }
  }

  // Terrain from height. Mountains come only from placed ridges (below), so metal can follow them.
  const ms = opts.seed ^ 0x3c3c;
  const steppeBias = climate === 'steppe' ? -0.08 : climate === 'arid' ? -0.05 : climate === 'forest' ? 0.1 : 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = at(x, y), h = height[i];
      let t: Terrain;
      if (h < SEA_LEVEL - 12) t = Terrain.DeepWater;
      else if (h < SEA_LEVEL) t = Terrain.Shallows;
      else if (h < SEA_LEVEL + 4) t = Terrain.Beach;
      else if (h >= 150) t = Terrain.Hill;
      else t = fbm(x / 18, y / 18, ms, 3) > 0.56 + steppeBias ? Terrain.Steppe : Terrain.Grass;
      terrain[i] = t;
    }
  }

  const isWater = (i: number) => terrain[i] === Terrain.DeepWater || terrain[i] === Terrain.Shallows;
  const isOpenLand = (i: number) => {
    const t = terrain[i];
    return t === Terrain.Grass || t === Terrain.Steppe || t === Terrain.Hill || t === Terrain.Beach;
  };
  const distStart = (x: number, y: number) => {
    let best = 1e9;
    for (const s of starts) best = Math.min(best, Math.hypot(s.x - x, s.y - y));
    return best;
  };
  const nearestStart = (x: number, y: number) => {
    let best = 1e9, k = -1;
    starts.forEach((s, j) => { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < best) { best = d; k = j; } });
    return k;
  };

  // ------------------------------------------------------------------ mountains
  /** A short ridge of mountain tiles: a wandering line 1–2 tiles thick. */
  const ridge = (x0: number, y0: number, len: number, keepOff = START_R + 3): [number, number][] => {
    const tiles: [number, number][] = [];
    let x = x0, y = y0;
    let dir = rng.int(8);
    const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
    for (let k = 0; k < len; k++) {
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1]]) {
        const xx = x + ox, yy = y + oy;
        if (!inb(xx, yy) || distStart(xx, yy) < keepOff) continue;
        const i = at(xx, yy);
        if (!isOpenLand(i)) continue;
        if (deposits.some((d) => Math.abs(d.x - xx) <= 2 && Math.abs(d.y - yy) <= 2)) continue;
        if (ox + oy && rng.int(3) === 0) continue;
        terrain[i] = Terrain.Mountain;
        tiles.push([xx, yy]);
      }
      if (rng.int(3) === 0) dir = (dir + (rng.int(2) ? 1 : 7)) & 7;
      x += DX[dir]; y += DY[dir];
      if (!inb(x, y)) break;
    }
    return tiles;
  };
  const ridges: [number, number][][] = [];
  const cliffs: [number, number][][] = [];
  const addRidge = (x: number, y: number, len: number, keepOff?: number) => {
    const r = ridge(x, y, len, keepOff);
    if (r.length >= 3) ridges.push(r);
    return r;
  };

  if (style.layout === 'mountainCore') {
    // A knot of ranges in the middle with passes between them.
    const c = size / 2;
    for (let k = 0; k < Math.round(14 * area) + 6; k++) {
      const a = rng.int(360), r = rng.int(Math.round(size * 0.22));
      const x = Math.round(c + (r * COS[a % 360])), y = Math.round(c + (r * SIN[a % 360]));
      addRidge(x, y, 6 + rng.int(10), START_R + 6);
    }
  } else if (style.layout === 'mesa') {
    // Every start on a plateau walled by cliffs, with three ways down.
    starts.forEach((s) => cliffRing(s.x, s.y, START_R + 4, 3));
    for (let k = 0; k < Math.round(7 * area) + 2; k++) {
      const x = 8 + rng.int(size - 16), y = 8 + rng.int(size - 16);
      if (distStart(x, y) < 26) continue;
      cliffRing(x, y, 5 + rng.int(4), 2);
    }
  }
  function cliffRing(cx: number, cy: number, r: number, gaps: number) {
    const tiles: [number, number][] = [];
    const g0 = rng.int(360);
    for (let a = 0; a < 360; a += 3) {
      // Leave openings spread round the ring.
      let gap = false;
      for (let g = 0; g < gaps; g++) if (Math.abs(((a - g0 - (g * 360) / gaps) % 360 + 360) % 360) < 22) gap = true;
      if (gap) continue;
      const x = Math.round(cx + r * COS[a]), y = Math.round(cy + r * SIN[a]);
      if (!inb(x, y) || !isOpenLand(at(x, y))) continue;
      if (distStart(x, y) < START_R + 2) continue;
      terrain[at(x, y)] = Terrain.Mountain;
      tiles.push([x, y]);
    }
    if (tiles.length >= 3) { ridges.push(tiles); cliffs.push(tiles); }
  }

  // ------------------------------------------------------------------ rivers
  const riverMask = new Uint8Array(n);
  for (let r = 0; r < style.rivers; r++) carveRiver(r);
  function carveRiver(r: number) {
    // From one edge to the opposite one, winding through noise, steering clear of starts.
    const horizontal = ((rot + r) & 1) === 0;
    const pick = () => Math.round(size * (0.2 + rng.float() * 0.6));
    const a = horizontal ? [0, pick()] : [pick(), 0];
    const b = horizontal ? [size - 1, pick()] : [pick(), size - 1];
    const ns = opts.seed ^ (0x7711 + r * 131);
    const path = dial(size, at(a[0], a[1]), at(b[0], b[1]), (i) => {
      const x = i % size, y = (i / size) | 0;
      const d = distStart(x, y);
      if (d < START_R + 5) return -1;
      if (terrain[i] === Terrain.Mountain) return -1;
      return 1 + Math.floor(fbm(x / 9, y / 9, ns, 2) * 9) + (d < 22 ? 6 : 0);
    });
    if (!path) return;
    // The grid path runs in straight steps; resample and round it off (Chaikin) so it meanders.
    let pts: [number, number][] = [];
    for (let k = 0; k < path.length; k += 5) pts.push([path[k] % size, (path[k] / size) | 0]);
    pts.push([path[path.length - 1] % size, (path[path.length - 1] / size) | 0]);
    for (let pass = 0; pass < 3; pass++) {
      const out: [number, number][] = [pts[0]];
      for (let k = 0; k < pts.length - 1; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
        out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    const centre: number[] = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
      for (let t = 0; t < steps; t++) {
        const cx = ax + ((bx - ax) * t) / steps, cy = ay + ((by - ay) * t) / steps;
        const w = 1.15 + 0.35 * fbm(cx / 11, cy / 11, ns + 1, 2); // width varies along the river
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const x = Math.round(cx + dx), y = Math.round(cy + dy);
          if (!inb(x, y) || (x - cx) ** 2 + (y - cy) ** 2 > w * w) continue;
          const j = at(x, y);
          if (terrain[j] === Terrain.Mountain || distStart(x, y) < START_R + 3) continue;
          if (terrain[j] !== Terrain.DeepWater) terrain[j] = Terrain.Shallows;
          riverMask[j] = 1;
        }
        if (t === 0) centre.push(at(Math.round(cx), Math.round(cy)));
      }
    }
    // Fords at intervals along the river, across its whole width.
    for (let k = 14 + rng.int(8); k < centre.length - 10; k += 34 + rng.int(14)) ford(centre[k], 2);
  }
  /** Make the river tiles around `i` wadeable. */
  function ford(i: number, r: number) {
    const x = i % size, y = (i / size) | 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (!inb(x + dx, y + dy) || dx * dx + dy * dy > r * r) continue;
      const j = at(x + dx, y + dy);
      if (terrain[j] === Terrain.Shallows && (riverMask[j] || style.layout === 'straits')) terrain[j] = Terrain.Ford;
    }
  }
  if (style.layout === 'straits') {
    // Two fords across every strait.
    for (const f of [0.3, 0.7]) {
      for (const [x, y] of [[Math.round(size * f), Math.round(size / 2)], [Math.round(size / 2), Math.round(size * f)]]) {
        if (inb(x, y) && terrain[at(x, y)] === Terrain.Shallows) ford(at(x, y), 3);
        else ford(at(x, y), 4);
      }
    }
  }

  // ------------------------------------------------------------------ regions
  // Landmasses (fords join land), and each tile's home: the start it is nearest to.
  const land = (i: number) => isOpenLand(i) || terrain[i] === Terrain.Ford || terrain[i] === Terrain.Mountain;
  const mass = new Int32Array(n).fill(-1);
  const massSize: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mass[i] >= 0 || !land(i)) continue;
    const id = massSize.length;
    let count = 0;
    const stack = [i];
    mass[i] = id;
    while (stack.length) {
      const c = stack.pop()!;
      count++;
      const x = c % size, y = (c / size) | 0;
      for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
        if (m >= 0 && mass[m] < 0 && land(m)) { mass[m] = id; stack.push(m); }
      }
    }
    massSize.push(count);
  }
  const startMass = starts.map((s) => mass[at(s.x, s.y)]);
  const HOME_R = Math.max(18, Math.round(size * 0.2));
  /** Home region of a tile: a start index, or -1 for contested ground. */
  const home = (x: number, y: number): number => {
    const k = nearestStart(x, y);
    if (k < 0) return -1;
    const s = starts[k];
    const i = at(x, y);
    if (mass[i] >= 0 && mass[i] !== startMass[k] && startMass[k] >= 0) return -1;
    return Math.hypot(s.x - x, s.y - y) <= HOME_R ? k : -1;
  };
  const center = (x: number, y: number) => Math.hypot(x - size / 2, y - size / 2) <= size * 0.16;
  const mainland = (x: number, y: number) => {
    const i = at(x, y);
    if (mass[i] < 0) return false;
    if (style.layout === 'colonial') return !startMass.includes(mass[i]);
    if (style.layout === 'homeIslands') return !startMass.includes(mass[i]) && massSize[mass[i]] > size * 6;
    return home(x, y) < 0;
  };

  // ------------------------------------------------------------------ forests
  const fs = opts.seed ^ 0x0f0f;
  const groveThr = STEP(style.timber, [0.81, 0.76, 0.7, 0.64]);
  const water = waterDistance(size, terrain);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = at(x, y);
      const t = terrain[i];
      if (t !== Terrain.Grass && t !== Terrain.Steppe && t !== Terrain.Hill) continue;
      if (distStart(x, y) < START_R - 1) continue;
      let thr = groveThr;
      // Deserts grow trees only near water (oases and shores).
      if (climate === 'arid' && style.timber === 0 && water[i] > 5) continue;
      // Ranges in the middle, forest round the rim.
      if (style.layout === 'mountainCore') {
        const edge = Math.min(x, y, size - 1 - x, size - 1 - y) / (size * 0.5);
        thr += edge < 0.25 ? -0.12 : 0.06;
      }
      // Distant shores: a thin home shore, a lush far side.
      if (style.layout === 'colonial') thr += mainland(x, y) ? -0.06 : 0.05;
      if (fbm(x / 6, y / 6, fs, 3) > thr) forest[i] = 1;
    }
  }
  // Desert oases: small ponds ringed by palms, spread over the map.
  if (climate === 'arid' && style.timber === 0 && style.layout === 'open') {
    for (let k = 0, tries = 0; k < Math.round(8 * area) + P && tries < 400; tries++) {
      const x = 8 + rng.int(size - 16), y = 8 + rng.int(size - 16);
      if (distStart(x, y) < START_R + 6) continue;
      oasis(x, y);
      k++;
    }
  }
  function oasis(cx: number, cy: number) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (!inb(x, y)) continue;
      const d2 = dx * dx + dy * dy, i = at(x, y);
      // The pool itself is wadeable shallows: no dock fits in an oasis.
      if (d2 <= 2) { terrain[i] = Terrain.Ford; forest[i] = 0; }
      else if (d2 <= 13 && isOpenLand(i) && rng.int(3)) forest[i] = 1;
    }
  }

  // ------------------------------------------------------------------ deposits
  const spaced = (x: number, y: number, gap: number) => deposits.every((d) => Math.abs(d.x - x) + Math.abs(d.y - y) >= gap);
  /** A 3×3 patch of buildable open land around (x, y), cleared of trees. */
  const pad = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!inb(x + dx, y + dy)) return false;
      const i = at(x + dx, y + dy);
      if (!isOpenLand(i) || terrain[i] === Terrain.Beach) return false;
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) forest[at(x + dx, y + dy)] = 0;
    return true;
  };
  /** Next to a mountain: where ore lies. */
  const footOfMountain = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (inb(x + dx, y + dy) && terrain[at(x + dx, y + dy)] === Terrain.Mountain) return true;
    }
    return false;
  };
  /**
   * Pick a spot in `where` for a deposit: random tries first, then a scan, so
   * a region with room always gets its share.
   */
  const place = (kind: DepositKind, where: (x: number, y: number) => boolean, ok: (x: number, y: number) => boolean, gap: number): [number, number] | null => {
    const test = (x: number, y: number) => inb(x, y) && where(x, y) && spaced(x, y, gap) && ok(x, y);
    for (let t = 0; t < 600; t++) {
      const x = rng.int(size), y = rng.int(size);
      if (test(x, y)) { deposits.push({ kind, x, y }); return [x, y]; }
    }
    const x0 = rng.int(size), y0 = rng.int(size);
    for (let k = 0; k < n; k += 3) {
      const i = (y0 * size + x0 + k * 7919) % n;
      const x = i % size, y = (i / size) | 0;
      if (test(x, y)) { deposits.push({ kind, x, y }); return [x, y]; }
    }
    return null;
  };
  const atSea = (x: number, y: number) => {
    const i = at(x, y);
    return isWater(i) && !riverMask[i] && water[i] === 0 && shoreDistance(x, y) <= 7 && shoreDistance(x, y) >= 2;
  };
  const deepSea = (x: number, y: number) => terrain[at(x, y)] === Terrain.DeepWater && !riverMask[at(x, y)] && shoreDistance(x, y) >= 5;
  const shoreDist = landDistance(size, terrain);
  function shoreDistance(x: number, y: number) { return shoreDist[at(x, y)]; }

  // --- the start kit: identical offsets turned to face each slot, walked inward on coasts
  const oreKit = STEP(style.metal, [1, 2, 2, 3]) - (style.layout === 'colonial' ? 1 : 0);
  const woodKit = STEP(style.timber, [1, 2, 2, 3]);
  const ORE: [number, number][] = [[11, 3], [-4, 12], [-11, -5]];
  const OIL: [number, number][] = [[-9, -8], [8, -10]];
  const WOOD: [number, number][] = [[-12, -2], [3, -12], [13, 9]];
  const RARE: [number, number][] = [[2, 15], [-15, 6]];
  starts.forEach((s, idx) => {
    const r = (rot + idx) & 3;
    // The kit offset, walked inward; on a shore that points to sea, the same offset turned
    // a quarter at a time (in the same order for every player, so the kits stay alike).
    const inward = (ox: number, oy: number, fn: (x: number, y: number) => boolean) => {
      for (let turn = 0; turn < 4; turn++) {
        const [rx, ry] = rotOffset(ox, oy, r + turn);
        for (let step = 10; step >= 5; step--) {
          const x = s.x + Math.trunc((rx * step) / 10), y = s.y + Math.trunc((ry * step) / 10);
          if (fn(x, y)) return true;
        }
      }
      return false;
    };
    for (const [ox, oy] of ORE.slice(0, Math.max(1, oreKit))) {
      inward(ox, oy, (x, y) => {
        if (!spaced(x, y, 4) || !pad(x, y)) return false;
        deposits.push({ kind: DepositKind.Ore, x, y });
        // Its mountain: a short ridge just behind the deposit, away from the city.
        const [dx, dy] = [Math.sign(x - s.x), Math.sign(y - s.y)];
        addRidge(x + dx * 3, y + dy * 3, 4, START_R + 2);
        return true;
      });
    }
    for (const [ox, oy] of OIL.slice(0, style.startOil)) {
      inward(ox, oy, (x, y) => {
        if (!spaced(x, y, 4) || !pad(x, y)) return false;
        deposits.push({ kind: DepositKind.Oil, x, y });
        return true;
      });
    }
    for (const [ox, oy] of WOOD.slice(0, woodKit)) {
      const [rx, ry] = rotOffset(ox, oy, r);
      const big = style.timber >= 2 ? 3 : 2;
      for (let dy = -big + 1; dy <= big - 1; dy++) for (let dx = -big; dx <= big; dx++) {
        if (dx * dx + dy * dy > big * big - 1) continue;
        const x = s.x + rx + dx, y = s.y + ry + dy;
        if (inb(x, y) && isOpenLand(at(x, y)) && terrain[at(x, y)] !== Terrain.Beach) forest[at(x, y)] = 1;
      }
    }
    for (const [ox, oy] of RARE.slice(0, style.startRares)) {
      inward(ox, oy, (x, y) => {
        if (!spaced(x, y, 5) || !pad(x, y)) return false;
        deposits.push({ kind: rareKind(rng), x, y });
        return true;
      });
    }
  });

  // Keep starts reachable by land where the layout means them to be (fords over rivers and straits).
  const sharedLand = !['ownIslands', 'bigIslands', 'archipelago', 'halves', 'homeIslands', 'colonial'].includes(style.layout);
  if (sharedLand) connectStarts(size, terrain, forest, height, starts, riverMask, style.layout === 'straits');

  // Offshore oil in every player's home waters where a style keeps its oil at sea.
  const homeSeaOil = style.seaOil >= 1 ? 2 : style.seaOil >= 0.3 ? 1 : 0;
  starts.forEach((s, k) => {
    for (let j = 0; j < homeSeaOil; j++) {
      place(DepositKind.Oil, (x, y) => nearestStart(x, y) === k && Math.hypot(x - s.x, y - s.y) <= 26 && Math.hypot(x - s.x, y - s.y) >= START_R + 2, atSea, 8);
    }
  });

  // Fish next to every home shore, the same for each player.
  if (style.fish > 0) {
    starts.forEach((s) => {
      for (let k = 0; k < 2; k++) {
        place(DepositKind.Fish, (x, y) => nearestStart(x, y) === starts.indexOf(s) && Math.hypot(x - s.x, y - s.y) <= 40 && Math.hypot(x - s.x, y - s.y) >= START_R, atSea, 6);
      }
    });
  }

  // --- the shared pools, shared out by region
  const perPlayer = (base: [number, number, number, number], a: Amount) => Math.round(base[a] * P * area);
  const homeOf = (k: number) => (x: number, y: number) => home(x, y) === k && distStart(x, y) >= START_R + 3;
  const contested = (x: number, y: number) => home(x, y) < 0 && (mass[at(x, y)] >= 0);

  // Metal: ore at the foot of new ridges, evenly per home, the rest in contested ground.
  const extraOre = perPlayer([0.5, 1, 1.5, 2.5], style.metal);
  const oreZone = (k: number) => {
    if (style.layout === 'mountainCore') return (x: number, y: number) => footOfMountain(x, y) && distStart(x, y) > START_R + 6;
    if (style.richZone === 'mainland') return mainland;
    return k < P ? homeOf(k) : contested;
  };
  for (let k = 0; k < extraOre; k++) {
    const zone = oreZone(k % (P + 1));
    const spot = place(DepositKind.Ore, zone, (x, y) => (footOfMountain(x, y) || style.layout !== 'mountainCore') && pad(x, y), 9);
    if (spot && !footOfMountain(spot[0], spot[1])) addRidge(spot[0] + 2, spot[1] + 2, 4 + rng.int(4), START_R + 4);
  }
  // Mesa cliffs: metal along every cliff foot.
  if (style.layout === 'mesa') {
    for (const r of cliffs) {
      const [x, y] = r[(r.length / 2) | 0];
      place(DepositKind.Ore, (xx, yy) => Math.hypot(xx - x, yy - y) <= 4, (xx, yy) => pad(xx, yy), 6);
    }
  }

  // Oil: on land (in pairs in the desert) and offshore.
  const oilTotal = perPlayer([0.5, 1, 1.5, 2.5], style.oil);
  const seaOil = Math.round(oilTotal * style.seaOil);
  for (let k = 0; k < oilTotal - seaOil; k++) {
    const zone = style.richZone === 'mainland' ? mainland : k % (P + 1) < P ? homeOf(k % (P + 1)) : contested;
    const spot = place(DepositKind.Oil, zone, (x, y) => pad(x, y), 8);
    if (spot && style.oilPairs) place(DepositKind.Oil, (x, y) => Math.hypot(x - spot[0], y - spot[1]) <= 5, (x, y) => pad(x, y), 3);
  }
  for (let k = 0; k < seaOil; k++) {
    // Offshore fields shared between home waters, the rest in open sea.
    const near = k % (P + 1);
    const zone = near < P ? (x: number, y: number) => nearestStart(x, y) === near && distStart(x, y) < size * 0.4 : () => true;
    place(DepositKind.Oil, zone, atSea, 8);
  }

  // Rare resources, where the style keeps its riches.
  const rareTotal = perPlayer([1, 2, 3, 4.5], style.rares);
  const lakeShore = (x: number, y: number) => Math.hypot(x - size / 2, y - size / 2) <= size * 0.11 + 9;
  for (let k = 0; k < rareTotal; k++) {
    let zone: (x: number, y: number) => boolean;
    switch (style.richZone) {
      case 'lake': zone = lakeShore; break;
      case 'center': zone = k % 3 < 2 ? center : contested; break;
      case 'mainland': zone = mainland; break;
      case 'perLand': zone = k % (P + 1) < P ? homeOf(k % (P + 1)) : (x, y) => mass[at(x, y)] >= 0 && !startMass.includes(mass[at(x, y)]); break;
      default: zone = k % (P + 1) < P ? homeOf(k % (P + 1)) : contested;
    }
    place(rareKind(rng), zone, (x, y) => pad(x, y), 8);
  }

  // Fish and whales in open water; several to every lake on lake maps.
  if (style.fish > 0) {
    if (style.layout === 'lakes' || style.layout === 'lake') {
      const lakes = new Set<number>();
      const lakeOf = lakeIds(size, terrain, riverMask);
      for (let i = 0; i < n; i++) if (lakeOf[i] >= 0) lakes.add(lakeOf[i]);
      for (const l of lakes) {
        const per = style.layout === 'lake' ? 2 + style.fish : 3 + rng.int(3);
        for (let k = 0; k < per; k++) place(DepositKind.Fish, (x, y) => lakeOf[at(x, y)] === l, (x, y) => isWater(at(x, y)), 4);
        if (style.layout === 'lakes' && style.oil >= 2) place(DepositKind.Oil, (x, y) => lakeOf[at(x, y)] === l, (x, y) => isWater(at(x, y)) && shoreDistance(x, y) >= 2, 5);
      }
    } else {
      const fishTotal = perPlayer([0, 2, 4, 6], style.fish);
      for (let k = 0; k < fishTotal; k++) place(DepositKind.Fish, () => true, atSea, 7);
      const whales = Math.round(fishTotal / 3);
      for (let k = 0; k < whales; k++) place(DepositKind.Whale, () => true, deepSea, 10);
    }
  }

  // Ruins: away from the starts, toward the contested ground; clustered on the isthmus.
  const ruinTotal = Math.round(STEP(style.ruins, [0, 3, 6, 9]) * area * (P + 1) / 3 / (style.layout === 'isthmus' ? 3 : 1));
  for (let k = 0; k < ruinTotal; k++) {
    const zone = style.richZone === 'mainland' ? mainland : style.richZone === 'center' && k % 2 ? center : (x: number, y: number) => distStart(x, y) >= 16 && mass[at(x, y)] >= 0;
    const spot = place(DepositKind.Ruins, zone, (x, y) => isOpenLand(at(x, y)) && !forest[at(x, y)] && terrain[at(x, y)] !== Terrain.Beach, 10);
    if (spot && style.layout === 'isthmus') {
      for (let c = 0; c < 2; c++) place(DepositKind.Ruins, (x, y) => Math.hypot(x - spot[0], y - spot[1]) <= 4, (x, y) => isOpenLand(at(x, y)) && !forest[at(x, y)], 2);
    }
  }

  // ------------------------------------------------------------------ heights for drawing
  // Flat lands, as in RoN: land keeps only a gentle roll, mountains stay low ridges.
  for (let i = 0; i < n; i++) {
    const h = height[i];
    if (terrain[i] === Terrain.Shallows) { height[i] = Math.min(h, SEA_LEVEL - 5); continue; }
    if (terrain[i] === Terrain.DeepWater) { height[i] = Math.min(h, SEA_LEVEL - 9); continue; }
    if (terrain[i] === Terrain.Ford) { height[i] = SEA_LEVEL - 4; continue; } // just under the surface: wadeable
    if (h < SEA_LEVEL) { height[i] = SEA_LEVEL + 1; continue; }
    const rise = h - SEA_LEVEL;
    height[i] = terrain[i] === Terrain.Mountain ? SEA_LEVEL + 7 + Math.round(rise * 0.08) : SEA_LEVEL + 1 + Math.round(rise * 0.04);
  }

  return { size, seed: opts.seed, type: style.id, climate, height, terrain, forest, deposits, starts };
}

// ------------------------------------------------------------------ helpers

/** cos/sin of whole degrees, rounded to 1e-6 so every engine agrees. */
const COS: number[] = [], SIN: number[] = [];
for (let a = 0; a < 360; a++) {
  COS.push(Math.round(Math.cos((a * Math.PI) / 180) * 1e6) / 1e6);
  SIN.push(Math.round(Math.sin((a * Math.PI) / 180) * 1e6) / 1e6);
}

function pickClimate(style: MapStyle, rng: Rng): Climate {
  const total = style.climates.reduce((a, [, w]) => a + w, 0);
  let r = rng.int(total);
  for (const [c, w] of style.climates) { if (r < w) return c; r -= w; }
  return style.climates[0][0];
}

function rareKind(rng: Rng): DepositKind {
  return [DepositKind.Spices, DepositKind.Silk, DepositKind.Gems, DepositKind.Horses][rng.int(4)];
}

/** Start spots for a layout. */
function placeStarts(layout: Layout, players: number, rot: number, size: number, teams?: number[]): StartSpot[] {
  const p = Math.max(1, players);
  let slots: [number, number][];
  const spread = (k: number) => (p === 1 ? 0.5 : 0.16 + (k * 0.68) / (p - 1));
  switch (layout) {
    case 'colonial':
      slots = Array.from({ length: p }, (_, k) => [spread(k), 0.85]);
      break;
    case 'isthmus':
      slots = Array.from({ length: p }, (_, k) => [p === 1 ? 0.5 : 0.13 + (k * 0.74) / (p - 1), 0.5]);
      break;
    case 'halves': {
      // Allies on the same side of the channel.
      const order = Array.from({ length: p }, (_, k) => k).sort((a, b) => (teams?.[a] ?? a) - (teams?.[b] ?? b) || a - b);
      const left = order.slice(0, Math.ceil(p / 2)), right = order.slice(Math.ceil(p / 2));
      slots = new Array(p);
      left.forEach((k, j) => { slots[k] = [0.22, left.length === 1 ? 0.5 : 0.25 + (j * 0.5) / (left.length - 1)]; });
      right.forEach((k, j) => { slots[k] = [0.78, right.length === 1 ? 0.5 : 0.25 + (j * 0.5) / (right.length - 1)]; });
      break;
    }
    case 'straits': {
      const q: [number, number][] = [[0.25, 0.25], [0.75, 0.75], [0.75, 0.25], [0.25, 0.75]];
      slots = p === 2 ? [[0.25, 0.25], [0.75, 0.75]] : q.slice(0, p);
      break;
    }
    default: {
      const base = SLOT_LAYOUTS[Math.max(2, Math.min(4, p))].slice(0, p);
      // Edge starts where the middle is the prize.
      const push = layout === 'lakes' || layout === 'mountainCore' || layout === 'homeIslands' || layout === 'innerSea' ? 1.42 : 1;
      slots = base.map(([x, y]) => [clamp(0.5 + (x - 0.5) * push, 0.12, 0.88), clamp(0.5 + (y - 0.5) * push, 0.12, 0.88)]);
    }
  }
  return slots.map(([fx, fy]) => {
    const [rx, ry] = rotateSlot(fx, fy, rot);
    return { x: Math.floor(rx * size), y: Math.floor(ry * size) };
  });
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ramp = (v: number, a: number, b: number) => clamp((v - a) / (b - a), 0, 1);

/** Land/sea mask per tile: ~1.15 land, ~0.25 sea; noise then roughens the coast. */
function buildShape(layout: Layout, size: number, starts: StartSpot[], rot: number, rng: Rng): Float32Array {
  const n = size * size;
  const m = new Float32Array(n);
  const LAND = 1.15, SEA = 0.25;
  const c = size / 2;
  const blobs: [number, number, number][] = []; // extra islands / lakes: x, y, r
  const rand = (lo: number, hi: number) => lo + rng.float() * (hi - lo);
  const farFromStarts = (x: number, y: number, d: number) => starts.every((s) => Math.hypot(s.x - x, s.y - y) >= d);
  const scatter = (count: number, rLo: number, rHi: number, keep: number, box = 0.08) => {
    for (let k = 0, t = 0; k < count && t < 300; t++) {
      const x = size * rand(box, 1 - box), y = size * rand(box, 1 - box), r = size * rand(rLo, rHi);
      if (!farFromStarts(x, y, keep + r)) continue;
      if (blobs.some(([bx, by, br]) => Math.hypot(bx - x, by - y) < br + r + 4)) continue;
      blobs.push([x, y, r]);
      k++;
    }
  };
  if (layout === 'lakes') scatter(5 + rng.int(3), 0.045, 0.075, 18, 0.25);
  if (layout === 'archipelago') scatter(10 + rng.int(5), 0.035, 0.07, 14);
  if (layout === 'bigIslands' || layout === 'ownIslands') scatter(2, 0.06, 0.09, size * 0.26);
  if (layout === 'isthmus') scatter(8, 0.035, 0.06, 16);
  const blobAt = (x: number, y: number) => {
    let b = 0;
    for (const [bx, by, br] of blobs) b = Math.max(b, 1 - ramp(Math.hypot(x - bx, y - by), br * 0.7, br * 1.1));
    return b;
  };
  // Twin Isles with four players: neighbours share an island.
  const pairs = layout === 'bigIslands' && starts.length >= 4
    ? [[starts[0], starts[1]], [starts[2], starts[3]]] : null;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dc = Math.hypot(x - c, y - c) / size;
      let land: number;
      switch (layout) {
        case 'continent': land = 1 - ramp(dc, 0.36, 0.47); break;
        case 'lake': land = ramp(dc, 0.1, 0.13); break;
        case 'lakes': land = 1 - blobAt(x, y); break;
        case 'innerSea': land = Math.max(ramp(dc, 0.28, 0.32), 1 - ramp(dc, 0.07, 0.1)); break;
        case 'ownIslands': {
          const d = starts.map((s) => Math.hypot(s.x - x, s.y - y) / size).sort((a, b) => a - b);
          const gap = (d[1] ?? 1) - d[0];
          // Own landmasses round a wide open sea in the middle.
          land = Math.max(Math.min(1 - ramp(d[0], 0.24, 0.3), ramp(gap, 0.05, 0.09), ramp(dc, 0.13, 0.2)), blobAt(x, y));
          break;
        }
        case 'bigIslands': {
          let best = 0;
          if (pairs) {
            for (const [a, b] of pairs) {
              // Distance to the segment between the pair: a long island holding both.
              const vx = b.x - a.x, vy = b.y - a.y, len2 = vx * vx + vy * vy;
              const t = clamp(((x - a.x) * vx + (y - a.y) * vy) / len2, 0, 1);
              const d = Math.hypot(a.x + vx * t - x, a.y + vy * t - y) / size;
              best = Math.max(best, 1 - ramp(d, 0.14, 0.19));
            }
          } else {
            for (const s of starts) best = Math.max(best, 1 - ramp(Math.hypot(s.x - x, s.y - y) / size, 0.19, 0.24));
          }
          land = Math.max(best, blobAt(x, y));
          break;
        }
        case 'archipelago': {
          let best = 0;
          for (const s of starts) best = Math.max(best, 1 - ramp(Math.hypot(s.x - x, s.y - y) / size, 0.1, 0.13));
          land = Math.max(best, blobAt(x, y));
          break;
        }
        case 'halves': {
          const [rx] = rotateSlot(x / size, y / size, (4 - rot) & 3);
          land = ramp(Math.abs(rx - 0.5), 0.05, 0.08);
          break;
        }
        case 'colonial': {
          const [, ry] = rotateSlot(x / size, y / size, (4 - rot) & 3);
          land = 1 - (ramp(ry, 0.56, 0.6) * (1 - ramp(ry, 0.68, 0.72)));
          break;
        }
        case 'homeIslands': {
          let best = 1 - ramp(dc, 0.2, 0.24);
          for (const s of starts) best = Math.max(best, 1 - ramp(Math.hypot(s.x - x, s.y - y) / size, 0.07, 0.1));
          land = best;
          break;
        }
        case 'straits': {
          const dx = Math.abs(x - c), dy = Math.abs(y - c);
          land = Math.min(ramp(dx, 1.5, 3), starts.length > 2 ? ramp(dy, 1.5, 3) : 1);
          break;
        }
        case 'isthmus': {
          const [, ry] = rotateSlot(x / size, y / size, (4 - rot) & 3);
          land = Math.max(1 - ramp(Math.abs(ry - 0.5), 0.14, 0.18), blobAt(x, y));
          break;
        }
        default: land = 1;
      }
      m[y * size + x] = SEA + (LAND - SEA) * land;
    }
  }
  return m;
}

/** Tiles to the nearest water (0 on water), by breadth-first search. */
function waterDistance(size: number, terrain: Uint8Array): Int32Array {
  const isWater = (t: number) => t === Terrain.DeepWater || t === Terrain.Shallows;
  return bfs(size, (i) => isWater(terrain[i]));
}

/** Tiles to the nearest land (0 on land). */
function landDistance(size: number, terrain: Uint8Array): Int32Array {
  return bfs(size, (i) => terrain[i] !== Terrain.DeepWater && terrain[i] !== Terrain.Shallows);
}

function bfs(size: number, seed: (i: number) => boolean): Int32Array {
  const n = size * size;
  const d = new Int32Array(n).fill(0x3fffffff);
  const q = new Int32Array(n);
  let h = 0, t = 0;
  for (let i = 0; i < n; i++) if (seed(i)) { d[i] = 0; q[t++] = i; }
  while (h < t) {
    const c = q[h++], x = c % size, y = (c / size) | 0;
    for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
      if (m >= 0 && d[m] > d[c] + 1) { d[m] = d[c] + 1; q[t++] = m; }
    }
  }
  return d;
}

/** Lake id per tile (inland water that is not river), -1 elsewhere. */
function lakeIds(size: number, terrain: Uint8Array, river: Uint8Array): Int32Array {
  const n = size * size;
  const id = new Int32Array(n).fill(-1);
  const water = (i: number) => (terrain[i] === Terrain.DeepWater || terrain[i] === Terrain.Shallows) && !river[i];
  let next = 0;
  for (let i = 0; i < n; i++) {
    if (id[i] >= 0 || !water(i)) continue;
    const stack = [i];
    const tiles: number[] = [];
    id[i] = next;
    let edge = false;
    while (stack.length) {
      const c = stack.pop()!;
      tiles.push(c);
      const x = c % size, y = (c / size) | 0;
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) edge = true;
      for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
        if (m >= 0 && id[m] < 0 && water(m)) { id[m] = next; stack.push(m); }
      }
    }
    // Small ponds (oases) and the open sea are not lakes.
    if (edge || tiles.length < 20) for (const t of tiles) id[t] = -1;
    else next++;
  }
  return id;
}

/** Cheapest path from src to goal over small integer weights (Dial's algorithm); -1 = impassable. */
function dial(size: number, src: number, goal: number, cost: (i: number) => number): number[] | null {
  const n = size * size;
  const MAXW = 16;
  const dist = new Int32Array(n).fill(0x7fffffff);
  const prev = new Int32Array(n).fill(-1);
  const buckets: number[][] = Array.from({ length: MAXW + 1 }, () => []);
  dist[src] = 0;
  buckets[0].push(src);
  let d = 0, pending = 1;
  while (pending > 0) {
    const b = buckets[d % (MAXW + 1)];
    if (!b.length) { d++; continue; }
    const c = b.pop()!;
    pending--;
    if (dist[c] !== d) continue;
    if (c === goal) break;
    const x = c % size, y = (c / size) | 0;
    for (const m of [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1]) {
      if (m < 0) continue;
      const w = Math.min(MAXW, cost(m));
      if (w < 0) continue;
      if (d + w < dist[m]) {
        dist[m] = d + w;
        prev[m] = c;
        buckets[(d + w) % (MAXW + 1)].push(m);
        pending++;
      }
    }
  }
  if (dist[goal] === 0x7fffffff) return null;
  const path: number[] = [];
  for (let c = goal; c !== -1; c = prev[c]) path.push(c);
  return path.reverse();
}

/**
 * For each start, find the cheapest land route to start 0 and open it up:
 * clear forest, lower mountain passes, and wade rivers and straits at a ford.
 * Deep water is never crossed.
 */
function connectStarts(size: number, terrain: Uint8Array, forest: Uint8Array, height: Uint8Array, starts: StartSpot[], river: Uint8Array, straits: boolean) {
  const cost = (i: number) => {
    const t = terrain[i];
    if (t === Terrain.DeepWater) return -1;
    if (t === Terrain.Shallows) return river[i] || straits ? 3 : 5;
    if (t === Terrain.Mountain) return 4;
    return forest[i] ? 1 : 0;
  };
  const goal = starts[0].y * size + starts[0].x;
  for (let k = 1; k < starts.length; k++) {
    const path = dial(size, starts[k].y * size + starts[k].x, goal, cost);
    if (!path) continue;
    for (const c of path) {
      const x = c % size, y = (c / size) | 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx >= size || yy >= size) continue;
        const i = yy * size + xx;
        forest[i] = 0;
        if (terrain[i] === Terrain.Mountain) { terrain[i] = Terrain.Hill; if (height[i] > 185) height[i] = 185; }
        if (terrain[i] === Terrain.Shallows) {
          if (river[i] || straits) terrain[i] = Terrain.Ford;
          else { terrain[i] = Terrain.Beach; height[i] = SEA_LEVEL + 1; }
        }
      }
    }
  }
}
