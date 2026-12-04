import { describe, expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { ANIMALS, HUNTERS_PER_ANIMAL } from '../src/data/animals';
import { FP } from '../src/sim/fixed';
import { World } from '../src/sim/world';

const game = (seed = 3, ai = false) =>
  new World({
    seed, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch',
    players: [
      { nation: 'aurelia', color: 0, team: 1, ai, difficulty: 'moderate' },
      { nation: 'ironmark', color: 1, team: 2, ai, difficulty: 'moderate' },
    ],
  });

const citizens = (w: World, p: number) => {
  const out: number[] = [];
  for (let i = 0; i < w.ents.count; i++) if (w.ents.alive[i] && w.ents.owner[i] === p && w.ents.kind[i] === EntityKind.Citizen) out.push(i);
  return out;
};

describe('wildlife', () => {
  it('spawns a few herds away from the starts, reachable by land', () => {
    const w = game();
    const herds = new Set(w.wild.animals.map((a) => `${a.hx},${a.hy}`));
    expect(herds.size).toBeGreaterThanOrEqual(3);
    for (const a of w.wild.animals) {
      for (const s of w.map.starts) expect((a.hx / FP - s.x) ** 2 + (a.hy / FP - s.y) ** 2).toBeGreaterThan(17 * 17);
      expect(w.grid.blockedFp(a.x, a.y)).toBe(false);
    }
  });

  it('animals wander near home, deterministically', () => {
    const a = game(), b = game();
    for (let t = 0; t < 600; t++) { a.step([]); b.step([]); }
    expect(a.hash()).toBe(b.hash());
    for (const x of a.wild.animals) expect(Math.abs(x.x - x.hx)).toBeLessThanOrEqual(4 * FP);
  });

  it('a hunted animal pays all its food at once, outside the gather rate', () => {
    const w = game();
    const ids = citizens(w, 0).slice(0, HUNTERS_PER_ANIMAL + 1);
    w.step([{ tick: 0, player: 0, cmd: { type: 'hunt', ids, animal: 0 } }]);
    // One too many for this animal: the last goes to another in the herd (or stays put).
    const food0 = w.players[0].res.food;
    let seenRate = 0;
    for (let t = 0; t < 6000 && w.wild.animals[0].alive; t++) { w.step([]); seenRate = Math.max(seenRate, w.players[0].rawRates.food); }
    expect(w.wild.animals[0].alive).toBe(false);
    expect(w.players[0].res.food).toBe(food0 + ANIMALS[w.wild.animals[0].kind].food);
    expect(seenRate).toBe(0);
  });

  it('the AI hunts herds it can see near its cities', () => {
    const w = game(3, true);
    // Plant a herd next to an AI city so it is in sight.
    const s = w.map.starts[1];
    const a = w.wild.animals[0];
    a.x = a.hx = a.tx = (s.x + 6) * FP + FP / 2;
    a.y = a.hy = a.ty = s.y * FP + FP / 2;
    let hunted = false;
    for (let t = 0; t < 3000 && !hunted; t++) {
      w.step([]);
      for (const c of citizens(w, 1)) if (w.ents.task[c] === 3) hunted = true;
    }
    expect(hunted).toBe(true);
  });
});
