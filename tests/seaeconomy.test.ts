import { describe, expect, it } from 'vitest';
import { EntityKind, FISH_FOOD } from '../src/data/entities';
import { DepositKind, RARE_INCOME, Terrain } from '../src/data/terrain';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { checkPlacement, snapBuilding } from '../src/sim/placement';
import { GameSetup, World } from '../src/sim/world';

const setup = (mapType: string, devAge = 1, seed = 4): GameSetup => ({
  seed, mapSize: 'medium', mapType, startResources: 'deathmatch', devAge,
  players: [0, 1].map((i) => ({ nation: 'tauria', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks; t++) w.step([]);
}
const mine = (w: World, p: number, k: EntityKind) => [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.owner[i] === p && w.ents.kind[i] === k);

function dock(w: World, p = 0): number {
  const s = w.map.starts[p];
  for (let r = 3; r < 16; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const [x, y] = snapBuilding(EntityKind.Dock, (s.x + dx) * FP, (s.y + dy) * FP);
    if (checkPlacement(w.placement, p, EntityKind.Dock, x, y).ok) return w.spawnAt(EntityKind.Dock, p, x, y, true);
  }
  throw new Error('no dock spot');
}

describe('sea economy, ruins and rare resources', () => {
  it('fishing boats find fish on their own and bring in food', () => {
    const w = new World(setup('aegean-shores'));
    const d = dock(w);
    run(w, 1, [{ type: 'train', building: d, kind: EntityKind.FishingBoat, count: 2 }]);
    run(w, 900);
    const boats = mine(w, 0, EntityKind.FishingBoat);
    expect(boats.length).toBe(2);
    const spots = boats.map((b) => w.fishing.get(b));
    expect(new Set(spots).size).toBe(2); // one boat per spot
    for (const s of spots) expect([DepositKind.Fish, DepositKind.Whale]).toContain(w.map.deposits[s!].kind);
    expect(boats.every((b) => w.ents.working[b] === 1)).toBe(true);
    expect(w.players[0].rawRates.food).toBeGreaterThanOrEqual(FISH_FOOD);
  });

  it('oil platforms rise by themselves over offshore oil near a dock, and pump with no crew', () => {
    const w = new World(setup('aegean-shores', 5));
    const S = w.map.size;
    const field = w.map.deposits.find((o) => o.kind === DepositKind.Oil && w.map.terrain[o.y * S + o.x] <= Terrain.Shallows);
    expect(field).toBeTruthy();
    // A dock on the nearest shore (spawned directly: borders do not matter here).
    let best: [number, number] | null = null, bd = Infinity;
    for (let y = 2; y < S - 2; y++) for (let x = 2; x < S - 2; x++) {
      if (w.map.terrain[y * S + x] !== Terrain.Grass && w.map.terrain[y * S + x] !== Terrain.Beach) continue;
      const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => w.map.terrain[(y + oy) * S + x + ox] <= Terrain.Shallows);
      const d = Math.hypot(x - field!.x, y - field!.y);
      if (wet && d < bd) { bd = d; best = [x, y]; }
    }
    expect(bd).toBeLessThan(20);
    w.spawnAt(EntityKind.Dock, 0, best![0] * FP + FP / 2, best![1] * FP + FP / 2, true);
    let spot: [number, number] | null = null;
    for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const p = snapBuilding(EntityKind.OilPlatform, (field!.x + ox) * FP, (field!.y + oy) * FP);
      if (checkPlacement(w.placement, 0, EntityKind.OilPlatform, p[0], p[1]).ok) { spot = p; break; }
    }
    expect(spot).toBeTruthy();
    run(w, 1, [{ type: 'build', ids: [], kind: EntityKind.OilPlatform, x: spot![0], y: spot![1] }]);
    const pf = mine(w, 0, EntityKind.OilPlatform)[0];
    expect(pf).toBeDefined();
    run(w, 400);
    expect(w.ents.built[pf]).toBe(1);
    expect(w.players[0].rawRates.oil).toBeGreaterThanOrEqual(90);
  });

  it('ruins pay the first unit to reach them, once, in the resource you have least of', () => {
    const w = new World(setup('syrian-desert'));
    const i = w.map.deposits.findIndex((d) => d.kind === DepositKind.Ruins);
    const r = w.map.deposits[i];
    w.players[0].res.timber = 10;
    const scout = mine(w, 0, EntityKind.Scout)[0];
    run(w, 1, [{ type: 'move', ids: [scout], x: r.x * FP + FP / 2, y: r.y * FP + FP / 2 }]);
    for (let t = 0; t < 3000 && !w.ruinsTaken.has(i); t++) w.step([]);
    expect(w.ruinsTaken.has(i)).toBe(true);
    expect(w.players[0].res.timber).toBeGreaterThan(10);
  });

  it('cities can be founded on unclaimed land (another island), never in a rival\'s borders', () => {
    const w = new World(setup('cyclades'));
    const S = w.map.size;
    // A spot on an unclaimed island where a city fits.
    let spot: [number, number] | null = null;
    for (let y = 4; y < S - 4 && !spot; y++) for (let x = 4; x < S - 4 && !spot; x++) {
      if (w.territory.ownerAt(x, y) !== -1 || w.map.terrain[y * S + x] === Terrain.Beach) continue;
      const p = snapBuilding(EntityKind.City, x * FP + FP / 2, y * FP + FP / 2);
      if (checkPlacement(w.placement, 0, EntityKind.City, p[0], p[1]).ok) spot = p;
    }
    expect(spot).toBeTruthy();
    // Not other buildings out there.
    expect(checkPlacement(w.placement, 0, EntityKind.Barracks, spot![0], spot![1]).ok).toBe(false);
    // A citizen landed there founds the city; its borders follow.
    const cit = w.spawnAt(EntityKind.Citizen, 0, spot![0] + 3 * FP, spot![1]);
    run(w, 1, [{ type: 'build', ids: [cit], kind: EntityKind.City, x: spot![0], y: spot![1] }]);
    const city = mine(w, 0, EntityKind.City).find((c) => w.ents.x[c] === spot![0] && w.ents.y[c] === spot![1]);
    expect(city).toBeDefined();
    run(w, 1500);
    expect(w.ents.built[city!]).toBe(1);
    expect(w.territory.ownerAt(Math.floor(spot![0] / FP), Math.floor(spot![1] / FP))).toBe(0);
    // A rival's land stays closed.
    const s1 = w.map.starts[1];
    const inRival = snapBuilding(EntityKind.City, (s1.x + 9) * FP, s1.y * FP);
    expect(checkPlacement(w.placement, 0, EntityKind.City, inRival[0], inRival[1]).ok).toBe(false);
  });

  it('rare resources pay while inside your borders', () => {
    const w = new World(setup('pontic-forests'));
    run(w, 2);
    const owned = w.map.deposits.filter((d) => RARE_INCOME[d.kind] && w.territory.ownerAt(d.x, d.y) === 0);
    expect(owned.length).toBeGreaterThanOrEqual(1); // every start gets one in its home on this map
    const wealth = owned.reduce((a, d) => a + (RARE_INCOME[d.kind]!.wealth ?? 0), 0);
    expect(w.players[0].rawRates.wealth).toBeGreaterThanOrEqual(wealth);
  });
});
