import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { FP } from '../src/sim/fixed';
import { GameSetup, World } from '../src/sim/world';

const setup = (): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'anatolian-plateau', startResources: 'deathmatch', devAge: 1,
  players: [0, 1].map((i) => ({ nation: 'tauria', color: i, team: i, ai: false })),
});

/** A mixed army near the first start, and a clear point to march it to. */
function army(w: World) {
  const s = w.map.starts[0];
  const kinds = [
    ...Array(8).fill(EntityKind.Hoplite), ...Array(6).fill(EntityKind.CompositeBowman),
    ...Array(4).fill(EntityKind.Horseman), EntityKind.Catapult,
  ];
  const ids = kinds.map((k, i) => w.spawnAt(k, 0, (s.x + (i % 5) - 2) * FP, (s.y - 6 - Math.floor(i / 5)) * FP));
  const dest = w.grid.nearestFree(s.x + 22, s.y - 8)!;
  return { ids, x: dest[0] * FP + FP / 2, y: dest[1] * FP + FP / 2 };
}

const run = (w: World, ticks: number) => { for (let t = 0; t < ticks; t++) w.step([]); };

describe('formations', () => {
  it('a line puts melee in front, ranged behind, siege at the back and cavalry on the wings', () => {
    const w = new World(setup());
    const { ids, x, y } = army(w);
    const e = w.ents;
    let cx = 0, cy = 0;
    for (const id of ids) { cx += e.x[id]; cy += e.y[id]; }
    cx /= ids.length; cy /= ids.length;
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'move', ids, x, y, formation: 'line' } }]);
    run(w, 600);
    // Forward = from the start toward the destination; measure each unit along it and across it.
    const fx = x - cx, fy = y - cy, len = Math.hypot(fx, fy);
    const along = (id: number) => ((e.x[id] - x) * fx + (e.y[id] - y) * fy) / len / FP;
    const across = (id: number) => Math.abs(((e.x[id] - x) * -fy + (e.y[id] - y) * fx) / len / FP);
    const avg = (role: string, f: (id: number) => number) => {
      const r = ids.filter((id) => ENTITY_DEFS[e.kind[id]].armor === role);
      return r.reduce((a, id) => a + f(id), 0) / r.length;
    };
    expect(avg('infantry', along)).toBeGreaterThan(avg('ranged', along));
    expect(avg('ranged', along)).toBeGreaterThan(avg('siege', along));
    expect(avg('cavalry', across)).toBeGreaterThan(avg('infantry', across));
  });

  it('the army marches at its slowest pace, then everyone gets their own speed back', () => {
    const w = new World(setup());
    const { ids, x, y } = army(w);
    const e = w.ents;
    const own = new Map(ids.map((id) => [id, e.speed[id]]));
    const slowest = Math.min(...own.values());
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'move', ids, x, y, formation: 'line' } }]);
    run(w, 5);
    for (const id of ids) if (e.moving[id]) expect(e.speed[id]).toBe(slowest);
    run(w, 800);
    for (const id of ids) expect(e.speed[id]).toBe(own.get(id));
  });

  it('loose orders keep each unit\'s own speed', () => {
    const w = new World(setup());
    const { ids, x, y } = army(w);
    const e = w.ents;
    const own = new Map(ids.map((id) => [id, e.speed[id]]));
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'move', ids, x, y } }]);
    run(w, 5);
    for (const id of ids) expect(e.speed[id]).toBe(own.get(id));
  });
});

it('advances the centre of a wedge ahead of both wings', () => {
  const w = new World(setup());
  const s = w.map.starts[0];
  const ids = [-1, 0, 1].map(k => w.spawnAt(EntityKind.Hoplite, 0, (s.x + k) * FP, (s.y - 6) * FP));
  const [left, centre, right] = ids;
  let row = s.y - 10;
  while (row > 2 && (w.grid.blocked(s.x, row - 1) || w.grid.blocked(s.x - 1, row) || w.grid.blocked(s.x + 1, row))) row--;
  const x = s.x * FP, y = row * FP;
  w.step([{ tick: 1, player: 0, cmd: { type: 'move', ids, x, y, formation: 'wedge' } }]);
  expect(w.ents.ty[centre]).toBeLessThan(w.ents.ty[left]);
  expect(w.ents.ty[right]).toBe(w.ents.ty[left]);
});
