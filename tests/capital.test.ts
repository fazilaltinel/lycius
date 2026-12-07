import { describe, expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { CAPITAL_RETAKE_TICKS, GameSetup, World } from '../src/sim/world';

const setup = (elimination: GameSetup['elimination']): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch', elimination,
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

function run(w: World, ticks: number, cmds: StampedCommand['cmd'][] = [], player = 0) {
  w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
  for (let t = 1; t < ticks && w.winnerTeam === -1; t++) w.step([]);
}

/** Player 0 takes player 1's capital; player 1 keeps a second city so the game goes on. */
function takeCapital(elimination: GameSetup['elimination']) {
  const w = new World(setup(elimination));
  const e = w.ents;
  const cap = w.capitals[1];
  const second = w.spawnAt(EntityKind.City, 1, w.map.starts[1].x * FP, (w.map.starts[1].y + 20) * FP);
  e.hp[cap] = 40;
  const men = [0, 1, 2, 3].map((k) => w.spawnAt(EntityKind.Spearman, 0, e.x[cap] + (k - 1.5) * FP, e.y[cap] + 4 * FP));
  run(w, 100, [{ type: 'attack', ids: men, target: cap }]);
  return { w, e, cap, second };
}

describe('capital rule', () => {
  it('capital: a nation that does not retake its capital in time falls, and its cities pass to the captor', () => {
    const { w, e, cap, second } = takeCapital('standard');
    expect(e.owner[cap]).toBe(0);
    expect(w.capitalLost[1]?.city).toBe(cap);
    expect(w.players[1].defeated).toBe(false);
    run(w, CAPITAL_RETAKE_TICKS + 20);
    expect(w.players[1].defeated).toBe(true);
    expect(e.alive[second]).toBe(1);
    expect(e.owner[second]).toBe(0);
    expect(w.winnerTeam).toBe(0);
  });

  it('capital: retaken in time, it is the capital again and the countdown stops', () => {
    const { w, e, cap } = takeCapital('standard');
    e.hp[cap] = 40; // still assimilating, but its old owner may take it back
    const back = [0, 1, 2, 3].map((k) => w.spawnAt(EntityKind.Spearman, 1, e.x[cap] + (k - 1.5) * FP, e.y[cap] - 4 * FP));
    run(w, 100, [{ type: 'attack', ids: back, target: cap }], 1);
    expect(e.owner[cap]).toBe(1);
    expect(w.capitals[1]).toBe(cap);
    expect(w.capitalLost[1]).toBeNull();
    run(w, CAPITAL_RETAKE_TICKS + 20);
    expect(w.players[1].defeated).toBe(false);
  });

  it('sudden death: a nation falls the moment its capital is captured', () => {
    const { w, e, second } = takeCapital('sudden');
    expect(w.players[1].defeated).toBe(true);
    expect(e.owner[second]).toBe(0);
  });

  it('all cities (and older saves): losing the capital alone changes nothing', () => {
    const { w } = takeCapital(undefined);
    run(w, CAPITAL_RETAKE_TICKS + 20);
    expect(w.players[1].defeated).toBe(false);
  });

  it('siege cannot raze a capital', () => {
    const w = new World(setup('standard'));
    const e = w.ents;
    const cap = w.capitals[1];
    e.hp[cap] = 30;
    const cat = w.spawnAt(EntityKind.Catapult, 0, e.x[cap], e.y[cap] + 8 * FP);
    run(w, 200, [{ type: 'attack', ids: [cat], target: cap }]);
    expect(e.alive[cap]).toBe(1);
    expect(e.owner[cap]).toBe(1);
  });
});
