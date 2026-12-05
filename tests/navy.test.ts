import { describe, expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { checkPlacement, snapBuilding } from '../src/sim/placement';
import { GameSetup, World } from '../src/sim/world';

const setup = (seed = 4, devAge = 1): GameSetup => ({
  seed, mapSize: 'medium', mapType: 'islands', startResources: 'deathmatch', devAge,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks && w.winnerTeam < 0; t++) w.step([]);
}

const mine = (w: World, p: number, k: EntityKind) => [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.owner[i] === p && w.ents.kind[i] === k);

/** A legal dock spot for player p, scanning rings around its city. */
function dockSpot(w: World, p: number): [number, number] {
  const s = w.map.starts[p];
  for (let r = 4; r < 16; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const [x, y] = snapBuilding(EntityKind.Dock, (s.x + dx) * FP, (s.y + dy) * FP);
    if (checkPlacement(w.placement, p, EntityKind.Dock, x, y).ok) return [x, y];
  }
  throw new Error('no dock spot');
}

function withDock(w: World, p = 0): number {
  const [x, y] = dockSpot(w, p);
  return w.spawnAt(EntityKind.Dock, p, x, y, true);
}

describe('navy', () => {
  it('islands are separate land regions but share the sea', () => {
    const w = new World(setup());
    const [a, b] = w.map.starts;
    expect(w.grid.region(a.x, a.y)).not.toBe(w.grid.region(b.x, b.y));
    const dock = withDock(w);
    run(w, 1, [{ type: 'train', building: dock, kind: EntityKind.Transport, count: 1 }]);
    run(w, 140);
    const t = mine(w, 0, EntityKind.Transport)[0];
    expect(t).toBeDefined();
    expect(w.waterGrid.blockedFp(w.ents.x[t], w.ents.y[t])).toBe(false);
  });

  it('transports carry an army to another island', () => {
    const w = new World({ ...setup(), devArmy: 2 });
    const dock = withDock(w);
    run(w, 1, [{ type: 'train', building: dock, kind: EntityKind.Transport, count: 1 }]);
    run(w, 140);
    const t = mine(w, 0, EntityKind.Transport)[0];
    const army = mine(w, 0, EntityKind.Hoplite).concat(mine(w, 0, EntityKind.CompositeBowman));
    expect(army.length).toBeGreaterThanOrEqual(4);
    run(w, 400, [{ type: 'board', ids: army, transport: t }]);
    expect(w.cargo.get(t)?.length).toBe(army.length);
    expect(army.every((u) => w.ents.hidden[u] === 1)).toBe(true);
    // Sail to the enemy island and land near (but not inside) their base.
    const enemy = w.map.starts[1];
    const target = { x: (enemy.x + 12) * FP, y: enemy.y * FP };
    run(w, 1, [{ type: 'unload', transport: t, x: target.x, y: target.y }]);
    for (let i = 0; i < 1200 && w.cargo.get(t)?.length; i++) w.step([]);
    expect(w.cargo.get(t)).toBeUndefined();
    const landed = army.filter((u) => w.ents.alive[u] && !w.ents.hidden[u]);
    expect(landed.length).toBeGreaterThan(0);
    const enemyRegion = w.grid.region(enemy.x, enemy.y);
    expect(landed.every((u) => w.grid.regionNear(Math.floor(w.ents.x[u] / FP), Math.floor(w.ents.y[u] / FP), 2) === enemyRegion)).toBe(true);
  });

  it('sinking a loaded transport drowns its cargo', () => {
    const w = new World({ ...setup(), devArmy: 1 });
    const dock = withDock(w);
    run(w, 1, [{ type: 'train', building: dock, kind: EntityKind.Transport, count: 1 }]);
    run(w, 140);
    const t = mine(w, 0, EntityKind.Transport)[0];
    const army = mine(w, 0, EntityKind.Hoplite);
    run(w, 400, [{ type: 'board', ids: army, transport: t }]);
    expect(army.every((u) => w.ents.hidden[u] === 1)).toBe(true);
    const ships = [0, 1, 2].map(() => w.spawnAt(EntityKind.WarGalley, 1, w.ents.x[t] + 4 * FP, w.ents.y[t]));
    run(w, 1, [{ type: 'attack', ids: ships, target: t }], 1);
    run(w, 600);
    expect(w.ents.alive[t] === 1 && w.ents.kind[t] === EntityKind.Transport).toBe(false);
    expect(army.every((u) => !(w.ents.alive[u] && w.ents.kind[u] === EntityKind.Hoplite && w.ents.owner[u] === 0))).toBe(true);
  });

  it('melee cannot attack ships; ships bombard the shore', () => {
    const w = new World(setup());
    const dock = withDock(w);
    const spear = w.spawnAt(EntityKind.Hoplite, 0, w.ents.x[dock], w.ents.y[dock]);
    const ship = w.spawnAt(EntityKind.WarGalley, 1, w.ents.x[dock], w.ents.y[dock]);
    run(w, 1, [{ type: 'attack', ids: [spear], target: ship }]);
    expect(w.ents.attackTarget[spear]).toBe(-1);
    const hp0 = w.ents.hp[dock];
    // Ordered at the dock, the ship bombards it from the water.
    run(w, 1, [{ type: 'attack', ids: [ship], target: dock }], 1);
    run(w, 300);
    expect(w.ents.hp[dock]).toBeLessThan(hp0);
  });

  it('docks need water', () => {
    const w = new World(setup());
    const s = w.map.starts[0];
    const [x, y] = snapBuilding(EntityKind.Dock, s.x * FP, (s.y + 5) * FP);
    expect(checkPlacement(w.placement, 0, EntityKind.Dock, x, y).ok).toBe(false);
  });
});
