import { describe, expect, it } from 'vitest';
import { LockstepQueue } from '../src/net/commandQueue';
import { Command } from '../src/sim/commands';
import { GameSetup, World } from '../src/sim/world';
import { setupFromRoom } from '../src/ui/mplobby';

const setup = (): GameSetup => ({
  seed: 9, mapSize: 'small', mapType: 'anatolian-plateau', startResources: 'deathmatch',
  players: [0, 1].map((i) => ({ nation: 'tauria', color: i, team: i + 1, ai: false })),
});

describe('online play', () => {
  it('keeps all seats in relay order and reserves explicit nation choices', () => {
    const slots = [1, 2, 3].map(team => ({
      kind: 'human' as const, name: 'Seat ' + team, nation: '', color: team, team, ready: true,
    }));
    slots[2].nation = 'tauria';
    const game = setupFromRoom(slots, { observer: 0, objective: 'dominion' });
    expect(game.players.map(p => p.name)).toEqual(['Seat 1', 'Seat 2', 'Seat 3']);
    expect(game.players[2].nation).toBe('tauria');
    expect(new Set(game.players.map(p => p.nation)).size).toBe(3);
    expect(game.objective).toBe('dominion');
  });

  it('a tick waits for its turn from the server', () => {
    const q = new LockstepQueue(2);
    expect(q.take(1)).toBeNull();
    q.receive(1, [[1, { type: 'stop', ids: [] } as Command]]);
    expect(q.take(1)).toEqual([{ tick: 1, player: 1, cmd: { type: 'stop', ids: [] } }]);
    expect(q.take(1)).toBeNull();
  });

  it('drops commands for players that do not exist or without a type', () => {
    const q = new LockstepQueue(2);
    q.receive(1, [[5, { type: 'stop', ids: [] } as Command], [0, {} as Command], [1, { type: 'stop', ids: [] } as Command]]);
    expect(q.take(1)!.map((c) => c.player)).toEqual([1]);
  });

  it('a malformed command from another machine is ignored, the same way everywhere', () => {
    const a = new World(setup()), b = new World(setup());
    const bad = [{ tick: 1, player: 0, cmd: { type: 'move', ids: 'not a list', x: 'x' } as unknown as Command }];
    expect(() => a.step(bad)).not.toThrow();
    b.step(bad);
    for (let t = 0; t < 50; t++) { a.step([]); b.step([]); }
    expect(a.hash()).toBe(b.hash());
  });

  it('turns a room into the same game setup on every machine, with bad settings made safe', () => {
    const slots = [
      { kind: 'human' as const, name: 'Ada', nation: 'lydora', color: 3, team: 1, ready: true },
      { kind: 'ai' as const, name: 'Computer 1', nation: '', color: 20, team: 9, difficulty: 'impossible', ready: true },
    ];
    const s = setupFromRoom(slots, { mapType: 'no-such-map', mapSize: 'huge', seed: -4, nukesAfter: 40 });
    expect(s.mapType).toBe('anatolian-plateau');
    expect(s.mapSize).toBe('medium');
    expect(s.seed).toBe(1);
    expect(s.nukesAfter).toBe(40);
    expect(s.peaceMinutes).toBeUndefined();
    expect(setupFromRoom(slots, { peaceMinutes: 10 }).peaceMinutes).toBe(10);
    expect(setupFromRoom(slots, { peaceMinutes: 999 }).peaceMinutes).toBeUndefined();
    expect(s.players[0]).toMatchObject({ name: 'Ada', nation: 'lydora', color: 3, team: 1, ai: false });
    expect(s.players[1]).toMatchObject({ ai: true, difficulty: 'moderate', team: 4, color: 4 });
    expect(setupFromRoom(slots, { mapType: 'cyclades', seed: 77 })).toEqual(setupFromRoom(slots, { mapType: 'cyclades', seed: 77 }));
  });

  it('fills in missed turns after a reconnect: listed ones with their commands, the rest empty', () => {
    const q = new LockstepQueue(2);
    q.receiveRange(0, 4, [[2, [[1, { type: 'stop', ids: [] } as Command]]]]);
    expect(q.take(1)).toEqual([]);
    expect(q.take(2)).toEqual([{ tick: 2, player: 1, cmd: { type: 'stop', ids: [] } }]);
    expect(q.take(3)).toEqual([]);
    expect(q.take(4)).toEqual([]);
    expect(q.take(5)).toBeNull();
    expect(q.latest).toBe(4);
  });
});
