import { EntityKind as K } from '../data/entities';
import { SEA_LEVEL, Terrain } from '../data/terrain';
import type { MapData } from '../sim/mapgen';
import { fbm } from '../sim/noise';
import { hash2 } from '../sim/rng';

/** Origin of the menu's coastal plain. All the choreography uses local tile coordinates. */
export const X = 93, Z = 114;
/** Song of the Forge tempo, in seconds per beat. */
export const BEAT = 60 / 85;
/** Beats when the armies enter and leave. */
export const BATTLE_START = 24, BATTLE_END = 40;
/** Beat where the twilight drift takes over. */
export const SETTLE = 68;

/** Smooth progression between two beats, with no motion outside that interval. */
export function ramp(b: number, from: number, to: number) {
  const u = Math.min(1, Math.max(0, (b - from) / (to - from)));
  return u * u * (3 - u * 2);
}

/** Landmark changes are timed to the score. The final city stays on screen. */
export function ageAt(b: number) {
  return b < 8 ? 0 : b < 16 ? 1 : b < 42 ? 2 : b < 50 ? 5 : b < 58 ? 6 : 7;
}

/** The same city stays in shot. Only the view direction and the light change substantially. */
export function valleyView(b: number) {
  const rise = ramp(b, 0, 24);
  const battle = ramp(b, 17, 30) - ramp(b, 38, 51);
  const settle = ramp(b, 41, SETTLE);
  const orbit = (b - SETTLE) * Math.PI / 80;
  const drift = settle * (1 - Math.cos(orbit));
  return {
    age: ageAt(b),
    x: -4 + 4 * rise + 2 * settle,
    z: 1 - rise + 10 * battle + 4 * settle,
    angle: .39 - .49 * ramp(b, 0, 34) - .25 * ramp(b, 34, SETTLE) + .24 * drift,
    pitch: 29 + 6 * rise + 6 * battle - 3 * settle + 2 * drift,
    distance: 95 + 6 * (1 - rise) + 6 * settle + 2 * drift,
    night: ramp(b, 57, SETTLE) * (.96 - .46 * (1 - Math.cos(orbit * 2))),
  };
}

/** Planned lots, in order of construction. The southern district grows over the old battlefield. */
export const LOTS: [K, number, number, number][] = [
  [K.City, -6, -5, -3], [K.Farm, -10.5, .5, -2], [K.Farm, -6.5, .5, -2],
  [K.WoodCamp, -12, -6, -2], [K.Barracks, -.5, -4.5, -2], [K.Market, -5.5, -10.5, -2],
  [K.Farm, -14.5, .5, 1], [K.Mine, -13, -11, 2], [K.Stable, -.5, .5, 3],
  [K.Farm, -18.5, -3.5, 4], [K.Library, -.5, -10.5, 5], [K.Market, 4.5, -4.5, 7],
  [K.City, 10, -5, 8], [K.Barracks, 4.5, .5, 9], [K.Farm, 10.5, .5, 10],
  [K.Market, 10.5, -10.5, 10], [K.Farm, 14.5, .5, 11], [K.Library, 15.5, -5.5, 12],
  [K.City, -19, -10, 12], [K.Market, -24.5, -9.5, 13], [K.Farm, -23.5, -4.5, 14],
  [K.Colossus, 16, -12, 14], [K.SiegeWorks, -11.5, -15.5, 15],
  [K.GreatLibrary, 5, -12, 16], [K.Barracks, -19.5, -15.5, 17],
  [K.Library, -24.5, -15.5, 18], [K.Farm, -22.5, .5, 19],
  [K.Farm, -26.5, .5, 20], [K.WoodCamp, -29, -6, 21],
  [K.Factory, -12.5, 7.5, 42], [K.Factory, -17.5, 7.5, 43],
  [K.City, -9, 14, 44], [K.OilWell, -22, 7, 44], [K.Factory, -18.5, 13.5, 45],
  [K.Market, -4.5, 7.5, 45], [K.Factory, -.5, 13.5, 46], [K.Market, -3.5, 18.5, 47],
  [K.Library, -10.5, 20.5, 48], [K.Barracks, 1.5, 7.5, 48],
  [K.City, 9, 10, 49], [K.Factory, 14.5, 7.5, 50], [K.Market, 14.5, 12.5, 50],
  [K.Library, 7.5, 16.5, 51], [K.Market, 12.5, 17.5, 52], [K.Airbase, -19.5, 19.5, 53],
  [K.Barracks, 1.5, 20.5, 54], [K.Market, 17.5, 17.5, 55], [K.Factory, -24.5, 13.5, 56],
  [K.City, 9, 23, 57], [K.Library, 15.5, 23.5, 58], [K.Market, -25.5, 19.5, 59],
  [K.Factory, -16.5, 25.5, 60], [K.Market, -10.5, 25.5, 61], [K.Farm, -3.5, 25.5, 62],
];

/** One private heightfield for the film. The river meets the sea behind the acropolis. */
export function valleyMap(): MapData {
  const size = 200;
  const height = new Uint8Array(size * size), terrain = new Uint8Array(size * size), forest = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = i - X, z = j - Z, index = j * size + i;
    const detail = fbm(i / 9, j / 9, 805, 4);
    const ridge = fbm(i / 26, j / 26, 518, 5);
    const shore = 24 + 3.2 * Math.sin(z * .25) + 2 * detail - x;
    const river = Math.abs(z + 26 + 4.4 * Math.sin((x + 26) * .12) + .14 * Math.max(0, -x - 20));
    // A rocky headland carries the two monuments above the estuary.
    const quay = 1 - ramp(Math.hypot(x - 12, z + 10), 7, 13);
    const bank = Math.min(shore, river - 2.5 - ramp(x, -14, 24) * 6 + detail + 4 * quay);
    const mountain = Math.max(ramp(-z, 28, 56), ramp(-x, 30, 52), ramp(z, 29, 62));
    const peaks = Math.pow(Math.max(0, 1 - 2.5 * Math.abs(ridge - .57)), 1.6);
    const lift = mountain * (26 + 152 * peaks + detail * 24);
    const slope = 13 + 8 * detail + lift;
    const land = Math.min(slope, bank * (5.2 + 16 * mountain));
    const islands = 6 - Math.hypot(x - 52, z + 16) + detail * 5;
    const delta = Math.max(land, islands * 6, (5 - Math.hypot(x - 48, z - 34) + detail * 4) * 5);
    height[index] = Math.max(20, Math.min(255, Math.round(SEA_LEVEL + delta)));
    terrain[index] = delta < -8 ? Terrain.DeepWater : delta < 0 ? Terrain.Shallows : delta < 6 ? Terrain.Beach
      : delta > 142 && detail > .48 ? Terrain.Mountain : delta > 37 ? Terrain.Hill : detail < .34 ? Terrain.Steppe : Terrain.Grass;
    // Keep the meadow open for the armies. Groves in the north are cleared as the town grows.
    const meadow = z >= 2 && z < 27 && x >= -22 && x <= 19;
    const town = x > -31 && x < 20 && z > -18 && z < 28;
    const trees = detail + hash2(i, j, 23) * .26;
    if (!meadow && delta > 8 && delta < 137 && trees > (town ? .82 : .56)) forest[index] = 1;
  }
  return { size, seed: 805, type: 'lycian-coast', climate: 'temperate', height, terrain, forest, deposits: [], starts: [] };
}
