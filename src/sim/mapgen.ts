import { DepositKind, MAP_TILES, MapSize, MapType, SEA_LEVEL, Terrain } from '../data/terrain';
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
  type: MapType;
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
  type: MapType;
  players: number;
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
  // 90-degree rotations and mirror only: exact.
  switch (rot & 3) {
    case 0: return [fx, fy];
    case 1: return [1 - fy, fx];
    case 2: return [1 - fx, 1 - fy];
    default: return [fy, 1 - fx];
  }
}

export function generateMap(opts: MapOptions): MapData {
  const size = MAP_TILES[opts.size];
  const n = size * size;
  const rng = new Rng(opts.seed);
  const height = new Uint8Array(n);
  const terrain = new Uint8Array(n);
  const forest = new Uint8Array(n);
  const deposits: Deposit[] = [];

  // --- start spots
  const layout = SLOT_LAYOUTS[Math.max(2, Math.min(4, opts.players))];
  const rot = rng.int(4);
  const starts: StartSpot[] = layout.slice(0, opts.players).map(([fx, fy]) => {
    const [rx, ry] = rotateSlot(fx, fy, rot);
    return { x: Math.floor(rx * size), y: Math.floor(ry * size) };
  });

  // --- height field
  const hs = opts.seed ^ 0x5a17;
  const half = size / 2;
  const highlands = opts.type === 'highlands';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / 24;
      const ny = y / 24;
      let v = fbm(nx, ny, hs, 5); // ~0.2..0.8
      let mask = 1;
      if (opts.type === 'continental' || highlands) {
        const dx = (x - half) / half;
        const dy = (y - half) / half;
        const d2 = dx * dx + dy * dy; // 0 center, 2 corners
        mask = 1.25 - d2 * 0.75;
      } else if (opts.type === 'islands') {
        let best = 1e9;
        for (const s of starts) {
          const dx = (x - s.x) / (size * 0.2);
          const dy = (y - s.y) / (size * 0.2);
          const d2 = dx * dx + dy * dy;
          if (d2 < best) best = d2;
        }
        mask = 1.15 - best * 0.55;
      } else if (opts.type === 'coastal') {
        // Sea along one edge, chosen by the start rotation.
        const t = (rot & 1) === 0 ? y / size : x / size;
        mask = 0.55 + (rot & 2 ? 1 - t : t) * 0.9;
      }
      if (highlands) v = v * 1.25 + 0.05;
      let h = v * 200 * mask - 10;
      if (h < 0) h = 0;
      if (h > 255) h = 255;
      height[y * size + x] = h | 0;
    }
  }

  // --- flatten fair start areas
  const START_R = 9;
  for (const s of starts) {
    for (let dy = -START_R - 4; dy <= START_R + 4; dy++) {
      for (let dx = -START_R - 4; dx <= START_R + 4; dx++) {
        const x = s.x + dx;
        const y = s.y + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d2 = dx * dx + dy * dy;
        const inner = START_R * START_R;
        const outer = (START_R + 4) * (START_R + 4);
        if (d2 > outer) continue;
        const i = y * size + x;
        const target = 92;
        const t = d2 <= inner ? 1 : 1 - (d2 - inner) / (outer - inner);
        height[i] = (height[i] + (target - height[i]) * t) | 0;
      }
    }
  }

  // --- classify terrain
  const ms = opts.seed ^ 0x3c3c;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const h = height[i];
      let t: Terrain;
      if (h < SEA_LEVEL - 12) t = Terrain.DeepWater;
      else if (h < SEA_LEVEL) t = Terrain.Shallows;
      else if (h < SEA_LEVEL + 4) t = Terrain.Beach;
      else if (h >= 190) t = Terrain.Mountain;
      else if (h >= 140) t = Terrain.Hill;
      else t = fbm(x / 18, y / 18, ms, 3) > 0.56 ? Terrain.Steppe : Terrain.Grass;
      terrain[i] = t;
    }
  }

  const nearStart = (x: number, y: number, r: number) =>
    starts.some((s) => (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y) <= r * r);

  // --- forests (noise clumps)
  const fs = opts.seed ^ 0x0f0f;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const t = terrain[i];
      if (t !== Terrain.Grass && t !== Terrain.Steppe && t !== Terrain.Hill) continue;
      if (nearStart(x, y, START_R - 1)) continue;
      // Groves, as in RoN: scattered groups of trees rather than wide woodland.
      const f = fbm(x / 6, y / 6, fs, 3);
      const thr = t === Terrain.Steppe ? 0.74 : 0.68;
      if (f > thr) forest[i] = 1;
    }
  }

  const isLand = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return false;
    const t = terrain[y * size + x];
    return t === Terrain.Grass || t === Terrain.Steppe || t === Terrain.Hill || t === Terrain.Beach;
  };

  /** A 2×2 block of buildable land with (x, y) as one corner, cleared of trees. */
  const clearPad = (x: number, y: number): boolean => {
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, -1], [1, -1], [-1, 1]]) {
      if (!isLand(x + dx, y + dy) || terrain[(y + dy) * size + x + dx] === Terrain.Beach) return false;
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) forest[(y + dy) * size + x + dx] = 0;
    return true;
  };

  // --- guaranteed fair resources per start (same offsets, rotated per slot)
  const fairOre: [number, number][] = [[11, 3], [-4, 12]];
  const fairOil: [number, number][] = [[-9, -8]];
  const fairWood: [number, number][] = [[-12, -2], [3, -12]];
  starts.forEach((s, idx) => {
    const r = (rot + idx) & 3;
    for (const [ox, oy] of fairOre) {
      const [rx, ry] = rotOffset(ox, oy, r);
      // Walk inward toward the city until we hit land (coasts, islands).
      for (let step = 10; step >= 6; step--) {
        const x = s.x + Math.trunc((rx * step) / 10);
        const y = s.y + Math.trunc((ry * step) / 10);
        if (!clearPad(x, y)) continue;
        deposits.push({ kind: DepositKind.Ore, x, y });
        break;
      }
    }
    for (const [ox, oy] of fairOil) {
      const [rx, ry] = rotOffset(ox, oy, r);
      for (let step = 10; step >= 6; step--) {
        const x = s.x + Math.trunc((rx * step) / 10);
        const y = s.y + Math.trunc((ry * step) / 10);
        if (deposits.some((d) => Math.abs(d.x - x) + Math.abs(d.y - y) < 4) || !clearPad(x, y)) continue;
        deposits.push({ kind: DepositKind.Oil, x, y });
        break;
      }
    }
    for (const [ox, oy] of fairWood) {
      const [rx, ry] = rotOffset(ox, oy, r);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy > 8) continue;
          const x = s.x + rx + dx;
          const y = s.y + ry + dy;
          if (isLand(x, y)) forest[y * size + x] = 1;
        }
      }
    }
  });

  // --- make sure forests never wall a start off from the others
  if (opts.type !== 'islands') connectStarts(size, terrain, forest, height, starts);

  // --- extra ore on hills and rare resources across the map
  const extra = Math.floor(size / 10);
  for (let k = 0, tries = 0; k < extra && tries < 2000; tries++) {
    const x = rng.int(size);
    const y = rng.int(size);
    if (!isLand(x, y) || nearStart(x, y, START_R + 6)) continue;
    const i = y * size + x;
    if (forest[i]) continue;
    if (deposits.some((d) => Math.abs(d.x - x) + Math.abs(d.y - y) < 8)) continue;
    const roll = rng.int(6);
    const kind = roll < 2
      ? [DepositKind.Spices, DepositKind.Silk, DepositKind.Gems, DepositKind.Horses][rng.int(4)]
      : roll < 4 ? DepositKind.Ore : DepositKind.Oil;
    deposits.push({ kind, x, y });
    k++;
  }

  // --- flat lands, as in RoN: land keeps only a gentle roll (hills still read in colour),
  // mountains stay as low ridges; the sea floor is unchanged. (Heights are only drawn.)
  for (let i = 0; i < n; i++) {
    const h = height[i];
    // Water that ships may sail must lie visibly under the water surface, so the drawn
    // shoreline is exactly where navigable water ends.
    if (terrain[i] === Terrain.Shallows) { height[i] = Math.min(h, SEA_LEVEL - 5); continue; }
    if (terrain[i] === Terrain.DeepWater) { height[i] = Math.min(h, SEA_LEVEL - 9); continue; }
    if (h < SEA_LEVEL) { height[i] = SEA_LEVEL + 1; continue; } // low land (beach) stays above water
    const rise = h - SEA_LEVEL;
    height[i] = terrain[i] === Terrain.Mountain ? SEA_LEVEL + 8 + Math.round(rise * 0.3) : SEA_LEVEL + 1 + Math.round(rise * 0.06);
  }

  return { size, seed: opts.seed, type: opts.type, height, terrain, forest, deposits, starts };
}

