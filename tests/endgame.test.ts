import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { GameSetup, TICK_HZ, World } from '../src/sim/world';
import { EMBARGO_TICKS, MISSILE_SHIELD, missileSpec } from '../src/data/missiles';
import { lineTechId } from '../src/data/tech';

const setup = (nations = ['lydora', 'hattora'], extra: Partial<GameSetup> = {}): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch',
  players: nations.map((n, i) => ({ nation: n, color: i, team: i, ai: false })), ...extra,
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks && w.winnerTeam === -1; t++) w.step([]);
}

const near = (w: World, p: number, dx: number, dy: number) => {
  const s = w.map.starts[p];
  const f = w.grid.nearestFree(s.x + dx, s.y + dy)!;
  return [f[0] * FP + 128, f[1] * FP + 128] as const;
};

describe('nations', () => {
  it('Ankyria gets an extra city; Tauria wider borders', () => {
    const w = new World(setup(['ankyria', 'lydora']));
    expect(w.players[0].cityLimit).toBe(w.players[1].cityLimit + 1);
    const t = new World(setup(['tauria', 'lydora']));
    const owned = (p: number) => t.territory.owner.filter((o) => o === p).length;
    expect(owned(0)).toBeGreaterThan(owned(1));
  });

  it('Hattora trains faster and builds cheaper siege; Gordia researches cheaper; Kutaria rides cheaper', () => {
    const w = new World(setup(['hattora', 'gordia', 'kutaria', 'lydora']));
    const cityOf = (p: number) => [...Array(w.ents.count).keys()].find((i) => w.ents.owner[i] === p && w.ents.kind[i] === EntityKind.City)!;
    for (const p of [0, 3]) w.step([{ tick: w.tick + 1, player: p, cmd: { type: 'train', building: cityOf(p), kind: EntityKind.Citizen, count: 1 } }]);
    const t = Math.ceil(ENTITY_DEFS[EntityKind.Citizen].time * TICK_HZ * 0.94) + 1;
    for (let i = 0; i < t; i++) w.step([]);
    expect(w.trainQueues.get(cityOf(0))).toBeUndefined();
    expect(w.trainQueues.get(cityOf(3))?.length).toBe(1);
    expect(w.itemCost(0, EntityKind.Catapult).timber!).toBeLessThan(w.itemCost(3, EntityKind.Catapult).timber!);
    expect(w.itemCost(1, 1001).food!).toBeLessThan(w.itemCost(3, 1001).food!);
    expect(w.itemCost(2, EntityKind.Rider).food!).toBeLessThan(w.itemCost(3, EntityKind.Rider).food!);
  });

  it('older saves map the retired nations onto the new six', async () => {
    const { nationOf } = await import('../src/data/nations');
    expect(nationOf('aurelia').id).toBe('lydora');
    expect(nationOf('varka').id).toBe('kutaria');
  });
});

describe('city names', () => {
  it('capitals first, then random names from the nation list; captured cities keep theirs', async () => {
    const { CITY_NAMES } = await import('../src/data/cities');
    const w = new World(setup(['tauria', 'kutaria']));
    const cityOf = (p: number) => [...Array(w.ents.count).keys()].find((i) => w.ents.alive[i] && w.ents.owner[i] === p && w.ents.kind[i] === EntityKind.City)!;
    expect(w.cityNames.get(cityOf(0))).toBe('Termessa');
    expect(w.cityNames.get(cityOf(1))).toBe('Kutbalik');
    // More Taurian cities: distinct names from the rest of the list, seeded.
    const names: string[] = [];
    for (let k = 0; k < 5; k++) {
      const [x, y] = near(w, 0, -10 + k * 5, 10);
      names.push(w.cityNames.get(w.spawnAt(EntityKind.City, 0, x, y, true))!);
    }
    expect(new Set(names).size).toBe(5);
    for (const n of names) expect(CITY_NAMES.tauria.slice(1)).toContain(n);
    expect(names).not.toEqual(CITY_NAMES.tauria.slice(1, 6)); // not simply in list order
    const again = new World(setup(['tauria', 'kutaria']));
    const names2: string[] = [];
    for (let k = 0; k < 5; k++) {
      const [x, y] = near(again, 0, -10 + k * 5, 10);
      names2.push(again.cityNames.get(again.spawnAt(EntityKind.City, 0, x, y, true))!);
    }
    expect(names2).toEqual(names); // the same on every client
    // A captured city keeps its name; a razed one frees it.
    const kut = cityOf(1);
    w.ents.owner[kut] = 0;
    expect(w.cityNames.get(kut)).toBe('Kutbalik');
    (w as unknown as { kill(id: number, k: number): void }).kill(kut, 0);
    expect([...w.cityNames.values()]).not.toContain('Kutbalik');
  });
});

