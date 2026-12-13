import { describe, expect, it } from 'vitest';
import { AiPlayer } from '../src/ai/ai';
import { EntityKind } from '../src/data/entities';
import { Command, Formation } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { Order, World } from '../src/sim/world';

function game() {
  return new World({
    seed: 42, mapSize: 'small', mapType: 'anatolian-plateau', startResources: 'deathmatch',
    players: [0, 1].map(i => ({ nation: 'tauria', color: i, team: i, ai: false })),
  });
}

const tile = (x: number) => x * FP + FP / 2;
const order = (w: World, cmd: Command) => w.step([{ player: 0, tick: w.tick + 1, cmd }]);

function field() {
  const w = game();
  for (let y = 36; y < 64; y++) for (let x = 36; x < 64; x++) w.grid.terrainBlock[y * w.grid.size + x] = 0;
  return w;
}

describe('group orders', () => {
  for (const formation of ['line', 'column', 'box', undefined] as const) {
    it(`reserves distinct destinations around a blocked ${formation ?? 'loose'} order`, () => {
      const w = field(), e = w.ents;
      const ids = Array.from({ length: 12 }, (_, i) => w.spawnAt(EntityKind.Spearman, 0, tile(42 + i % 4), tile(42 + Math.floor(i / 4))));
      w.grid.stampBuilding(tile(54), tile(53), 5, 1);
      order(w, { type: 'move', ids, x: tile(54), y: tile(53), formation });
      const positions = ids.map(id => [e.tx[id], e.ty[id]] as const);
      expect(positions.every(([x, y]) => !w.grid.blockedFp(x, y))).toBe(true);
      expect(new Set(positions.map(([x, y]) => x + ',' + y)).size).toBe(ids.length);
      for (let t = 0; t < 220; t++) w.step([]);
      expect(ids.every(id => !e.moving[id] && !w.grid.blockedFp(e.x[id], e.y[id]))).toBe(true);
    });
  }

  it('keeps parallel lanes on open ground when the group could use a shared field', () => {
    const w = field(), e = w.ents;
    const ids = Array.from({ length: 12 }, (_, i) => w.spawnAt(EntityKind.Spearman, 0, tile(43 + i % 6), tile(42 + Math.floor(i / 6))));
    const xs = ids.map(id => e.x[id]);
    order(w, { type: 'move', ids, x: tile(45) + FP / 2, y: tile(56), formation: 'line' });
    for (let t = 0; t < 24; t++) w.step([]);
    expect(ids.map(id => e.x[id])).toEqual(xs);
  });

  it('centres a cavalry-only line on the order instead of leaving empty wings', () => {
    const w = field(), e = w.ents;
    const ids = [w.spawnAt(EntityKind.Rider, 0, tile(46), tile(42)), w.spawnAt(EntityKind.Rider, 0, tile(48), tile(42))];
    order(w, { type: 'move', ids, x: tile(47), y: tile(54), formation: 'line' });
    for (const id of ids) expect(Math.abs(e.tx[id] - tile(47))).toBe(FP / 2);
  });

  function march(next?: Formation) {
    const w = field(), e = w.ents;
    const fast = w.spawnAt(EntityKind.Rider, 0, tile(43), tile(46));
    const slow = w.spawnAt(EntityKind.Catapult, 0, tile(43), tile(47));
    const ids = [fast, slow];
    const speed = e.speed[fast];
    order(w, { type: 'move', ids, x: tile(53), y: tile(46), formation: 'column' });
    order(w, { type: 'move', ids, x: tile(53), y: tile(60), queue: true, formation: next });
    return { w, e, fast, slow, speed };
  }

  it('changes pace at the turn and keeps moving until the last waypoint', () => {
    const { w, e, fast, slow, speed } = march();
    expect(e.speed[fast]).toBe(e.speed[slow]);
    for (let i = 0; i < 150 && e.ty[fast] < tile(55); i++) w.step([]);
    expect(e.order[fast]).toBe(Order.Move);
    expect(e.speed[fast]).toBe(speed);
    for (let i = 0; i < 150; i++) w.step([]);
    expect(e.order[fast]).toBe(Order.None);
    expect(e.y[fast]).toBeGreaterThan(tile(58));
  });

  it('orients the second rank from the previous waypoint and hashes pending orders', () => {
    const { w, e, fast, slow } = march('column');
    expect(w.hash()).not.toBe(march().w.hash());
    for (let i = 0; i < 150 && Math.min(e.ty[fast], e.ty[slow]) < tile(55); i++) w.step([]);
    expect(e.tx[fast]).toBe(e.tx[slow]);
    expect(e.ty[fast]).toBeGreaterThan(e.ty[slow]);
  });

  it('stop discards the full queue and releases the original pace', () => {
    const { w, e, fast, speed } = march('column');
    order(w, { type: 'stop', ids: [fast] });
    expect(e.speed[fast]).toBe(speed);
    order(w, { type: 'move', ids: [fast], x: tile(46), y: tile(43) });
    for (let i = 0; i < 120; i++) w.step([]);
    expect(e.y[fast]).toBe(tile(43));
  });

  it('does not snap a unit into a building placed on the final step', () => {
    const w = field(), e = w.ents;
    const id = w.spawnAt(EntityKind.Spearman, 0, tile(44), tile(42));
    order(w, { type: 'move', ids: [id], x: 48 * FP + 1, y: tile(42) });
    for (let i = 0; i < 30 && e.tx[id] - e.x[id] > e.speed[id]; i++) w.step([]);
    expect(e.moving[id]).toBe(1);
    w.grid.stampBuilding(tile(48), tile(42), 1, 1);
    w.step([]);
    expect(w.grid.blockedFp(e.x[id], e.y[id])).toBe(false);
  });
});

it('reconsiders an AI search point after two minutes despite reinforcement orders', () => {
  const w = game(), start = w.map.starts[0];
  for (let i = 0; i < 28; i++) w.spawnAt(EntityKind.Spearman, 0, tile(start.x), tile(start.y + 4));
  const ai = new AiPlayer(w, 0, 'hard');
  const goals: string[] = [];
  // Keep the army stationary to reproduce a blocked route, with no extra vision.
  for (w.tick = 5000; w.tick <= 6220; w.tick += 10) {
    ai['command'](ai['view'](), w.tick, c => {
      if (c.type === 'attackMove' && c.ids.length) goals.push(`${c.x},${c.y}`);
    });
  }
  expect(goals.length).toBeGreaterThan(4);
  expect(new Set(goals).size).toBeGreaterThan(1);
});
