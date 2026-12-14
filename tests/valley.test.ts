import { describe, expect, it } from 'vitest';
import { EntityKind as K } from '../src/data/entities';
import { TERRAIN, Terrain } from '../src/data/terrain';
import { SNAP_STRIDE } from '../src/protocol';
import { Procession } from '../src/render/procession';
import { ageAt, BATTLE_END, BATTLE_START, LOTS, SETTLE, valleyMap, valleyView, X, Z } from '../src/render/valley';
import { FP } from '../src/sim/fixed';
import { footprintRect } from '../src/sim/placement';

describe('menu valley', () => {
  const map = valleyMap();

  it('stays at least as wide as maximum gameplay zoom and keeps drifting over the final city', () => {
    let nearest = Infinity;
    for (let b = 0; b <= SETTLE + 160; b += .25) nearest = Math.min(nearest, valleyView(b).distance);
    expect(nearest).toBeGreaterThanOrEqual(95);
    const dusk = valleyView(SETTLE);
    expect(dusk.age).toBe(7);
    expect(valleyView(SETTLE + .01).angle).toBeCloseTo(dusk.angle, 5);
    expect(valleyView(SETTLE + 40).night).toBeLessThan(dusk.night);
    expect(valleyView(SETTLE + 160)).toEqual(dusk);
  });

  it('gives each building a distinct plot on dry land', () => {
    const occupied = new Set<number>();
    for (const [kind, x, z] of LOTS) {
      const [x0, z0, x1, z1] = footprintRect(kind, (X + x) * FP, (Z + z) * FP);
      for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
        const tile = j * map.size + i;
        expect(TERRAIN[map.terrain[tile] as Terrain].buildable && !occupied.has(tile), `plot at ${x}, ${z}`).toBe(true);
        occupied.add(tile);
      }
    }
  });

  it('retains the capital, keeps both armies on the meadow and routes ships through water', () => {
    const cast = new Procession(), a = cast.buffer;
    for (let b = 0; b < SETTLE + 160; b += .5) {
      cast.sample(b, ageAt(b));
      const ids = new Set<number>();
      let army = 0;
      for (let n = 0; n < cast.count; n++) {
        const o = n * SNAP_STRIDE, id = a[o];
        ids.add(id);
        const x = Math.floor(a[o + 3] / FP), z = Math.floor(a[o + 4] / FP);
        const tile = z * map.size + x;
        if (id >= 800 && id < 808) expect(TERRAIN[map.terrain[tile] as Terrain].navalPassable, `ship at ${x - X}, ${z - Z}`).toBe(true);
        if (id >= 100 && id < 600) {
          if (id >= 200) army++;
          if (!TERRAIN[map.terrain[tile] as Terrain].landPassable || map.forest[tile]) throw Error(`obstacle at ${x - X}, ${z - Z}`);
        }
      }
      expect(cast.count * SNAP_STRIDE).toBeLessThanOrEqual(a.length);
      expect(ids.size).toBe(cast.count);
      expect(a[0]).toBe(1000);
      expect(a[1]).toBe(K.City);
      expect(army).toBe(b >= BATTLE_START && b < BATTLE_END ? 314 : 0);
      if (army) for (let i = 0; i < 14; i++) {
        const { id, target } = cast.volley((b * 2) % 2, b * 2, i);
        expect(ids.has(id) && ids.has(target)).toBe(true);
      }
    }
  });
});