describe('wonders', () => {
  it('are one of a kind and grant their bonus while standing', () => {
    const w = new World(setup());
    const cap0 = w.popCap(0);
    const [x, y] = near(w, 0, 0, -8);
    const cits = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.Citizen);
    // Place by command so the uniqueness rule applies; find a legal spot by scanning.
    let placed = -1;
    for (let r = 4; r < 14 && placed < 0; r++) {
      for (const [dx, dy] of [[0, -r], [r, 0], [0, r], [-r, 0], [r, -r], [-r, r]]) {
        const [px, py] = near(w, 0, dx, dy);
        run(w, 1, [{ type: 'build', ids: cits, kind: EntityKind.Pyramids, x: px, y: py }]);
        placed = [...Array(w.ents.count).keys()].find((i) => w.ents.alive[i] && w.ents.kind[i] === EntityKind.Pyramids) ?? -1;
        if (placed >= 0) break;
      }
    }
    void x; void y;
    expect(placed).toBeGreaterThanOrEqual(0);
    // A second Pyramids anywhere is refused, even for the other player.
    const [ex, ey] = near(w, 1, 0, -8);
    const enemyCits = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 1 && w.ents.kind[i] === EntityKind.Citizen);
    run(w, 1, [{ type: 'build', ids: enemyCits, kind: EntityKind.Pyramids, x: ex, y: ey }], 1);
    expect([...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.kind[i] === EntityKind.Pyramids).length).toBe(1);
    run(w, ENTITY_DEFS[EntityKind.Pyramids].time * TICK_HZ);
    expect(w.ents.built[placed]).toBe(1);
    expect(w.popCap(0)).toBe(cap0 + 40);
    // Raze it: the bonus goes away.
    const cats = [0, 1, 2, 3].map((k) => w.spawnAt(EntityKind.Howitzer, 1, w.ents.x[placed] + (k - 1.5) * FP, w.ents.y[placed] + 9 * FP));
    run(w, 900, [{ type: 'attack', ids: cats, target: placed }], 1);
    expect(w.ents.alive[placed] === 1 && w.ents.kind[placed] === EntityKind.Pyramids).toBe(false);
    expect(w.popCap(0)).toBe(cap0);
  });
});

