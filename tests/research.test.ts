import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { BASE_CAPS, CAP_STEP, lineTechId, POP_BASE, TECH_BASE, TECHS } from '../src/data/tech';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { GameSetup, World } from '../src/sim/world';

const setup = (res: GameSetup['startResources'] = 'deathmatch'): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: res,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks; t++) w.step([]);
}

/** A finished library for player 0 next to its city. */
function library(w: World): number {
  const s = w.map.starts[0];
  const f = w.grid.nearestFree(s.x, s.y + 6)!;
  return w.spawnAt(EntityKind.Library, 0, f[0] * FP + 128, f[1] * FP + 128, true);
}

const secs = (tech: number) => TECHS[tech].time * 10 + 2;

describe('research and ages', () => {
  it('advances an age at the library', () => {
    const w = new World(setup());
    const lib = library(w);
    run(w, 1, [{ type: 'train', building: lib, kind: TECH_BASE + 1, count: 1 }]);
    expect(w.players[0].age).toBe(0);
    run(w, secs(TECH_BASE + 1));
    expect(w.players[0].age).toBe(1);
    expect(w.events.some((e) => e.t === 'tech')).toBe(true);
  });

  it('enforces order and age gates', () => {
    const w = new World(setup());
    const lib = library(w);
    // Age III before age II, and line level 2 in the Ancient age: refused.
    run(w, 1, [
      { type: 'train', building: lib, kind: TECH_BASE + 2, count: 1 },
      { type: 'train', building: lib, kind: lineTechId('civic', 2), count: 1 },
    ]);
    expect(w.trainQueues.get(lib)).toBeUndefined();
    // Same research twice: only one queued.
    run(w, 1, [
      { type: 'train', building: lib, kind: lineTechId('civic', 1), count: 1 },
      { type: 'train', building: lib, kind: lineTechId('civic', 1), count: 1 },
    ]);
    expect(w.trainQueues.get(lib)).toEqual([lineTechId('civic', 1)]);
  });

  it('civic raises city limit and border radius; commerce raises caps', () => {
    const w = new World(setup());
    const lib = library(w);
    const owned0 = w.territory.owner.filter((o) => o === 0).length;
    run(w, 1, [{ type: 'train', building: lib, kind: lineTechId('civic', 1), count: 1 }, { type: 'train', building: lib, kind: lineTechId('commerce', 1), count: 1 }]);
    run(w, secs(lineTechId('civic', 1)) + secs(lineTechId('commerce', 1)));
    const p = w.players[0];
    expect(p.cityLimit).toBe(3);
    expect(w.territory.owner.filter((o) => o === 0).length).toBeGreaterThan(owned0);
    // Aurelian nation bonus: caps +20% on top of Commerce.
    expect(p.caps.food).toBe(Math.floor(((BASE_CAPS.food + CAP_STEP.food) * p.mods.capPct) / 100));
    expect(p.caps.knowledge).toBe(Math.floor(((BASE_CAPS.knowledge + CAP_STEP.knowledge) * p.mods.capPct) / 100));
  });

  it('unit upgrades convert existing units and new training', () => {
    const w = new World(setup());
    const lib = library(w);
    const s = w.map.starts[0];
    const f = w.grid.nearestFree(s.x + 8, s.y)!;
    const bar = w.spawnAt(EntityKind.Barracks, 0, f[0] * FP + 128, f[1] * FP + 128, true);
    const spear = w.spawnAt(EntityKind.Spearman, 0, s.x * FP, (s.y - 6) * FP);
    w.ents.hp[spear] = 50; // half health
    const up = 3000 + EntityKind.Hoplite;
    // Needs the Classical age first.
    run(w, 1, [{ type: 'train', building: bar, kind: up, count: 1 }]);
    expect(w.trainQueues.get(bar)).toBeUndefined();
    run(w, 1, [{ type: 'train', building: lib, kind: TECH_BASE + 1, count: 1 }]);
    run(w, secs(TECH_BASE + 1));
    run(w, 1, [{ type: 'train', building: bar, kind: up, count: 1 }]);
    run(w, secs(up));
    expect(w.ents.kind[spear]).toBe(EntityKind.Hoplite);
    expect(w.ents.hp[spear]).toBe(Math.floor((50 * ENTITY_DEFS[EntityKind.Hoplite].hp) / 100));
    run(w, 1, [{ type: 'train', building: bar, kind: EntityKind.Spearman, count: 1 }]);
    expect(w.trainQueues.get(bar)).toEqual([EntityKind.Hoplite]);
  });

  it('population cap pauses training', () => {
    const w = new World(setup());
    const city = [...Array(w.ents.count).keys()].find((i) => w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.City)!;
    const s = w.map.starts[0];
    while (w.population(0) < POP_BASE) w.spawnAt(EntityKind.Citizen, 0, s.x * FP, (s.y + 7) * FP);
    run(w, 1, [{ type: 'train', building: city, kind: EntityKind.Citizen, count: 1 }]);
    run(w, 200);
    expect(w.population(0)).toBe(POP_BASE);
    expect(w.trainQueues.get(city)?.length).toBe(1);
  });

  it('cancelling research refunds its cost', () => {
    const w = new World(setup());
    const lib = library(w);
    const before = { ...w.players[0].res };
    run(w, 1, [{ type: 'train', building: lib, kind: TECH_BASE + 1, count: 1 }]);
    expect(w.players[0].res.food).toBeLessThan(before.food);
    run(w, 1, [{ type: 'cancelTrain', building: lib, index: 0 }]);
    expect(w.players[0].res.food).toBe(before.food);
    expect(w.players[0].res.knowledge).toBe(before.knowledge);
  });
});
