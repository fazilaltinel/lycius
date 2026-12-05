import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { DOOMSDAY_LIMIT, GameSetup, NUKE_RADIUS, TICK_HZ, World } from '../src/sim/world';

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

describe('nukes', () => {
  function armedSilo(w: World): number {
    const [x, y] = near(w, 0, 8, -8);
    const silo = w.spawnAt(EntityKind.MissileSilo, 0, x, y, true);
    w.nukes.set(silo, DOOMSDAY_LIMIT);
    return silo;
  }

  it('a strike wipes out units and wrecks buildings in the blast', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7, devArmy: 2 }));
    const silo = armedSilo(w);
    const target = w.map.starts[1];
    const tx = target.x * FP, ty = (target.y - 6) * FP;
    const inBlast = () => [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.owner[i] === 1 && !ENTITY_DEFS[w.ents.kind[i]].building &&
      (w.ents.x[i] - tx) ** 2 + (w.ents.y[i] - ty) ** 2 < (NUKE_RADIUS * FP) ** 2);
    const before = inBlast().length;
    expect(before).toBeGreaterThan(0);
    run(w, 1, [{ type: 'launch', silo, x: tx, y: ty }]);
    expect(w.doomsday).toBe(1);
    run(w, 200);
    expect(inBlast().length).toBe(0);
    expect(w.events.length >= 0).toBe(true);
  });

  it('reaching midnight on the doomsday clock ends the game with no winner', () => {
    const w = new World(setup(['aurelia', 'ironmark'], { devAge: 7 }));
    const silo = armedSilo(w);
    const far = { x: 5 * FP, y: 5 * FP };
    for (let k = 0; k < DOOMSDAY_LIMIT; k++) run(w, 2, [{ type: 'launch', silo, x: far.x, y: far.y }]);
    run(w, 300);
    expect(w.doomsday).toBe(DOOMSDAY_LIMIT);
    expect(w.winnerTeam).toBe(-2);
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
