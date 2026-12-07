import { describe, expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { GameSetup, TICK_HZ, World } from '../src/sim/world';

const setup = (extra: Partial<GameSetup> = {}): GameSetup => ({
  seed: 11, mapSize: 'small', mapType: 'continental', startResources: 'deathmatch',
  players: ['lydora', 'hattora'].map((n, i) => ({ nation: n, color: i, team: i, ai: false })),
  devArmy: 3, devBrawl: true, ...extra,
});

/** Step `ticks` times and count the shots and blows struck in that time. */
function fighting(w: World, ticks: number): number {
  let hits = 0;
  for (let t = 0; t < ticks; t++) {
    w.step([]);
    hits += w.events.filter((e) => e.t === 'shot' || e.t === 'hit').length;
  }
  return hits;
}

describe('no-attack period', () => {
  it('armies meet without fighting until it ends, then fight', () => {
    const w = new World(setup({ peaceMinutes: 2 }));
    expect(w.peaceTicksLeft()).toBe(2 * 60 * TICK_HZ);
    expect(fighting(w, 2 * 60 * TICK_HZ - 1)).toBe(0);
    expect(w.players.every((p) => p.stats.unitsLost === 0)).toBe(true);
    expect(fighting(w, 60 * TICK_HZ)).toBeGreaterThan(0);
  });

  it('without it the same armies fight at once', () => {
    const w = new World(setup());
    expect(w.peaceTicksLeft()).toBe(0);
    expect(fighting(w, 2 * 60 * TICK_HZ)).toBeGreaterThan(0);
  });

  it('refuses attack orders and missile launches meanwhile', () => {
    const w = new World(setup({ peaceMinutes: 5, devAge: 7, devTown: true, devBrawl: false, devArmy: 1 }));
    const e = w.ents;
    const mine = [...Array(e.count).keys()].find((i) => e.owner[i] === 0 && e.alive[i] && e.kind[i] !== EntityKind.Citizen && !e.hidden[i] && w.canHit(i, [...Array(e.count).keys()].find((j) => e.owner[j] === 1 && e.kind[j] === EntityKind.City)!))!;
    const city = [...Array(e.count).keys()].find((j) => e.owner[j] === 1 && e.kind[j] === EntityKind.City)!;
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'attack', ids: [mine], target: city } }]);
    expect(e.attackTarget[mine]).toBe(-1);
    const silo = [...Array(e.count).keys()].find((i) => e.owner[i] === 0 && e.kind[i] === EntityKind.MissileSilo)!;
    w.rockets.set(silo, 1);
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'launch', silo, x: e.x[city], y: e.y[city], missile: 'rocket' } }]);
    expect(w.rockets.get(silo)).toBe(1);
  });
});
