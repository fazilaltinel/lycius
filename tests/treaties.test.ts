import { expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { HOLD_SECONDS, Objective, PACT_RATE } from '../src/data/treaties';
import { FP } from '../src/sim/fixed';
import { TICK_HZ, World } from '../src/sim/world';

function game(objective: Objective = 'off') {
  return new World({
    seed: 5, mapSize: 'medium', mapType: 'anatolian-plateau', startResources: 'deathmatch', objective,
    players: [1, 1, 2].map((team, i) => ({ nation: 'tauria', color: i, team, ai: false })),
  });
}

function add(w: World, owner: number, kind: EntityKind) {
  const s = w.map.starts[owner];
  const id = w.spawnAt(kind, owner, (s.x + 7) * FP, s.y * FP);
  w.ents.built[id] = 1;
  return id;
}

it('gives only to teammates, rejects overdrafts, oil before Industrial and malformed targets', () => {
  const w = game();
  const [a,b] = w.players;
  const gift = (target: number, resource: 'food' | 'oil' = 'food') =>
    w.step([{ tick: w.tick + 1, player: 0, cmd: { type: 'gift', target, resource } }]);
  a.res.food = 100;
  gift(2); gift(-1); gift(1, 'oil');
  expect([a.res.food, a.res.oil]).toEqual([100, 20000]);
  gift(1); gift(1);
  expect([a.res.food, b.res.food]).toEqual([0, 20100]);
});

it('requires mutual consent and two markets and stops earning when one partner withdraws', () => {
  const w = game();
  add(w, 0, EntityKind.Market);
  const pact = (player: number, offer: boolean) =>
    w.step([{ tick: w.tick + 1, player, cmd: { type: 'pact', target: 2 - player, offer } }]);
  pact(0, true);
  const before = w.players[0].rawRates.wealth;
  pact(2, true);
  expect(w.players[0].rawRates.wealth).toBe(before);
  add(w, 2, EntityKind.Market);
  w.step([]);
  expect(w.players[0].rawRates.wealth).toBe(before + PACT_RATE);
  pact(0, false);
  expect(w.players[0].rawRates.wealth).toBe(before);
});

it('shares wonder control between allies and resets the clock after a loss', () => {
  const w = game('wonders');
  add(w, 0, EntityKind.Pyramids);
  const id = add(w, 1, EntityKind.Colossus);
  const seconds = (n: number) => { for (let i = 0; i < TICK_HZ * n; i++) w.step([]); };
  seconds(10);
  expect(w.players[1].held).toBe(10);
  w.ents.owner[id] = 2;
  seconds(1);
  expect(w.players[0].held).toBe(0);
  w.ents.owner[id] = 1;
  seconds(HOLD_SECONDS - 1);
  expect(w.winnerTeam).toBe(-1);
  seconds(1);
  expect(w.events.at(-1)).toMatchObject({ t: 'victory', team: 1, reason: 'wonders' });
});

it('counts rare deposits in team territory and hashes the active objective', () => {
  const w = game('dominion');
  expect(w.hash()).not.toBe(game().hash());
  w.territory.ownerAt = () => 2;
  for (let i = 0; i < TICK_HZ; i++) w.step([]);
  expect(w.players[2].held).toBe(1);
});