describe('missiles', () => {
  function armedSilo(w: World, nukes = 20, rockets = 0): number {
    const [x, y] = near(w, 0, 8, -8);
    const silo = w.spawnAt(EntityKind.MissileSilo, 0, x, y, true);
    w.nukes.set(silo, nukes);
    if (rockets) w.rockets.set(silo, rockets);
    return silo;
  }

  it('a nuclear strike wipes out units and wrecks buildings in the blast', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 6, devArmy: 2 }));
    const silo = armedSilo(w);
    const target = w.map.starts[1];
    const tx = target.x * FP, ty = (target.y - 6) * FP;
    const R = missileSpec(EntityKind.Nuke, 6).radius;
    const inBlast = () => [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.owner[i] === 1 && !ENTITY_DEFS[w.ents.kind[i]].building &&
      (w.ents.x[i] - tx) ** 2 + (w.ents.y[i] - ty) ** 2 < (R * FP) ** 2);
    const before = inBlast().length;
    expect(before).toBeGreaterThan(0);
    run(w, 1, [{ type: 'launch', silo, x: tx, y: ty }]);
    expect(w.doomsday).toBe(1);
    run(w, 200);
    expect(inBlast().length).toBe(0);
  });

  it('an ICBM razes a city in one blast', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7 }));
    const silo = armedSilo(w);
    const city = [...Array(w.ents.count).keys()].find((i) => w.ents.alive[i] && w.ents.owner[i] === 1 && w.ents.kind[i] === EntityKind.City)!;
    run(w, 1, [{ type: 'launch', silo, x: w.ents.x[city], y: w.ents.y[city], missile: 'nuke' }]);
    run(w, 150);
    expect(w.ents.alive[city] === 1 && w.ents.kind[city] === EntityKind.City && w.ents.owner[city] === 1).toBe(false);
  });

  it('the world ends after 4 + nations + 2 per team launches, with no winner', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7 }));
    expect(w.doomsdayLimit()).toBe(4 + 2 + 4);
    const silo = armedSilo(w);
    const far = { x: 5 * FP, y: 5 * FP };
    for (let k = 0; k < w.doomsdayLimit(); k++) run(w, 2, [{ type: 'launch', silo, x: far.x, y: far.y }]);
    run(w, 300);
    expect(w.doomsday).toBe(10);
    expect(w.winnerTeam).toBe(-2);
  });

  it('rockets hit one spot hard, only within range of the silo, and do not move the clock', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 6 }));
    const silo = armedSilo(w, 0, 2);
    const [bx, by] = near(w, 0, 8 + 12, -8);
    const target = w.spawnAt(EntityKind.Barracks, 1, bx, by, true);
    const hp = w.ents.hp[target];
    run(w, 1, [{ type: 'launch', silo, x: bx, y: by, missile: 'rocket' }]);
    run(w, 120);
    expect(w.ents.hp[target]).toBeLessThan(hp - 400);
    expect(w.doomsday).toBe(0);
    // Out of range: nothing is fired.
    run(w, 1, [{ type: 'launch', silo, x: w.ents.x[silo] + 60 * FP, y: w.ents.y[silo], missile: 'rocket' }]);
    expect(w.rockets.get(silo)).toBe(1);
  });

  it('each stored, queued or fired nuke makes the next dearer', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 6 }));
    const base = w.itemCost(0, EntityKind.Nuke).oil!;
    const silo = armedSilo(w, 1);
    expect(w.itemCost(0, EntityKind.Nuke).oil!).toBe(base + 60);
    run(w, 1, [{ type: 'launch', silo, x: 5 * FP, y: 5 * FP }]);
    expect(w.itemCost(0, EntityKind.Nuke).oil!).toBe(base + 60);
    run(w, 1, [{ type: 'train', building: silo, kind: EntityKind.Nuke, count: 1 }]);
    expect(w.itemCost(0, EntityKind.Nuke).oil!).toBe(base + 120);
  });

  it('a nuclear launch puts the launcher under trade embargo: markets earn nothing for two minutes', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 6 }));
    const silo = armedSilo(w);
    run(w, 1, [{ type: 'launch', silo, x: 5 * FP, y: 5 * FP }]);
    expect(w.embargoed(0)).toBe(true);
    expect(w.embargoed(1)).toBe(false);
    run(w, 1, [{ type: 'launch', silo, x: 5 * FP, y: 5 * FP }]);
    expect(w.players[0].embargoUntil - w.tick).toBeGreaterThan(EMBARGO_TICKS + EMBARGO_TICKS / 2);
  });

  it('the nuclear rule holds nukes back: none can be built before the set minute, or ever when off', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7, nukesAfter: 20 }));
    const silo = armedSilo(w, 0);
    run(w, 1, [{ type: 'train', building: silo, kind: EntityKind.Nuke, count: 1 }]);
    expect(w.trainQueues.get(silo)).toBeUndefined();
    // Rockets are not held back.
    run(w, 1, [{ type: 'train', building: silo, kind: EntityKind.Rocket, count: 1 }]);
    expect(w.trainQueues.get(silo)).toEqual([EntityKind.Rocket]);
    // A nuke already in a silo cannot be fired early either.
    w.nukes.set(silo, 1);
    run(w, 1, [{ type: 'launch', silo, x: 5 * FP, y: 5 * FP }]);
    expect(w.doomsday).toBe(0);
    for (let t = w.tick; t < 20 * 60 * TICK_HZ; t++) w.step([]);
    run(w, 1, [{ type: 'launch', silo, x: 5 * FP, y: 5 * FP }]);
    expect(w.doomsday).toBe(1);

    const off = new World(setup(['aurelia', 'ironmark'], { devAge: 7, nukesAfter: -1 }));
    const s2 = armedSilo(off, 0);
    for (let t = 0; t < 100; t++) off.step([]);
    run(off, 1, [{ type: 'train', building: s2, kind: EntityKind.Nuke, count: 1 }]);
    expect(off.trainQueues.get(s2)).toBeUndefined();
  });

  it('missiles need Military 6; the ICBM needs Military 7', async () => {
    const { missileBlock } = await import('../src/data/missiles');
    expect(missileBlock(EntityKind.Nuke, 5, 0, 0)).toMatch(/Military 6/);
    expect(missileBlock(EntityKind.Nuke, 6, 0, 0)).toBeNull();
    expect(missileSpec(EntityKind.Nuke, 7, 6).name).toBe('Nuclear missile');
    expect(missileSpec(EntityKind.Nuke, 7, 7).name).toBe('ICBM');
  });

  it('a Missile Shield stops enemy missiles over its land and turns the clock back by two', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7 }));
    const limit = w.doomsdayLimit();
    const p1 = w.players[1];
    p1.levels.military = 7;
    p1.techs.push(lineTechId('military', 7), MISSILE_SHIELD);
    expect(w.doomsdayLimit()).toBe(limit + 2);
    const silo = armedSilo(w);
    const city = [...Array(w.ents.count).keys()].find((i) => w.ents.alive[i] && w.ents.owner[i] === 1 && w.ents.kind[i] === EntityKind.City)!;
    const hp = w.ents.hp[city];
    run(w, 1, [{ type: 'launch', silo, x: w.ents.x[city], y: w.ents.y[city] }]);
    run(w, 150);
    expect(w.ents.alive[city]).toBe(1);
    expect(w.ents.hp[city]).toBe(hp);
    expect(w.doomsday).toBe(1);
  });
});