function rotOffset(x: number, y: number, r: number): [number, number] {
  switch (r & 3) {
    case 0: return [x, y];
    case 1: return [-y, x];
    case 2: return [-x, -y];
    default: return [y, -x];
  }
}

/**
 * For each start, find the cheapest land route to start 0 (Dial's algorithm)
 * and open it up: clear forest, lower mountain passes to hills and fill
 * shallow fords. Deep water is never crossed, so on island maps players
 * still need ships. Islands maps skip this entirely.
 */
function connectStarts(size: number, terrain: Uint8Array, forest: Uint8Array, height: Uint8Array, starts: StartSpot[]) {
  const cost = (i: number) => {
    const t = terrain[i];
    if (t === Terrain.DeepWater) return -1;
    if (t === Terrain.Shallows) return 4;
    if (t === Terrain.Mountain) return 3;
    return forest[i] ? 1 : 0;
  };
  const goal = starts[0].y * size + starts[0].x;
  const n = size * size;
  const MAXW = 5;
  for (let k = 1; k < starts.length; k++) {
    const src = starts[k].y * size + starts[k].x;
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
      const nb = [x > 0 ? c - 1 : -1, x < size - 1 ? c + 1 : -1, y > 0 ? c - size : -1, y < size - 1 ? c + size : -1];
      for (const m of nb) {
        if (m < 0) continue;
        const w = cost(m);
        if (w < 0) continue;
        if (d + w < dist[m]) {
          dist[m] = d + w;
          prev[m] = c;
          buckets[(d + w) % (MAXW + 1)].push(m);
          pending++;
        }
      }
    }
    if (dist[goal] === 0x7fffffff || dist[goal] === 0) continue;
    for (let c = goal; c !== -1; c = prev[c]) {
      const x = c % size, y = (c / size) | 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx >= size || yy >= size) continue;
        const i = yy * size + xx;
        forest[i] = 0;
        if (terrain[i] === Terrain.Mountain) { terrain[i] = Terrain.Hill; if (height[i] > 185) height[i] = 185; }
        if (terrain[i] === Terrain.Shallows || terrain[i] === Terrain.DeepWater) { terrain[i] = Terrain.Beach; height[i] = SEA_LEVEL + 1; }
      }
    }
  }
}
