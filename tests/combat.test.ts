import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { ATTRITION_EVERY, GameSetup, World } from '../src/sim/world';

const setup = (seed = 5): GameSetup => ({
  seed, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch',
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks; t++) w.step([]);
}

/** An open spot between the two bases, far from both borders. */
function arena(w: World): { x: number; y: number } {
  const a = w.map.starts[0], b = w.map.starts[1];
  const mx = Math.floor((a.x + b.x) / 2), my = Math.floor((a.y + b.y) / 2);
  const f = w.grid.nearestFree(mx, my)!;
  return { x: f[0] * FP + 128, y: f[1] * FP + 128 };
}

function duel(attKind: EntityKind, defKind: EntityKind, seed = 5): { attAlive: boolean; defAlive: boolean } {
  const w = new World(setup(seed));
  const c = arena(w);
  const a = w.spawnAt(attKind, 0, c.x - FP, c.y);
  const d = w.spawnAt(defKind, 1, c.x + FP, c.y);
  run(w, 400, [{ type: 'attack', ids: [a], target: d }]);
  return { attAlive: w.ents.alive[a] === 1 && w.ents.kind[a] === attKind, defAlive: w.ents.alive[d] === 1 && w.ents.kind[d] === defKind };
}

describe('combat', () => {
  it('counters: spearman beats rider, rider beats bowman', () => {
    expect(duel(EntityKind.Spearman, EntityKind.Rider)).toEqual({ attAlive: true, defAlive: false });
    expect(duel(EntityKind.Rider, EntityKind.Spearman)).toEqual({ attAlive: false, defAlive: true });
    expect(duel(EntityKind.Rider, EntityKind.Bowman)).toEqual({ attAlive: true, defAlive: false });
  });

  it('bowmen hit from range with a projectile delay', () => {
    const w = new World(setup());
    const c = arena(w);
    const b = w.spawnAt(EntityKind.Bowman, 0, c.x, c.y);
    const s = w.spawnAt(EntityKind.Citizen, 1, c.x + 5 * FP, c.y);
    const hp0 = w.ents.hp[s];
    run(w, 1, [{ type: 'attack', ids: [b], target: s }]);
    expect(w.ents.hp[s]).toBe(hp0); // arrow still in flight
    expect(w.events.some((ev) => ev.t === 'shot')).toBe(true);
    run(w, 10);
    expect(w.ents.hp[s]).toBeLessThan(hp0);
    expect(w.ents.x[b]).toBe(c.x); // shot without walking up
  });

  it('idle units defend themselves', () => {
    const w = new World(setup());
    const c = arena(w);
    const guard = w.spawnAt(EntityKind.Spearman, 1, c.x + 3 * FP, c.y);
    const raider = w.spawnAt(EntityKind.Rider, 0, c.x - 4 * FP, c.y);
    run(w, 300, [{ type: 'move', ids: [raider], x: c.x + 3 * FP, y: c.y + FP }]);
    expect(w.ents.alive[guard]).toBe(1);
    expect(w.ents.alive[raider] === 1 && w.ents.kind[raider] === EntityKind.Rider).toBe(false);
  });

  it('catapults destroy buildings and free their footprint', () => {
    const w = new World(setup());
    const c = arena(w);
    const b = w.spawnAt(EntityKind.Barracks, 1, Math.floor(c.x / FP) * FP + 128, Math.floor(c.y / FP) * FP + 128);
    const tx = Math.floor(w.ents.x[b] / FP);
    expect(w.grid.blocked(tx, Math.floor(w.ents.y[b] / FP))).toBe(true);
    const cats = [0, 1, 2].map((k) => w.spawnAt(EntityKind.Catapult, 0, c.x - 7 * FP, c.y + (k - 1) * FP));
    run(w, 600, [{ type: 'attack', ids: cats, target: b }]);
    expect(w.ents.alive[b] === 1 && w.ents.kind[b] === EntityKind.Barracks).toBe(false);
    expect(w.grid.blocked(tx, Math.floor(c.y / FP))).toBe(false);
  });

  it('infantry captures a city; siege razes it', () => {
    const cap = new World(setup());
    const city = [...Array(cap.ents.count).keys()].find((i) => cap.ents.owner[i] === 1 && cap.ents.kind[i] === EntityKind.City)!;
    cap.ents.hp[city] = 40;
    const men = [0, 1, 2, 3].map((k) => cap.spawnAt(EntityKind.Spearman, 0, cap.ents.x[city] + (k - 1.5) * FP, cap.ents.y[city] + 4 * FP));
    run(cap, 200, [{ type: 'attack', ids: men, target: city }]);
    expect(cap.ents.alive[city]).toBe(1);
    expect(cap.ents.owner[city]).toBe(0);
    expect(cap.territory.ownerAt(Math.floor(cap.ents.x[city] / FP), Math.floor(cap.ents.y[city] / FP))).toBe(0);

    const raze = new World(setup());
    raze.ents.hp[city] = 30;
    const cat = raze.spawnAt(EntityKind.Catapult, 0, raze.ents.x[city], raze.ents.y[city] + 8 * FP);
    run(raze, 200, [{ type: 'attack', ids: [cat], target: city }]);
    expect(raze.ents.alive[city] === 1 && raze.ents.kind[city] === EntityKind.City).toBe(false);
  });

  /** Health a unit of `kind` loses over `n` attrition rounds deep in the enemy's land, kept on the move unless `still`. */
  function attrition(kind: EntityKind, n: number, opts: { still?: boolean; wagon?: boolean; civic?: number } = {}) {
    const w = new World(setup());
    if (opts.civic) w.players[1].levels.civic = opts.civic;
    const s = w.map.starts[1];
    const a = w.grid.nearestFree(s.x + 6, s.y + 6)!, b = w.grid.nearestFree(s.x + 6, s.y + 10)!;
    const u = w.spawnAt(kind, 0, a[0] * FP + 128, a[1] * FP + 128);
    if (opts.wagon) w.spawnAt(EntityKind.SupplyWagon, 0, a[0] * FP + 128, (a[1] + 2) * FP + 128);
    const hp0 = w.ents.hp[u];
    for (let t = 0; t < ATTRITION_EVERY * n; t++) {
      const to = (t / 20) % 2 < 1 ? b : a;
      w.step(!opts.still && t % 20 === 0 ? [{ tick: w.tick + 1, player: 0, cmd: { type: 'move', ids: [u], x: to[0] * FP + 128, y: to[1] * FP + 128 } }] : []);
    }
    return hp0 - w.ents.hp[u];
  }

  it('attrition wears down moving units inside enemy borders by a few HP at a time', () => {
    const loss = attrition(EntityKind.Scout, 5);
    expect(loss).toBeGreaterThanOrEqual(2 * 4);
    expect(loss).toBeLessThanOrEqual(2 * 5);
    // At home, no attrition.
    const w = new World(setup());
    const home = w.spawnAt(EntityKind.Scout, 0, w.map.starts[0].x * FP, (w.map.starts[0].y + 6) * FP);
    run(w, ATTRITION_EVERY * 3, [{ type: 'move', ids: [home], x: w.map.starts[0].x * FP, y: (w.map.starts[0].y + 10) * FP }]);
    expect(w.ents.hp[home]).toBe(ENTITY_DEFS[EntityKind.Scout].hp);
  });

  it('units standing still or near their supply wagon take none; siege takes half; Civic doubles it', () => {
    expect(attrition(EntityKind.Scout, 5, { still: true })).toBe(0);
    expect(attrition(EntityKind.Scout, 5, { wagon: true })).toBe(0);
    const base = attrition(EntityKind.Scout, 6);
    expect(attrition(EntityKind.Catapult, 6)).toBe(base / 2);
    expect(attrition(EntityKind.Scout, 6, { civic: 2 })).toBe(base * 2);
    expect(attrition(EntityKind.Scout, 6, { civic: 6 })).toBe(base * 8);
  });

  it('citizens repair damaged buildings', () => {
    const w = new World(setup());
    const city = [...Array(w.ents.count).keys()].find((i) => w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.City)!;
    w.ents.hp[city] = 1000;
    const cits = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.Citizen);
    run(w, 300, [{ type: 'work', ids: cits, target: city }]);
    expect(w.ents.hp[city]).toBeGreaterThan(1500);
  });

  it('battles are deterministic', () => {
    const go = () => {
      const w = new World({ ...setup(31), devArmy: 6 });
      const mine = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 0 && ENTITY_DEFS[w.ents.kind[i]].attack && !ENTITY_DEFS[w.ents.kind[i]].building);
      const c = arena(w);
      run(w, 1200, [{ type: 'attackMove', ids: mine, x: c.x, y: c.y }]);
      const theirs = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 1 && ENTITY_DEFS[w.ents.kind[i]].attack && !ENTITY_DEFS[w.ents.kind[i]].building);
      run(w, 1200, [{ type: 'attackMove', ids: theirs, x: c.x, y: c.y }], 1);
      return w.hash();
    };
    expect(go()).toBe(go());
  });
});
