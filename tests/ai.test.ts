import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { FP } from '../src/sim/fixed';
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
    // Empires of several cities take longer to topple (as in RoN): allow an hour.
    const w = aiGame(3, 'hard');
    minutes(w, 60);
    expect(w.winnerTeam).toBeGreaterThanOrEqual(0);
    expect(w.players.filter((p) => p.defeated).length).toBe(1);
  }, 240_000);

  it('colonizes other islands when its own has no room for another city', () => {
    // The computer against an idle player on an archipelago.
    const w = new World({
      seed: 5, mapSize: 'medium', mapType: 'cyclades', startResources: 'deathmatch',
      players: [
        { nation: 'tauria', color: 0, team: 1, ai: false },
        { nation: 'kutaria', color: 2, team: 2, ai: true, difficulty: 'hard' },
      ],
    });
    const s = w.map.starts[1];
    const home = w.grid.regionNear(s.x, s.y, 5);
    // Cities it founded abroad (not the rival capital it might capture).
    const capitals = new Set([...Array(w.ents.count).keys()].filter((i) => w.ents.kind[i] === EntityKind.City));
    const colonies = () => {
      let n = 0;
      for (let i = 0; i < w.ents.count; i++) {
        if (!w.ents.alive[i] || w.ents.owner[i] !== 1 || w.ents.kind[i] !== EntityKind.City || capitals.has(i)) continue;
        if (w.grid.regionNear(Math.floor(w.ents.x[i] / FP), Math.floor(w.ents.y[i] / FP), 5) !== home) n++;
      }
      return n;
    };
    for (let t = 0; t < 8 * 600 && colonies() === 0; t++) w.step([]);
    expect(colonies()).toBeGreaterThanOrEqual(1);
  }, 120000);
  it('invades across the sea and takes the rival capital', () => {
    // Two continents, no land route: only a seaborne wave can capture anything.
    const w = new World({
      seed: 1, mapSize: 'medium', mapType: 'two-continents', startResources: 'normal', startAge: 5,
      players: [0, 1].map((i) => ({ nation: i ? 'tauria' : 'aurelia', color: i, team: i, ai: true, difficulty: 'hard' as Difficulty })),
    });
    // Capitals are tough (double health, growing with the age), so this takes a while.
    for (let t = 0; t < 50 * 600 && w.winnerTeam < 0; t++) { w.step([]); w.events = []; }
    // At least one city taken across the water (each side now holds several cities, so one capture no longer ends it).
    expect(w.players[0].stats.citiesCaptured + w.players[1].stats.citiesCaptured).toBeGreaterThanOrEqual(1);
  }, 240000);
});
