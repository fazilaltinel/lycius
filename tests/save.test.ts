import { describe, expect, it } from 'vitest';
import { continueSave, readSave } from '../src/net/saves';
import { EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { World } from '../src/sim/world';

describe('save and load by replay', () => {
  it('does not open a completed recording left by the development build', async () => {
    const manual = { name: 'Saved', savedAt: 12, id: 'a', auto: false, summary: '', tick: 10 };
    const finished = { ...manual, id: 'last-replay', savedAt: 14 };
    expect(continueSave([finished, manual])).toEqual(manual);
    expect(continueSave([finished])).toBeNull();
    expect(await readSave(finished.id)).toBeNull();
  });

  it('replaying the command log rebuilds the same world, AI included', () => {
    const setup = {
      seed: 21, mapSize: 'medium' as const, mapType: 'continental' as const, startResources: 'deathmatch' as const,
      players: [
        { nation: 'aurelia', color: 0, team: 1, ai: false },
        { nation: 'varka', color: 1, team: 2, ai: true, difficulty: 'hard' as const },
      ],
    };
    const live = new World(setup);
    const log: StampedCommand[] = [];
    const cits = [...Array(live.ents.count).keys()].filter((i) => live.ents.owner[i] === 0 && live.ents.kind[i] === EntityKind.Citizen);
    const city = [...Array(live.ents.count).keys()].find((i) => live.ents.owner[i] === 0 && live.ents.kind[i] === EntityKind.City)!;
    const script: Record<number, StampedCommand['cmd']> = {
      5: { type: 'move', ids: cits.slice(0, 2), x: live.ents.x[city] + 6 * FP, y: live.ents.y[city] },
      40: { type: 'train', building: city, kind: EntityKind.Citizen, count: 3 },
      300: { type: 'move', ids: cits, x: live.ents.x[city] - 5 * FP, y: live.ents.y[city] + 5 * FP },
    };
    for (let t = 0; t < 3000; t++) {
      const cmd = script[t];
      const now = cmd ? [{ tick: live.tick + 1, player: 0, cmd }] : [];
      log.push(...now);
      live.step(now);
    }
    const replay = new World(setup);
    let k = 0;
    while (replay.tick < live.tick) {
      const now: StampedCommand[] = [];
      while (k < log.length && log[k].tick === replay.tick + 1) now.push(log[k++]);
      replay.step(now);
    }
    expect(replay.hash()).toBe(live.hash());
    // JSON round trip of the log (what IndexedDB stores) changes nothing.
    const again = new World(JSON.parse(JSON.stringify(setup)));
    const log2: StampedCommand[] = JSON.parse(JSON.stringify(log));
    k = 0;
    while (again.tick < live.tick) {
      const now: StampedCommand[] = [];
      while (k < log2.length && log2[k].tick === again.tick + 1) now.push(log2[k++]);
      again.step(now);
    }
    expect(again.hash()).toBe(live.hash());
  });
});
