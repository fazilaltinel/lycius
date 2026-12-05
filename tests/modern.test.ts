import { describe, expect, it } from 'vitest';
import { counterDamage, ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { DepositKind } from '../src/data/terrain';
import { TECHS } from '../src/data/tech';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { checkPlacement, snapBuilding } from '../src/sim/placement';
import { GameSetup, World } from '../src/sim/world';

const setup = (devAge = 0): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch', devAge,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks; t++) w.step([]);
}

describe('later ages', () => {
  it('cavalry gives way to armor in the Industrial age, as in Rise of Nations', () => {
    const w = new World(setup(4));
    const s = w.map.starts[0];
    const f = w.grid.nearestFree(s.x + 8, s.y)!;
    const stable = w.spawnAt(EntityKind.Stable, 0, f[0] * FP + 128, f[1] * FP + 128, true);
    w.players[0].tiers.cavalry = EntityKind.Dragoon;
    const riders = [0, 1].map((k) => w.spawnAt(EntityKind.Dragoon, 0, (s.x + 3 + k) * FP, (s.y + 3) * FP, true));
    w.ents.hp[riders[1]] = Math.floor(ENTITY_DEFS[EntityKind.Dragoon].hp / 2);
    // Enlightenment: the stable still trains dragoons.
    run(w, 1, [{ type: 'train', building: stable, kind: EntityKind.Rider, count: 1 }]);
    expect(w.trainQueues.get(stable)).toEqual([EntityKind.Dragoon]);
    // Industrial: horses are refitted as armored cars, queued ones too.
    (w as unknown as { applyTech(p: number, t: number): void }).applyTech(0, 1005);
    expect(w.players[0].age).toBe(5);
    for (const r of riders) expect(w.ents.kind[r]).toBe(EntityKind.ArmoredCar);
    expect(w.ents.hp[riders[1]]).toBe(Math.floor(ENTITY_DEFS[EntityKind.ArmoredCar].hp / 2));
    expect(w.trainQueues.get(stable)).toEqual([EntityKind.ArmoredCar]);
    run(w, 1, [{ type: 'train', building: stable, kind: EntityKind.Rider, count: 1 }]);
    expect(w.trainQueues.get(stable)).toEqual([EntityKind.ArmoredCar, EntityKind.ArmoredCar]);
    // No more horse upgrades once the line is retired.
    expect(w.canResearch(0, EntityKind.Stable, 3000 + EntityKind.Dragoon)).toBe(false);
  });

  it('every unit line reaches the Information age', () => {
    const lines = ['heavy', 'ranged', 'siege', 'armor'];
    for (const l of lines) {
      const top = Object.values(ENTITY_DEFS).filter((d) => d.line === l).sort((a, b) => (b.tier ?? 0) - (a.tier ?? 0))[0];
      expect(top.minAge).toBe(7);
      expect(TECHS[3000 + top.kind]).toBeTruthy();
    }
  });

  it('anti-tank teams counter tanks; tanks crush infantry', () => {
    const at = ENTITY_DEFS[EntityKind.AntiTank], tank = ENTITY_DEFS[EntityKind.Tank], inf = ENTITY_DEFS[EntityKind.Infantry];
    expect(counterDamage(at, tank)).toBeGreaterThan(counterDamage(inf, tank) * 4);
    expect(counterDamage(tank, inf)).toBeGreaterThan(counterDamage(tank, ENTITY_DEFS[EntityKind.Factory]));
  });

  it('factories need the Industrial age and train armor that costs oil', () => {
    const w = new World(setup(5));
    const s = w.map.starts[0];
    const f = w.grid.nearestFree(s.x + 8, s.y)!;
    const fac = w.spawnAt(EntityKind.Factory, 0, f[0] * FP + 128, f[1] * FP + 128, true);
    const oil0 = w.players[0].res.oil;
    run(w, 1, [{ type: 'train', building: fac, kind: EntityKind.ArmoredCar, count: 1 }]);
    expect(w.players[0].res.oil).toBe(oil0 - 60);
    run(w, 160);
    const cars = [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.kind[i] === EntityKind.ArmoredCar);
    expect(cars.length).toBe(1);
  });

  it('oil wells go on oil and pump oil', () => {
    const w = new World(setup(5));
    const oil = w.map.deposits.find((d) => d.kind === DepositKind.Oil && w.territory.ownerAt(d.x, d.y) === 0)!;
    let spot: [number, number] | null = null;
    for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const [x, y] = snapBuilding(EntityKind.OilWell, (oil.x + ox) * FP, (oil.y + oy) * FP);
      if (checkPlacement(w.placement, 0, EntityKind.OilWell, x, y).ok) { spot = [x, y]; break; }
    }
    expect(spot).not.toBeNull();
    const cits = [...Array(w.ents.count).keys()].filter((i) => w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.Citizen).slice(0, 4);
    run(w, 400, [{ type: 'build', ids: cits, kind: EntityKind.OilWell, x: spot![0], y: spot![1] }]);
    expect(w.players[0].rates.oil).toBeGreaterThan(0);
  });

  it('a dev start in the Modern age fields modern units', () => {
    const w = new World({ ...setup(6), devArmy: 2 });
    const kinds = new Set<number>();
    for (let i = 0; i < w.ents.count; i++) if (w.ents.alive[i] && w.ents.owner[i] === 0) kinds.add(w.ents.kind[i]);
    expect(kinds.has(EntityKind.Infantry)).toBe(true);
    expect(kinds.has(EntityKind.Tank)).toBe(true);
    expect(kinds.has(EntityKind.Howitzer)).toBe(true);
  });
});
