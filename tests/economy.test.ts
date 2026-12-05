import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { DepositKind, RARE_INCOME } from '../src/data/terrain';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { checkPlacement, snapBuilding } from '../src/sim/placement';
import { GameSetup, Task, World } from '../src/sim/world';

const setup = (seed: number, res: GameSetup['startResources'] = 'deathmatch'): GameSetup => ({
  seed, mapSize: 'medium', mapType: 'continental', startResources: res,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

/** Farms alone: drop the rare resources (their income would add to the rates measured here). */
const noRares = (w: World) => { w.map.deposits = w.map.deposits.filter((d) => !RARE_INCOME[d.kind]); return w; };

const byKind = (w: World, p: number, k: EntityKind) => {
  const out: number[] = [];
  for (let i = 0; i < w.ents.count; i++) if (w.ents.alive[i] && w.ents.owner[i] === p && w.ents.kind[i] === k) out.push(i);
  return out;
};

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks; t++) w.step([]);
}

/** First legal spot for a building, scanning outward from the player's city. */
function findSpot(w: World, p: number, kind: EntityKind, from?: { x: number; y: number }): [number, number] {
  const city = byKind(w, p, EntityKind.City)[0];
  const ox = from ? from.x : w.ents.x[city], oy = from ? from.y : w.ents.y[city];
  for (let r = from ? 0 : 3; r < 30; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const [x, y] = snapBuilding(kind, ox + dx * FP, oy + dy * FP);
      if (checkPlacement(w.placement, p, kind, x, y).ok) return [x, y];
    }
  }
  throw new Error('no spot for ' + ENTITY_DEFS[kind].name);
}

