import { describe, expect, it } from 'vitest';
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { GameSetup, TICK_HZ, World } from '../src/sim/world';

const setup = (): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch', devAge: 6,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks && w.winnerTeam < 0; t++) w.step([]);
}

function airbase(w: World, p = 0): number {
  const s = w.map.starts[p];
  const f = w.grid.nearestFree(s.x + 7, s.y - 6)!;
  return w.spawnAt(EntityKind.Airbase, p, f[0] * FP + 128, f[1] * FP + 128, true);
}

const alive = (w: World, id: number, kind: EntityKind) => w.ents.alive[id] === 1 && w.ents.kind[id] === kind;

describe('air', () => {
  it('planes are built parked, take off, run low on fuel and come home to refuel', () => {
    const w = new World(setup());
    const base = airbase(w);
    run(w, 1, [{ type: 'train', building: base, kind: EntityKind.Biplane, count: 1 }]);
    run(w, ENTITY_DEFS[EntityKind.Fighter].time * TICK_HZ + 5);
    const plane = [...Array(w.ents.count).keys()].find((i) => alive(w, i, EntityKind.Fighter))!;
    expect(w.ents.landed[plane]).toBe(1);
    // Fly far away and loiter: it must come back before the tank is empty.
    const far = { x: w.ents.x[base] + 30 * FP, y: w.ents.y[base] };
    run(w, 1, [{ type: 'move', ids: [plane], x: far.x, y: far.y }]);
    expect(w.ents.landed[plane]).toBe(0);
    run(w, ENTITY_DEFS[EntityKind.Fighter].fuel! * TICK_HZ + 100);
    expect(alive(w, plane, EntityKind.Fighter)).toBe(true);
    expect(w.ents.landed[plane]).toBe(1);
    run(w, 100);
    expect(w.ents.fuel[plane]).toBe(ENTITY_DEFS[EntityKind.Fighter].fuel! * TICK_HZ);
  });

  it('a plane with no airbase crashes when its fuel runs out', () => {
    const w = new World(setup());
    const s = w.map.starts[0];
    const p = w.spawnAt(EntityKind.Bomber, 0, s.x * FP, (s.y - 8) * FP);
    run(w, ENTITY_DEFS[EntityKind.Bomber].fuel! * TICK_HZ + 5, [{ type: 'move', ids: [p], x: (s.x + 20) * FP, y: s.y * FP }]);
    expect(alive(w, p, EntityKind.Bomber)).toBe(false);
  });

  it('only anti-air hits planes; helicopters also take ranged fire', () => {
    const w = new World(setup());
    const s = w.map.starts[0];
    const x = (s.x + 20) * FP, y = s.y * FP;
    const plane = w.spawnAt(EntityKind.Fighter, 1, x, y);
    const heli = w.spawnAt(EntityKind.Gunship, 1, x + FP, y);
    const rifle = w.spawnAt(EntityKind.Infantry, 0, x - 3 * FP, y);
    expect(w.canHit(rifle, plane)).toBe(false);
    expect(w.canHit(rifle, heli)).toBe(true);
    const flak = w.spawnAt(EntityKind.AAGun, 0, x - 3 * FP, y + FP);
    expect(w.canHit(flak, plane)).toBe(true);
    const bomber = w.spawnAt(EntityKind.Bomber, 0, x, y - 2 * FP);
    expect(w.canHit(bomber, plane)).toBe(false);
    expect(w.canHit(plane, bomber)).toBe(true);
  });

  it('flak shoots down bombers; bombers flatten buildings', () => {
    const w = new World(setup());
    const s = w.map.starts[1];
    const f = w.grid.nearestFree(s.x - 14, s.y)!;
    const target = w.spawnAt(EntityKind.Barracks, 1, f[0] * FP + 128, f[1] * FP + 128, true);
    airbase(w, 0);
    const bombers = [0, 1, 2].map((k) => w.spawnAt(EntityKind.HeavyBomber, 0, w.ents.x[target] - 12 * FP, w.ents.y[target] + k * FP));
    run(w, 400, [{ type: 'attack', ids: bombers, target }]);
    expect(alive(w, target, EntityKind.Barracks)).toBe(false);

    const w2 = new World(setup());
    const c = w2.map.starts[1];
    const flak = [0, 1, 2].map((k) => w2.spawnAt(EntityKind.MobileSAM, 1, (c.x - 14 + k) * FP, c.y * FP));
    const b2 = w2.spawnAt(EntityKind.Bomber, 0, (c.x - 22) * FP, c.y * FP);
    run(w2, 200, [{ type: 'move', ids: [b2], x: (c.x - 14) * FP, y: c.y * FP }]);
    expect(alive(w2, b2, EntityKind.Bomber)).toBe(false);
    void flak;
  });

  it('air combat is deterministic', () => {
    const go = () => {
      const w = new World({ ...setup(), devArmy: 3 });
      airbase(w, 0);
      const mine = [...Array(w.ents.count).keys()].filter((i) => w.ents.alive[i] && w.ents.owner[i] === 0 && ENTITY_DEFS[w.ents.kind[i]].attack && !ENTITY_DEFS[w.ents.kind[i]].building);
      const planes = [0, 1, 2, 3].map((k) => w.spawnAt(k % 2 ? EntityKind.Fighter : EntityKind.HeavyBomber, 0, w.map.starts[0].x * FP, (w.map.starts[0].y - 10 + k) * FP));
      const s = w.map.starts[1];
      run(w, 900, [{ type: 'attackMove', ids: [...mine, ...planes], x: s.x * FP, y: s.y * FP }]);
      return w.hash();
    };
    expect(go()).toBe(go());
  });

  it('a strike on parked planes hits their airbase, which takes them with it', () => {
    const w = new World(setup());
    const base = airbase(w, 1);
    const parked = [0, 1].map(() => {
      const id = w.spawnAt(EntityKind.Fighter, 1, w.ents.x[base], w.ents.y[base]);
      (w as unknown as { park(id: number, base: number): void }).park(id, base);
      return id;
    });
    airbase(w, 0);
    const bombers = [0, 1, 2, 3].map((k) => w.spawnAt(EntityKind.HeavyBomber, 0, w.ents.x[base] - 12 * FP, w.ents.y[base] + k * FP));
    run(w, 1, [{ type: 'attack', ids: bombers, target: parked[0] }]);
    expect(w.ents.attackTarget[bombers[0]]).toBe(base);
    run(w, 600);
    expect(alive(w, base, EntityKind.Airbase)).toBe(false);
    for (const p of parked) expect(alive(w, p, EntityKind.Fighter)).toBe(false);
  });

  it('bombers ordered onto an aircraft fly along instead of ignoring the order', () => {
    const w = new World(setup());
    const s = w.map.starts[0];
    airbase(w, 0);
    const x = (s.x + 20) * FP, y = s.y * FP;
    const enemy = w.spawnAt(EntityKind.Fighter, 1, x, y);
    const bomber = w.spawnAt(EntityKind.Bomber, 0, x - 10 * FP, y);
    const fighter = w.spawnAt(EntityKind.Fighter, 0, x - 10 * FP, y + FP);
    run(w, 1, [{ type: 'attack', ids: [bomber, fighter], target: enemy }]);
    expect(w.ents.attackTarget[fighter]).toBe(enemy);
    expect(w.ents.moving[bomber]).toBe(1);
  });

  it('air defence buildings shoot only aircraft, and upgrade with the age', () => {
    const w = new World({ ...setup(), devAge: 5 });
    const s = w.map.starts[0];
    const f = w.grid.nearestFree(s.x + 6, s.y + 6)!;
    const ad = w.spawnAt(EntityKind.AirDefenseGun, 0, f[0] * FP, f[1] * FP, true);
    const x = w.ents.x[ad], y = w.ents.y[ad];
    const plane = w.spawnAt(EntityKind.Bomber, 1, x + 4 * FP, y);
    const rifle = w.spawnAt(EntityKind.Rifleman, 1, x - 3 * FP, y);
    expect(w.canHit(ad, plane)).toBe(true);
    expect(w.canHit(ad, rifle)).toBe(false);
    const hp = w.ents.hp[plane];
    run(w, 30);
    expect(w.ents.alive[plane] === 0 || w.ents.hp[plane] < hp).toBe(true);
    // Each one owned makes the next dearer.
    expect(w.itemCost(0, EntityKind.AirDefenseGun).metal).toBe(145);
    // The Modern age turns it into a radar air defense; the old kind can no longer be built.
    run(w, 1, [{ type: 'train', building: [...Array(w.ents.count).keys()].find((i) => w.ents.alive[i] && w.ents.owner[i] === 0 && w.ents.kind[i] === EntityKind.Library) ?? -1, kind: 1006, count: 1 }]);
    (w as unknown as { applyTech(p: number, t: number): void }).applyTech(0, 1006);
    expect(w.ents.kind[ad]).toBe(EntityKind.RadarAirDefense);
  });
});
