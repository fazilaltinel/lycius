import { DepositKind, TERRAIN, Terrain } from '../data/terrain';
import { ENTITY_DEFS, EntityKind, FARM_RANGE, FARMS_PER_CITY, FOREST_RANGE, PLATFORM_RANGE } from '../data/entities';
import { FP } from './fixed';
import { MapData } from './mapgen';

/** What placement needs to know. Implemented by the sim and by the client (from snapshots). */
export interface PlacementContext {
  map: MapData;
  /** Tile covered by any building footprint (walkable ones included). */
  occupied(tx: number, ty: number): boolean;
  territoryOwner(tx: number, ty: number): number;
  /** Buildings with kind, owner and tile-space center. */
  buildings(): { kind: number; owner: number; x: number; y: number }[];
}

const sq = (v: number) => v * v;
/** Minimum distance between city centers, in tiles. */
export const CITY_SPACING = 11;

export interface PlacementResult {
  ok: boolean;
  reason?: string;
}

/** Snap a fixed-point point to a legal building anchor (odd footprints on tile centers, even on corners). */
export function snapBuilding(kind: EntityKind, x: number, y: number): [number, number] {
  const fp = ENTITY_DEFS[kind].footprint;
  if (fp % 2 === 1) return [Math.floor(x / FP) * FP + FP / 2, Math.floor(y / FP) * FP + FP / 2];
  return [Math.round(x / FP) * FP, Math.round(y / FP) * FP];
}

/** Inclusive tile rectangle of a footprint anchored at fixed-point (x, y). */
export function footprintRect(kind: EntityKind, x: number, y: number): [number, number, number, number] {
  const fp = ENTITY_DEFS[kind].footprint;
  const tx0 = Math.floor(x / FP) - (fp >> 1);
  const ty0 = Math.floor(y / FP) - (fp >> 1);
  return [tx0, ty0, tx0 + fp - 1, ty0 + fp - 1];
}

export function checkPlacement(ctx: PlacementContext, player: number, kind: EntityKind, x: number, y: number): PlacementResult {
  const def = ENTITY_DEFS[kind];
  const m = ctx.map;
  const [x0, y0, x1, y1] = footprintRect(kind, x, y);
  let coversOre = false;
  let coversOil = false;
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (tx < 0 || ty < 0 || tx >= m.size || ty >= m.size) return { ok: false, reason: 'Outside the map' };
      const i = ty * m.size + tx;
      const t = m.terrain[i] as Terrain;
      if (def.placement === 'onSeaOil') {
        // Out at sea: open water only; borders do not reach the open sea.
        if (!TERRAIN[t].navalPassable) return { ok: false, reason: 'Oil platforms stand in open water' };
        if (ctx.occupied(tx, ty)) return { ok: false, reason: 'Blocked by a building' };
        continue;
      }
      if (!TERRAIN[t].buildable) return { ok: false, reason: 'Cannot build on this terrain' };
      if (m.forest[i]) return { ok: false, reason: 'Blocked by forest' };
      if (ctx.occupied(tx, ty)) return { ok: false, reason: 'Blocked by a building' };
      const owner = ctx.territoryOwner(tx, ty);
      // Cities may also be founded on unclaimed land (colonizing, as in RoN): never inside a rival's borders.
      if (owner !== player && !(kind === EntityKind.City && owner < 0)) {
        return { ok: false, reason: owner >= 0 ? "Inside another nation's borders" : kind === EntityKind.City ? 'Must be on your land or unclaimed land' : 'Must be inside your borders' };
      }
    }
  }
  for (const d of m.deposits) {
    if (d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1) {
      if (d.kind === DepositKind.Ore) coversOre = true;
      else if (d.kind === DepositKind.Oil) coversOil = true;
      else return { ok: false, reason: 'Blocked by a rare resource' };
    }
  }
  if (coversOre && def.placement !== 'onOre') return { ok: false, reason: 'Ore deposits are for mines' };
  if (coversOil && def.placement !== 'onOil' && def.placement !== 'onSeaOil') return { ok: false, reason: 'Oil deposits are for oil wells' };

  const cx = x / FP, cy = y / FP;
  switch (def.placement) {
    case 'nearCity': {
      const all = ctx.buildings();
      const cities = all.filter((b) => b.kind === EntityKind.City && b.owner === player);
      let near: (typeof cities)[number] | null = null;
      let best = Infinity;
      for (const c of cities) {
        const d = sq(c.x - cx) + sq(c.y - cy);
        if (d <= FARM_RANGE * FARM_RANGE && d < best) { best = d; near = c; }
      }
      if (!near) return { ok: false, reason: `Farms must be within ${FARM_RANGE} tiles of your city` };
      // Each farm belongs to its nearest city.
      const farms = all.filter((b) => b.kind === EntityKind.Farm && b.owner === player).filter((f) => {
        let bc = null, bd = Infinity;
        for (const c of cities) {
          const d = sq(c.x - f.x) + sq(c.y - f.y);
          if (d < bd) { bd = d; bc = c; }
        }
        return bc === near;
      });
      if (farms.length >= FARMS_PER_CITY) return { ok: false, reason: `This city already has ${FARMS_PER_CITY} farms` };
      break;
    }
    case 'nearForest': {
      let found = false;
      const r = FOREST_RANGE;
      for (let dy = -r; dy <= r && !found; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const tx = Math.floor(cx) + dx, ty = Math.floor(cy) + dy;
          if (tx < 0 || ty < 0 || tx >= m.size || ty >= m.size) continue;
          if (m.forest[ty * m.size + tx] && dx * dx + dy * dy <= r * r) { found = true; break; }
        }
      }
      if (!found) return { ok: false, reason: `Needs a forest within ${FOREST_RANGE} tiles` };
      break;
    }
    case 'onOre':
      if (!coversOre) return { ok: false, reason: 'Must be built on an ore deposit' };
      break;
    case 'coast': {
      let water = 0;
      for (let ty = y0 - 1; ty <= y1 + 1; ty++) {
        for (let tx = x0 - 1; tx <= x1 + 1; tx++) {
          if (tx >= x0 && tx <= x1 && ty >= y0 && ty <= y1) continue;
          if (tx < 0 || ty < 0 || tx >= m.size || ty >= m.size) continue;
          if (TERRAIN[m.terrain[ty * m.size + tx] as Terrain].navalPassable) water++;
        }
      }
      if (water < 3) return { ok: false, reason: 'Docks must touch the water' };
      break;
    }
    case 'onSeaOil': {
      if (!coversOil) return { ok: false, reason: 'Must be built over an offshore oil field' };
      const docks = ctx.buildings().filter((b) => b.kind === EntityKind.Dock && b.owner === player);
      if (!docks.some((d) => sq(d.x - cx) + sq(d.y - cy) <= PLATFORM_RANGE * PLATFORM_RANGE)) {
        return { ok: false, reason: `Needs one of your docks within ${PLATFORM_RANGE} tiles` };
      }
      break;
    }
    case 'onOil':
      if (!coversOil) return { ok: false, reason: 'Must be built on an oil deposit' };
      break;
    case 'territory':
      if (kind === EntityKind.City) {
        const cities = ctx.buildings().filter((b) => b.kind === EntityKind.City);
        for (const c of cities) {
          if (sq(c.x - cx) + sq(c.y - cy) < CITY_SPACING * CITY_SPACING) return { ok: false, reason: 'Too close to another city' };
        }
      }
      break;
  }
  return { ok: true };
}
