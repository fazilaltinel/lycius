// Difficulty ladder: each pairing plays several seeds; the stronger AI should usually win.
// npx vite-node scripts/balance.ts
import { Difficulty, World } from '../src/sim/world';
import { NATIONS } from '../src/data/nations';

const pairs: [Difficulty, Difficulty][] = [['moderate', 'easy'], ['hard', 'moderate'], ['tough', 'hard']];
const nationWins: Record<string, [number, number]> = {};
for (const [strong, weak] of pairs) {
  let wins = 0, games = 0, totalMin = 0;
  for (let game = 0; game < 12; game++) {
    // Every map is played from both sides so start position cannot decide it.
    const seed = 1 + (game >> 1);
    const flip = game % 2 === 1;
    // Same nation on both sides: this measures difficulty only.
    const nA = 'aurelia', nB = 'aurelia';
    const w = new World({
      seed, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch', timeLimit: 40,
      players: [
        { nation: nA, color: 0, team: 0, ai: true, difficulty: flip ? weak : strong },
        { nation: nB, color: 1, team: 1, ai: true, difficulty: flip ? strong : weak },
      ],
    });
    while (w.winnerTeam === -1 && w.tick < 40 * 600 + 5) w.step([]);
    games++;
    totalMin += w.tick / 600;
    const strongTeam = flip ? 1 : 0;
    if (w.winnerTeam === strongTeam) wins++;
    for (const [team, nation] of [[0, nA], [1, nB]] as const) {
      nationWins[nation] ??= [0, 0];
      nationWins[nation][1]++;
      if (w.winnerTeam === team) nationWins[nation][0]++;
    }
  }
  console.log(`${strong} vs ${weak}: ${wins}/${games} wins for ${strong}, avg ${(totalMin / games).toFixed(1)} min`);
}
// Nations: every nation plays every other at the same difficulty, both sides.
const record: Record<string, number> = {};
for (const a of NATIONS) for (const b of NATIONS) {
  if (a.id >= b.id) continue;
  for (const seed of [1, 2]) {
    const flip = seed === 2;
    const w = new World({
      seed: seed + 10, mapSize: 'medium', mapType: 'continental', startResources: 'deathmatch', timeLimit: 40,
      players: [flip ? b : a, flip ? a : b].map((n, i) => ({ nation: n.id, color: i, team: i, ai: true, difficulty: 'hard' as Difficulty })),
    });
    while (w.winnerTeam === -1 && w.tick < 40 * 600 + 5) w.step([]);
    const winner = w.winnerTeam === 0 ? (flip ? b : a) : w.winnerTeam === 1 ? (flip ? a : b) : null;
    if (winner) record[winner.name] = (record[winner.name] ?? 0) + 1;
  }
}
console.log('nation wins (of 10 games each):', JSON.stringify(record));
void nationWins;