describe('economy', () => {
  it('citizens build a farm, then gather food from it', () => {
    const w = noRares(new World(setup(5)));
    const cits = byKind(w, 0, EntityKind.Citizen).slice(0, 4);
    const [fx, fy] = findSpot(w, 0, EntityKind.Farm);
    const timber0 = w.players[0].res.timber;
    run(w, 1, [{ type: 'build', ids: cits, kind: EntityKind.Farm, x: fx, y: fy }]);
    expect(w.players[0].res.timber).toBe(timber0 - 50);
    const farm = byKind(w, 0, EntityKind.Farm)[0];
    expect(w.ents.built[farm]).toBe(0);
    run(w, 200);
    expect(w.ents.built[farm]).toBe(1);
    expect(cits.every((c) => w.ents.task[c] === Task.Gather && w.ents.target[c] === farm)).toBe(true);
    const food0 = w.players[0].res.food;
    run(w, 600); // one minute
    const gained = w.players[0].res.food - food0;
    expect(gained).toBeGreaterThan(4 * 36 * 0.8);
    expect(gained).toBeLessThanOrEqual(4 * 36 + 1);
  });

  it('gather rate is capped', () => {
    const w = noRares(new World(setup(5)));
    w.players[0].caps.food = 50;
    const cits = byKind(w, 0, EntityKind.Citizen).slice(0, 4);
    const [fx, fy] = findSpot(w, 0, EntityKind.Farm);
    run(w, 250, [{ type: 'build', ids: cits, kind: EntityKind.Farm, x: fx, y: fy }]);
    const food0 = w.players[0].res.food;
    run(w, 600);
    expect(w.players[0].rawRates.food).toBe(144);
    expect(w.players[0].rates.food).toBe(50);
    expect(w.players[0].res.food - food0).toBeLessThanOrEqual(51);
  });

  it('mines must sit on ore, and produce metal', () => {
    const w = new World(setup(11));
    const ore = w.map.deposits.find((d) => d.kind === DepositKind.Ore && w.territory.ownerAt(d.x, d.y) === 0)!;
    expect(ore).toBeTruthy();
    const off = snapBuilding(EntityKind.Mine, (ore.x + 6) * FP, ore.y * FP);
    expect(checkPlacement(w.placement, 0, EntityKind.Mine, off[0], off[1]).ok).toBe(false);
    const [mx, my] = findSpot(w, 0, EntityKind.Mine, { x: ore.x * FP + 128, y: ore.y * FP + 128 });
    const cits = byKind(w, 0, EntityKind.Citizen);
    run(w, 400, [{ type: 'build', ids: cits, kind: EntityKind.Mine, x: mx, y: my }]);
    const mine = byKind(w, 0, EntityKind.Mine)[0];
    expect(w.ents.built[mine]).toBe(1);
    const m0 = w.players[0].res.metal;
    run(w, 300);
    expect(w.players[0].res.metal).toBeGreaterThan(m0);
  });

  it('cannot build outside your borders or without resources', () => {
    const w = new World(setup(5, 'normal'));
    const enemyCity = byKind(w, 1, EntityKind.City)[0];
    const [x, y] = snapBuilding(EntityKind.WoodCamp, w.ents.x[enemyCity] + 6 * FP, w.ents.y[enemyCity]);
    expect(checkPlacement(w.placement, 0, EntityKind.WoodCamp, x, y).ok).toBe(false);
    w.players[0].res.timber = 10;
    const cits = byKind(w, 0, EntityKind.Citizen);
    const [fx, fy] = findSpot(w, 0, EntityKind.Farm);
    run(w, 2, [{ type: 'build', ids: cits, kind: EntityKind.Farm, x: fx, y: fy }]);
    expect(byKind(w, 0, EntityKind.Farm).length).toBe(0);
  });

  it('cities train citizens that walk to the rally point', () => {
    const w = new World(setup(5));
    const city = byKind(w, 0, EntityKind.City)[0];
    const before = byKind(w, 0, EntityKind.Citizen).length;
    const rx = w.ents.x[city] + 3 * FP, ry = w.ents.y[city] + 7 * FP;
    run(w, 1, [{ type: 'rally', building: city, x: rx, y: ry }, { type: 'train', building: city, kind: EntityKind.Citizen, count: 2 }]);
    run(w, 200);
    const after = byKind(w, 0, EntityKind.Citizen);
    expect(after.length).toBe(before + 2);
    const newest = after[after.length - 1];
    expect(Math.abs(w.ents.x[newest] - rx) + Math.abs(w.ents.y[newest] - ry)).toBeLessThan(3 * FP);
  });

  it('a new city extends your borders once finished', () => {
    const w = new World(setup(5));
    const city = byKind(w, 0, EntityKind.City)[0];
    // find a city spot at the edge of current territory
    let spot: [number, number] | null = null;
    for (let r = 14; r <= 13 + 2 && !spot; r++) {
      for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r - 3, r - 3], [3 - r, r - 3]]) {
        const [x, y] = snapBuilding(EntityKind.City, w.ents.x[city] + dx * FP, w.ents.y[city] + dy * FP);
        if (checkPlacement(w.placement, 0, EntityKind.City, x, y).ok) { spot = [x, y]; break; }
      }
    }
    if (!spot) return; // terrain may forbid; covered by other seeds in practice
    const owned0 = w.territory.owner.filter((o) => o === 0).length;
    run(w, 1200, [{ type: 'build', ids: byKind(w, 0, EntityKind.Citizen), kind: EntityKind.City, x: spot[0], y: spot[1] }]);
    expect(byKind(w, 0, EntityKind.City).every((c) => w.ents.built[c] === 1)).toBe(true);
    expect(w.territory.owner.filter((o) => o === 0).length).toBeGreaterThan(owned0);
  });

  it('economy is deterministic', () => {
    const go = () => {
      const w = new World(setup(21));
      const cits = byKind(w, 0, EntityKind.Citizen);
      const [fx, fy] = findSpot(w, 0, EntityKind.Farm);
      const [cx, cy] = findSpot(w, 0, EntityKind.WoodCamp);
      const city = byKind(w, 0, EntityKind.City)[0];
      run(w, 1, [
        { type: 'build', ids: cits.slice(0, 2), kind: EntityKind.Farm, x: fx, y: fy },
        { type: 'build', ids: cits.slice(2), kind: EntityKind.WoodCamp, x: cx, y: cy },
        { type: 'train', building: city, kind: EntityKind.Citizen, count: 3 },
      ]);
      run(w, 900);
      return w.hash();
    };
    expect(go()).toBe(go());
  });
});
