import { describe, expect, it } from 'vitest';
import { EntityKind } from '../src/data/entities';
import { BASE_PRICE, PRICE_DRIFT_EVERY, PRICE_STEP, sellPrice, TRADE_RESOURCES } from '../src/data/market';
import { StampedCommand } from '../src/sim/commands';
import { FP } from '../src/sim/fixed';
import { GameSetup, World } from '../src/sim/world';

const setup = (): GameSetup => ({
  seed: 5, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch',
  players: [0, 1].map((i) => ({ nation: 'aurelia', color: i, team: i, ai: false })),
});

const step = (w: World, cmds: StampedCommand['cmd'][] = [], player = 0) => w.step(cmds.map((cmd) => ({ tick: w.tick + 1, player, cmd })));
const timber = TRADE_RESOURCES.indexOf('timber');

function withMarket() {
  const w = new World(setup());
  const c = w.capitals[0];
  w.spawnAt(EntityKind.Market, 0, w.ents.x[c] + 8 * FP, w.ents.y[c]);
  step(w); // off the price-drift tick
  return w;
}

describe('market', () => {
  it('buying raises the shared price, selling lowers it and pays less', () => {
    const w = withMarket();
    const pl = w.players[0];
    const wealth0 = pl.res.wealth, timber0 = pl.res.timber;
    step(w, [{ type: 'trade', resource: 'timber', buy: true, lots: 3 }]);
    expect(pl.res.timber).toBe(timber0 + 300);
    expect(pl.res.wealth).toBe(wealth0 - (BASE_PRICE * 3 + PRICE_STEP * 3));
    expect(w.prices[timber]).toBe(BASE_PRICE + 3 * PRICE_STEP);
    const before = pl.res.wealth, price = w.prices[timber];
    step(w, [{ type: 'trade', resource: 'timber', buy: false, lots: 1 }]);
    expect(pl.res.wealth).toBe(before + sellPrice(price));
    expect(w.prices[timber]).toBe(price - PRICE_STEP);
  });

  it('prices drift back to the base', () => {
    const w = withMarket();
    step(w, [{ type: 'trade', resource: 'food', buy: true, lots: 5 }]);
    const food = TRADE_RESOURCES.indexOf('food');
    expect(w.prices[food]).toBe(BASE_PRICE + 5 * PRICE_STEP);
    for (let t = 0; t < PRICE_DRIFT_EVERY * 5 * PRICE_STEP + 10; t++) step(w);
    expect(w.prices[food]).toBe(BASE_PRICE);
  });

  it('needs a market of your own, no embargo, and the Industrial age for oil', () => {
    const none = new World(setup());
    const t0 = none.players[0].res.timber;
    step(none, [{ type: 'trade', resource: 'timber', buy: true, lots: 1 }]);
    expect(none.players[0].res.timber).toBe(t0);

    const w = withMarket();
    const oil0 = w.players[0].res.oil;
    step(w, [{ type: 'trade', resource: 'oil', buy: true, lots: 1 }]);
    expect(w.players[0].res.oil).toBe(oil0);

    w.players[0].embargoUntil = w.tick + 1000;
    const t1 = w.players[0].res.timber;
    step(w, [{ type: 'trade', resource: 'timber', buy: true, lots: 1 }]);
    expect(w.players[0].res.timber).toBe(t1);
  });
});
