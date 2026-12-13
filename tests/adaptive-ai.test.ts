import { describe, expect, it } from 'vitest';
import { AiPlayer } from '../src/ai/ai';
import { ENTITY_DEFS, EntityKind as K } from '../src/data/entities';
import { TECH_BASE } from '../src/data/tech';
import type { Command } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { World } from '../src/sim/world';

function position(age = 6, mapType: 'anatolian-plateau' | 'two-continents' = 'anatolian-plateau') {
  const w = new World({
    seed: 42, mapSize: 'small', mapType, startResources: 'deathmatch', startAge: age,
    players: [0, 1].map(i => ({ nation: 'tauria', color: i, team: i, ai: false })),
  });
  const ai = new AiPlayer(w, 0, 'hard');
  const { x, y } = w.map.starts[0];
  const spawn = (kind: K, owner = 0, dx = 0, dy = 5) => w.spawnAt(kind, owner, (x + dx) * FP, (y + dy) * FP);
  const orders: Command[] = [];
  const issue = (cmd: Command) => orders.push(cmd);
  return { w, e: w.ents, ai, spawn, orders, issue, x, y };
}

describe('adaptive computer opponents', () => {
  it('adapts the opening and unit preference to national strengths', () => {
    const { w } = position(2);
    const strategy = (nation: string) => {
      w.players[0].setup.nation = nation;
      const ai = new AiPlayer(w, 0, 'hard');
      return { mix: ai['mix'](ai['view']()), start: ai['profile'].firstAttack };
    };
    const raider = strategy('kutaria'), engineer = strategy('hattora');
    expect(raider.start).toBeLessThan(engineer.start);
    expect(raider.mix.cavalry).toBeGreaterThan(engineer.mix.cavalry);
    expect(engineer.mix.siege).toBeGreaterThan(raider.mix.siege);
  });

  it('buys food before industrial goods during a famine', () => {
    const { ai, spawn, orders, issue, w } = position();
    spawn(K.Market);
    Object.assign(w.players[0].res, { wealth: w.prices[0], food: 0, metal: 0, timber: 500 });
    ai['trade'](ai['view'](), issue);
    expect(orders[0]).toEqual({ type: 'trade', resource: 'food', buy: true, lots: 1 });
  });

  it('reserves openings at workplaces and uses the next available resource', () => {
    const { ai, issue, orders, w, spawn } = position(0);
    const farm = spawn(K.Farm), camp = spawn(K.WoodCamp, 0, 5);
    for (const a of w.wild.animals) a.alive = false;
    for (let i = 0; i < 8; i++) spawn(K.Citizen);
    ai['economy'](ai['view'](), issue);
    const jobs = orders.filter(c => c.type === 'work');
    for (const b of [farm, camp]) {
      expect(jobs.filter(c => c.target === b)).toHaveLength(ENTITY_DEFS[w.ents.kind[b]].gather!.slots);
    }
    expect(new Set(jobs.flatMap(c => c.ids)).size).toBe(jobs.length);
  });

  it('counts pending training and switches to the underrepresented unit line', () => {
    const { ai, issue, orders, w, spawn } = position(0);
    const busy = spawn(K.Barracks), free = spawn(K.Barracks, 0, 5);
    w.trainQueues.set(busy, [K.Spearman, K.Spearman]);
    ai['trainArmy'](ai['view'](), issue);
    expect(orders).toContainEqual(expect.objectContaining({ type: 'train', building: free, kind: K.Bowman }));
  });

  it('reacts to visible armor without counting civilians, concealed passengers or unseen units', () => {
    const { ai, spawn, w, e } = position();
    const tanks = [spawn(K.Tank, 1), spawn(K.Tank, 1), spawn(K.Tank, 1)];
    for (let i = 0; i < 12; i++) spawn(K.Citizen, 1);
    const mix = () => ai['mix'](ai['view']());
    w.vis.visible[0].fill(0);
    const baseline = mix();
    w.vis.visible[0].fill(1);
    e.hidden[tanks[0]] = 1;
    expect(mix()).toEqual(baseline);
    e.hidden[tanks[0]] = 0;
    expect(mix().heli).toBeGreaterThan(baseline.heli);
    expect(mix().ranged).toBeGreaterThan(baseline.ranged);
  });

  it('keeps the offensive alive during a small local incursion', () => {
    const { ai, spawn, w, orders, issue, e } = position();
    for (let i = 0; i < 24; i++) spawn(K.Infantry);
    const threat = spawn(K.Infantry, 1, 1);
    w.vis.visible[0].fill(1);
    ai['mode'] = 'attack';
    const v = ai['view']();
    expect(ai['defendCities'](v, 5000, issue)).toBe(false);
    expect(orders).toHaveLength(1);
    const cmd = orders[0];
    if (cmd.type !== 'attackMove') throw Error('No defence order');
    expect([cmd.x, cmd.y]).toEqual([e.x[threat], e.y[threat]]);
    expect(cmd.ids.length).toBeGreaterThan(0);
    expect(cmd.ids.length).toBeLessThan(12);
    expect(cmd.ids.some(id => v.army.includes(id))).toBe(false);
  });

  it('regroups when a depleted wave sees a larger force outside home territory', () => {
    const { ai, spawn, w, issue, orders } = position();
    const { x, y } = w.map.starts[1];
    const survivors = [spawn(K.Infantry), spawn(K.Infantry), spawn(K.Infantry)];
    for (let i = 0; i < 5; i++) w.spawnAt(K.Infantry, 1, x * FP, (y + 5) * FP);
    w.vis.visible[0].fill(1);
    ai['mode'] = 'attack';
    ai['waveStrength'] = 10;
    ai['targetX'] = x * FP;
    ai['targetY'] = y * FP;
    ai['command'](ai['view'](), 5000, issue);
    expect(ai['mode']).toBe('build-up');
    expect(orders).toContainEqual({ type: 'move', ids: survivors, ...ai['rallyPoint'](ai['view']()) });
  });

  it('lets the pending Industrial refit finish before marching', () => {
    const { ai, spawn, w, issue } = position(4);
    const lib = spawn(K.Library);
    for (let i = 0; i < 35; i++) spawn(K.Rider);
    w.trainQueues.set(lib, [TECH_BASE + 5]);
    ai['command'](ai['view'](), 5000, issue);
    expect(ai['mode']).toBe('build-up');
    w.trainQueues.delete(lib);
    ai['command'](ai['view'](), 5010, issue);
    expect(ai['mode']).toBe('attack');
  });

  it('sends the escort with the loaded transports and leaves aircraft off the passenger list', () => {
    const { ai, spawn, w, issue, orders, e } = position(6, 'two-continents');
    const ship = spawn(K.Galley), boat = spawn(K.Transport);
    const plane = spawn(K.Fighter);
    for (let i = 0; i < 50; i++) spawn(K.Infantry);
    const { x, y } = w.map.starts[1];
    const beach = { x: x * FP, y: y * FP };
    ai['beach'] = { ...beach, region: w.grid.regionNear(x, y, 5) };
    ai['command'](ai['view'](), 5000, issue);
    const passengers = orders.find(c => c.type === 'board')?.ids ?? [];
    expect(passengers.length).toBeGreaterThan(0);
    expect(passengers).not.toContain(plane);
    expect(orders).toContainEqual({ type: 'attackMove', ids: [ship], x: e.x[boat], y: e.y[boat] });
    orders.length = 0;
    ai['command'](ai['view'](), 5010, issue);
    expect(orders).toEqual([]);
    for (const id of passengers) e.hidden[id] = 1;
    w.cargo.set(boat, passengers);
    ai['command'](ai['view'](), 5020, issue);
    expect(orders).toEqual([
      { type: 'unload', transport: boat, ...beach },
      { type: 'attackMove', ids: [ship], ...beach },
    ]);
  });

  it('lets aircraft finish returning and refuelling before assigning them again', () => {
    const { ai, spawn, w, e, orders, issue } = position();
    spawn(K.Airbase, 0, 4);
    const ready = spawn(K.Fighter), returning = spawn(K.Fighter), empty = spawn(K.Fighter);
    const enemy = spawn(K.Bomber, 1, 3);
    w.vis.visible[0].fill(1);
    e.returning[returning] = 1;
    e.fuel[empty] = 1;
    e.landed[empty] = 1;
    ai['command'](ai['view'](), 400, issue);
    expect(orders).toEqual([{ type: 'attack', ids: [ready], target: enemy }]);
  });

  it('redirects only enough nearby units to finish a weakened opponent', () => {
    const { ai, spawn, w, e, orders, issue } = position();
    const enemy = spawn(K.Infantry, 1, 2), weak = spawn(K.Infantry, 1, 3);
    e.hp[weak] = 1;
    const units = [spawn(K.Infantry), spawn(K.Infantry)];
    for (const u of units) e.attackTarget[u] = enemy;
    w.vis.visible[0].fill(1);
    ai['engagements'](ai['view'](), issue);
    expect(orders).toEqual([{ type: 'attack', ids: [units[0]], target: weak }]);
  });
});
