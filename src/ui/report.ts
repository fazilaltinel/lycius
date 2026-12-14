import { colorOf } from '../data/players';
import type { PlayerSnap } from '../protocol';
import { el, segmented } from './controls';

type Metric = 'score' | 'pop' | 'kills';
interface Sample { seconds: number; values: Record<Metric, number>[] }

/** Keep the start and end of even very long matches by halving the sampling rate. */
export class BattleReport {
  private points: Sample[] = [];
  private interval = 15;

  sample(seconds: number, players: PlayerSnap[], final = false) {
    const prev = this.points.at(-1);
    if (prev && seconds - prev.seconds < this.interval && !final) return;
    if (prev?.seconds === seconds) this.points.pop();
    if (this.points.length >= 480) {
      this.points = this.points.filter((_, i) => i % 2 === 0);
      this.interval *= 2;
    }
    this.points.push({ seconds, values: players.map(p => ({ score: p.score, pop: p.pop, kills: p.stats.kills })) });
  }

  chart() {
    const root = el('div', 'match-chart');
    const canvas = el('canvas');
    canvas.width = 1344;
    canvas.height = 270;
    const c = canvas.getContext('2d')!;
    const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
    const first = this.points[0], last = this.points.at(-1)!;
    const plot = (key: Metric) => {
      let peak = 1;
      for (const point of this.points) for (const v of point.values) peak = Math.max(peak, v[key]);
      const tone = getComputedStyle(document.documentElement).getPropertyValue('--text-2');
      canvas.setAttribute('aria-label', `${key} from ${clock(first.seconds)} to ${clock(last.seconds)}, maximum ${peak}`);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.fillStyle = c.strokeStyle = tone;
      c.font = '24px "Barlow Condensed", sans-serif';
      c.textAlign = 'right';
      for (const frac of [0, 0.5, 1]) {
        const y = 214 - 190 * frac;
        c.fillText(String(Math.round(peak * frac)), 72, y + 7);
        c.globalAlpha = 0.26;
        c.fillRect(86, y, 1216, 2);
        c.globalAlpha = 1;
      }
      c.textAlign = 'center';
      for (const f of [0, 0.5, 1]) c.fillText(clock(first.seconds + (last.seconds - first.seconds) * f), 86 + 1216 * f, 255);
      first.values.forEach((_, i) => {
        c.beginPath();
        c.lineWidth = 4;
        c.strokeStyle = colorOf(i).tint;
        for (const point of this.points) {
          const x = (point.seconds - first.seconds) / Math.max(0.1, last.seconds - first.seconds);
          c.lineTo(86 + 1216 * x, 214 - 190 * point.values[i][key] / peak);
        }
        c.stroke();
      });
    };
    if (this.points.length >= 2) {
      root.append(segmented([['score', 'Score'], ['pop', 'Population'], ['kills', 'Kills']], 'score', k => plot(k as Metric)), canvas);
      plot('score');
    }
    return root;
  }
}
