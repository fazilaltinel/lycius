import { describe, expect, it } from 'vitest';
import { FP } from '../src/sim/fixed';
import { GameSetup, World } from '../src/sim/world';

const setup = (seed: number, devUnits = 0, mapType: GameSetup['mapType'] = 'continental'): GameSetup => ({
  seed,
  mapSize: 'medium',
  mapType,
  startResources: 'deathmatch',
  devUnits,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function unitsOf(w: World, p: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < w.ents.count; i++) if (w.ents.alive[i] && w.ents.owner[i] === p && w.ents.radius[i] > 0) out.push(i);
  return out;
}

describe('pathfinding', () => {
  it('paths never step onto blocked tiles', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const w = new World(setup(seed));
      // @ts-expect-error private access for testing
      const pf = w.pathfinder;
      const s = w.map.starts[0];
      const g = w.map.starts[1];
      const path: number[] = pf.find(s.x * FP + 128, (s.y + 5) * FP, g.x * FP + 128, (g.y + 5) * FP);
      expect(path.length).toBeGreaterThan(0);
      let px = s.x * FP + 128, py = (s.y + 5) * FP;
      for (let k = 0; k < path.length; k += 2) {
        expect(w.grid.lineFree(px, py, path[k], path[k + 1])).toBe(true);
        px = path[k]; py = path[k + 1];
      }
    }
  });

  it('a large group crosses the map and arrives near the target', () => {
    const w = new World(setup(7, 24));
    const ids = unitsOf(w, 0);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    const g = w.map.starts[1];
    const tx = g.x * FP + 128, ty = (g.y + 8) * FP;
    w.step([{ tick: 1, player: 0, cmd: { type: 'move', ids, x: tx, y: ty } }]);
    for (let t = 0; t < 900; t++) w.step([]);
    let near = 0;
    for (const id of ids) {
      const dx = (w.ents.x[id] - tx) / FP, dy = (w.ents.y[id] - ty) / FP;
      if (dx * dx + dy * dy < 12 * 12) near++;
      expect(w.grid.blockedFp(w.ents.x[id], w.ents.y[id])).toBe(false);
    }
    expect(near / ids.length).toBeGreaterThan(0.9);
  });

  it('group movement is deterministic', () => {
    const run = () => {
      const w = new World(setup(99, 20, 'highlands'));
      const ids = unitsOf(w, 0);
      const g = w.map.starts[1];
      w.step([{ tick: 1, player: 0, cmd: { type: 'move', ids, x: g.x * FP, y: (g.y + 6) * FP } }]);
      for (let t = 0; t < 400; t++) w.step([]);
      return w.hash();
    };
    expect(run()).toBe(run());
  });

  it('fog: own start is visible, enemy start is not explored', () => {
    const w = new World(setup(3));
    const S = w.map.size;
    const a = w.map.starts[0], b = w.map.starts[1];
    expect(w.vis.visible[0][a.y * S + a.x]).toBe(1);
    expect(w.vis.explored[0][b.y * S + b.x]).toBe(0);
  });
});
