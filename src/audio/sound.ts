import { settings } from '../ui/settings';

/**
 * Procedural audio: every sound is synthesized with WebAudio, so the game
 * ships no audio files. Sounds near the camera play louder; far ones fade
 * out. A slow generative pad plays as music.
 */
export type Sfx =
  | 'click' | 'select' | 'order' | 'build' | 'complete' | 'train'
  | 'sword' | 'arrow' | 'gun' | 'cannon' | 'explosion' | 'death'
  | 'alert' | 'age' | 'research' | 'launch' | 'nuke' | 'victory' | 'defeat';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private listener = { x: 0, z: 0, range: 60 };
  /** Per-sound rate limit (ms), so a battle does not turn into noise. */
  private last = new Map<string, number>();
  private musicTimer = 0;

  /** Browsers only allow audio after a user gesture: call from any click. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.sfxBus = this.ctx.createGain();
    this.musicBus = this.ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus.connect(this.master);
    // Gentle limiter so explosions never clip.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    this.master.connect(comp).connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    settings.watch((s) => {
      const t = this.ctx!.currentTime;
      this.master.gain.setTargetAtTime(s.master, t, 0.05);
      this.sfxBus.gain.setTargetAtTime(s.sfx, t, 0.05);
      this.musicBus.gain.setTargetAtTime(s.music * 0.5, t, 0.2);
    });
    this.startMusic();
  }

  setListener(x: number, z: number, range: number) {
    this.listener = { x, z, range };
  }

  /** Play a sound; with a position it is attenuated by distance from the camera. */
  play(name: Sfx, pos?: { x: number; z: number }, minGapMs = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = performance.now();
    const gap = minGapMs || DEFAULT_GAP[name] || 0;
    if (gap && now - (this.last.get(name) ?? -1e9) < gap) return;
    let vol = 1;
    if (pos) {
      const d = Math.hypot(pos.x - this.listener.x, pos.z - this.listener.z);
      vol = Math.max(0, 1 - d / this.listener.range);
      if (vol < 0.05) return;
    }
    this.last.set(name, now);
    const out = ctx.createGain();
    out.gain.value = vol;
    out.connect(this.sfxBus);
    RECIPES[name](ctx, out, this.noise);
  }

  // ------------------------------------------------------------ music

  /** Slow modal pad: a few soft voices drifting through a Dorian scale. */
  private startMusic() {
    const ctx = this.ctx!;
    const root = 110; // A2
    const scale = [0, 2, 3, 5, 7, 9, 10, 12, 14, 15];
    const chordAt = (i: number) => [0, 2, 4].map((k) => scale[(i + k) % scale.length]);
    let step = 0;
    const playChord = () => {
      const t = ctx.currentTime;
      const chord = chordAt([0, 3, 5, 4, 0, 5, 3, 6][step % 8]);
      step++;
      for (const semi of chord) {
        for (const detune of [-6, 6]) {
          const o = ctx.createOscillator();
          o.type = 'triangle';
          o.frequency.value = root * Math.pow(2, semi / 12);
          o.detune.value = detune;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t);
          g.gain.linearRampToValueAtTime(0.045, t + 2.5);
          g.gain.linearRampToValueAtTime(0, t + 8.5);
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = 900;
          o.connect(f).connect(g).connect(this.musicBus);
          o.start(t);
          o.stop(t + 9);
        }
      }
      // Occasional high melody note.
      if (step % 2 === 0) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = root * 4 * Math.pow(2, scale[(step * 3) % scale.length] / 12);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t + 1);
        g.gain.linearRampToValueAtTime(0.02, t + 1.4);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 5);
        o.connect(g).connect(this.musicBus);
        o.start(t + 1);
        o.stop(t + 5.2);
      }
    };
    playChord();
    this.musicTimer = window.setInterval(playChord, 7000);
  }

  stopMusic() {
    clearInterval(this.musicTimer);
  }
}