describe('time limit', () => {
  it('the higher score wins when time runs out', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { timeLimit: 1, devArmy: 3 }));
    // Player 1 loses its army; player 0 keeps it: player 0 leads on score.
    for (let i = 0; i < w.ents.count; i++) if (w.ents.owner[i] === 1 && ENTITY_DEFS[w.ents.kind[i]].attack && !ENTITY_DEFS[w.ents.kind[i]].building) w.ents.alive[i] = 0;
    run(w, 60 * TICK_HZ + 5);
    expect(w.winnerTeam).toBe(0);
    expect(w.score(0)).toBeGreaterThan(w.score(1));
  });
});

describe('starting age', () => {
  it('starting in the Information age brings its upgrades and Library lines', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { startAge: 7 }));
    const p = w.players[0];
    expect(p.age).toBe(7);
    expect(p.levels.military).toBe(7);
    expect(p.tiers.heavy).toBe(EntityKind.AssaultInfantry);
    expect(p.tiers.armor).toBe(EntityKind.BattleTank);
    expect(w.popCap(0)).toBeGreaterThan(200);
    expect(p.cityLimit).toBeGreaterThan(5);
  });
});

describe('map visibility', () => {
  it('explored shows all terrain; revealed shows everything', () => {
    const ex = new World(setup(['aurelia', 'ironmark'], { mapVisibility: 'explored' }));
    const s1 = ex.map.starts[1];
    const i1 = s1.y * ex.map.size + s1.x;
    expect(ex.vis.explored[0][i1]).toBe(1);
    expect(ex.vis.visible[0][i1]).toBe(0);
    const rv = new World(setup(['aurelia', 'ironmark'], { mapVisibility: 'revealed' }));
    expect(rv.vis.visible[0][i1]).toBe(1);
  });
});
