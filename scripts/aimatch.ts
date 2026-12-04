// Headless AI vs AI match for tuning: npx vite-node scripts/aimatch.ts [seed] [minutes] [difficulty]
import { ENTITY_DEFS, EntityKind } from '../src/data/entities';
import { AGES } from '../src/data/ages';
import { Difficulty, World } from '../src/sim/world';

const seed = Number(process.argv[2] ?? 3);
const minutes = Number(process.argv[3] ?? 20);
const diff = (process.argv[4] ?? 'hard') as Difficulty;
const players = Number(process.argv[5] ?? 2);
const w = new World({
  seed, mapSize: 'medium', mapType: (process.argv[6] ?? 'continental') as any, startResources: 'deathmatch',
  players: Array.from({ length: players }, (_, i) => ({ nation: 'aurelia', color: i, team: i, ai: true, difficulty: diff })),
});
const t0 = performance.now();
for (let m = 1; m <= minutes; m++) {
  for (let t = 0; t < 600; t++) w.step([]);
  const rows = w.players.map((p) => {
    const e = w.ents;
    let cit = 0, army = 0, bld = 0, cities = 0;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== p.id) continue;
      const d = ENTITY_DEFS[e.kind[i]];
      if (d.building) { bld++; if (e.kind[i] === EntityKind.City) cities++; }
      else if (d.builder) cit++;
      else if (d.attack) army++;
    }
    const r = p.rates;
    return `P${p.id}${p.defeated ? ' OUT' : ''} age ${AGES[p.age].short} cit ${cit} army ${army} bld ${bld} cities ${cities} | f${r.food} t${r.timber} m${r.metal} k${r.knowledge} w${r.wealth} | kills ${p.stats.kills} lost ${p.stats.unitsLost} razed ${p.stats.buildingsRazed} cap ${p.stats.citiesCaptured}`;
  });
  console.log(`[${m}m ${((performance.now() - t0) / 1000).toFixed(1)}s]`);
  for (const r of rows) console.log('  ' + r);
  if (w.winnerTeam >= 0) { console.log(`WINNER team ${w.winnerTeam} at ${m} min`); break; }
}