const DEFAULT_GAP: Partial<Record<Sfx, number>> = {
  sword: 70, arrow: 60, gun: 50, cannon: 120, explosion: 120, death: 80, alert: 3000, select: 60, order: 60,
};

type Recipe = (ctx: AudioContext, out: AudioNode, noise: AudioBuffer) => void;

function tone(ctx: AudioContext, out: AudioNode, freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, delay = 0, slideTo?: number) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function burst(ctx: AudioContext, out: AudioNode, noise: AudioBuffer, dur: number, filter: BiquadFilterType, freq: number, vol = 0.4, delay = 0, q = 1, freqTo?: number) {
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(freq, t);
  if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

const RECIPES: Record<Sfx, Recipe> = {
  click: (c, o) => tone(c, o, 1400, 0.04, 'square', 0.05),
  select: (c, o) => { tone(c, o, 660, 0.06, 'triangle', 0.12); tone(c, o, 990, 0.08, 'triangle', 0.08, 0.04); },
  order: (c, o) => { tone(c, o, 520, 0.05, 'triangle', 0.12); tone(c, o, 780, 0.07, 'triangle', 0.1, 0.05); },
  build: (c, o, n) => { burst(c, o, n, 0.06, 'bandpass', 2200, 0.25, 0, 3); burst(c, o, n, 0.06, 'bandpass', 1800, 0.2, 0.12, 3); },
  complete: (c, o) => { tone(c, o, 523, 0.2, 'triangle', 0.18); tone(c, o, 659, 0.2, 'triangle', 0.16, 0.1); tone(c, o, 784, 0.35, 'triangle', 0.16, 0.2); },
  train: (c, o) => tone(c, o, 440, 0.12, 'triangle', 0.12, 0, 660),
  sword: (c, o, n) => { burst(c, o, n, 0.09, 'highpass', 3000, 0.22); tone(c, o, 2600 + Math.random() * 800, 0.12, 'square', 0.03); },
  arrow: (c, o, n) => burst(c, o, n, 0.18, 'bandpass', 1800, 0.12, 0, 2, 600),
  gun: (c, o, n) => { burst(c, o, n, 0.12, 'lowpass', 3000, 0.4, 0, 1, 400); },
  cannon: (c, o, n) => { burst(c, o, n, 0.5, 'lowpass', 900, 0.6, 0, 1, 80); tone(c, o, 90, 0.4, 'sine', 0.4, 0, 40); },
  explosion: (c, o, n) => { burst(c, o, n, 0.8, 'lowpass', 1200, 0.6, 0, 1, 60); tone(c, o, 70, 0.6, 'sine', 0.5, 0, 30); },
  death: (c, o) => tone(c, o, 300, 0.18, 'sawtooth', 0.05, 0, 150),
  alert: (c, o) => { for (let i = 0; i < 2; i++) tone(c, o, 392, 0.25, 'sawtooth', 0.12, i * 0.3, 370); },
  age: (c, o) => { [392, 523, 659, 784, 1046].forEach((f, i) => tone(c, o, f, 0.5, 'triangle', 0.16, i * 0.12)); },
  research: (c, o) => { tone(c, o, 784, 0.15, 'sine', 0.14); tone(c, o, 1046, 0.3, 'sine', 0.12, 0.1); },
  launch: (c, o, n) => { burst(c, o, n, 2.2, 'bandpass', 400, 0.5, 0, 0.7, 2500); tone(c, o, 880, 1.2, 'sawtooth', 0.06, 0, 440); },
  nuke: (c, o, n) => { burst(c, o, n, 4, 'lowpass', 600, 0.9, 0, 1, 30); tone(c, o, 45, 3.5, 'sine', 0.7, 0, 25); },
  victory: (c, o) => { [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(c, o, f, 0.6, 'triangle', 0.18, i * 0.18)); },
  defeat: (c, o) => { [392, 349, 311, 262].forEach((f, i) => tone(c, o, f, 0.8, 'triangle', 0.16, i * 0.35)); },
};

export const sound = new SoundEngine();
