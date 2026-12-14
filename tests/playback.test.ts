import { expect, it } from 'vitest';
import { ReplayQueue } from '../src/net/commandQueue';
import { continueSave } from '../src/net/saves';
import { GameSetup, World } from '../src/sim/world';
import type { StampedCommand } from '../src/sim/commands';

it('plays ordered commands at their exact tick and recreates the final hash', () => {
  const setup: GameSetup = {
    seed: 9, mapSize: 'small', mapType: 'anatolian-plateau', startResources: 'deathmatch',
    players: [0,1].map(i => ({ nation: 'tauria', color: i, team: i + 1, ai: i === 1 })),
  };
  const log: StampedCommand[] = [true, false, true].map(offer => ({ tick: 20, player: 0, cmd: { type: 'pact', target: 1, offer } }));
  log.push({ tick: 500, player: 0, cmd: { type: 'surrender' } });
  const a = new World(setup), b = new World(setup);
  const view = new ReplayQueue(log);
  for (let tick = 1; tick <= 520; tick++) {
    a.step(log.filter(c => c.tick === tick));
    b.step(view.take(tick));
    if (tick % 100 === 0) expect(b.hash()).toBe(a.hash());
  }
  expect(b.winnerTeam).toBe(2);
});

it('keeps the last completed replay out of Continue', () => {
  const manual = { name: 'Saved', savedAt: 12, id: 'a', auto: false, summary: '', tick: 10 };
  expect(continueSave([{ ...manual, replay: true, id: 'b' }, manual])).toEqual(manual);
});
