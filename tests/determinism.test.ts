import { SEA_LEVEL, Terrain } from '../src/data/terrain';
import { describe, expect, it } from 'vitest';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { generateMap } from '../src/sim/mapgen';
import { MAP_STYLES } from '../src/data/maps';
import { GameSetup, World } from '../src/sim/world';

const setup = (seed: number): GameSetup => ({
  seed,
  mapSize: 'medium',
  mapType: 'continental',
  startResources: 'deathmatch',
  players: [0, 1, 2, 3].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(seed: number, ticks: number): number[] {
  const w = new World(setup(seed));
  const hashes: number[] = [];
  for (let t = 1; t <= ticks; t++) {
    const cmds: StampedCommand[] = [];
    if (t % 25 === 0) {
      for (let p = 0; p < 4; p++) {
        const ids: number[] = [];
        for (let i = 0; i < w.ents.count; i++) if (w.ents.owner[i] === p) ids.push(i);
        cmds.push({ tick: t, player: p, cmd: { type: 'move', ids, x: ((t * 7 + p * 31) % 150) * FP, y: ((t * 13 + p * 17) % 150) * FP } });
      }
    }
    w.step(cmds);
    hashes.push(w.hash());
  }
  return hashes;
}

describe('determinism', () => {
  it('same seed and commands give identical state hashes', () => {
    expect(run(1234, 600)).toEqual(run(1234, 600));
  });

  it('different seeds give different maps', () => {
    const a = generateMap({ seed: 1, size: 'medium', type: 'continental', players: 4 });
    const b = generateMap({ seed: 2, size: 'medium', type: 'continental', players: 4 });
    expect(a.height.every((v, i) => v === b.height[i])).toBe(false);
  });

  it('every start spot is on land with fair ore', () => {
    for (const { id: type } of MAP_STYLES) {
      for (const players of [2, 4]) {
        for (let seed = 1; seed <= 8; seed++) {
          const m = generateMap({ seed, size: 'medium', type, players });
          for (const s of m.starts) {
            // Land (heights are flattened, so check the terrain rather than an altitude).
            expect([Terrain.Grass, Terrain.Steppe, Terrain.Hill, Terrain.Beach], `${type} seed ${seed}`).toContain(m.terrain[s.y * m.size + s.x]);
            expect(m.height[s.y * m.size + s.x]).toBeGreaterThan(SEA_LEVEL);
            const ore = m.deposits.filter((d) => d.kind === 1 && Math.abs(d.x - s.x) + Math.abs(d.y - s.y) <= 16);
            expect(ore.length, `${type} seed ${seed} ${players}p`).toBeGreaterThanOrEqual(1);
          }
        }
      }
    }
  }, 30000);
});
