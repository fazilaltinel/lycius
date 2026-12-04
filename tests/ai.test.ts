import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { Difficulty, World } from '../src/sim/world';

const aiGame = (seed: number, difficulty: Difficulty, players = 2) =>
  new World({
    seed, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch',
    players: Array.from({ length: players }, (_, i) => ({ nation: 'aurelia', color: i, team: i, ai: true, difficulty })),
  });

const minutes = (w: World, m: number) => { for (let t = 0; t < m * 600 && w.winnerTeam < 0; t++) w.step([]); };

const count = (w: World, p: number, pred: (k: number) => boolean) => {
  let n = 0;
  for (let i = 0; i < w.ents.count; i++) if (w.ents.alive[i] && w.ents.owner[i] === p && pred(w.ents.kind[i])) n++;
  return n;
};

describe('AI', () => {
  it('builds an economy, an army and advances', () => {
    const w = aiGame(3, 'hard');
    minutes(w, 4);
    for (const p of [0, 1]) {
      expect(count(w, p, (k) => k === EntityKind.Citizen)).toBeGreaterThanOrEqual(15);
      expect(count(w, p, (k) => k === EntityKind.Barracks)).toBeGreaterThanOrEqual(1);
      expect(count(w, p, (k) => k === EntityKind.Library)).toBeGreaterThanOrEqual(1);
      expect(count(w, p, (k) => !!ENTITY_DEFS[k].gather)).toBeGreaterThanOrEqual(4);
      expect(count(w, p, (k) => !!ENTITY_DEFS[k].attack && !ENTITY_DEFS[k].building)).toBeGreaterThanOrEqual(10);
      expect(w.players[p].age).toBeGreaterThanOrEqual(1);
      expect(w.players[p].rates.food).toBeGreaterThan(0);
    }
  });

  it('easy AI stays in the early ages', () => {
    const w = aiGame(4, 'easy');
    minutes(w, 10);
    for (const p of [0, 1]) expect(w.players[p].age).toBeLessThanOrEqual(3);
  });

  it('AI vs AI is deterministic', () => {
    const run = () => { const w = aiGame(6, 'hard'); minutes(w, 6); return w.hash(); };
    expect(run()).toBe(run());
  });

  it('a hard AI duel ends with a winner', () => {
    const w = aiGame(3, 'hard');
    minutes(w, 45);
    expect(w.winnerTeam).toBeGreaterThanOrEqual(0);
    expect(w.players.filter((p) => p.defeated).length).toBe(1);
  }, 120_000);
});
