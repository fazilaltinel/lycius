import { settings } from '../ui/settings';

/**
 * Procedural audio: every sound is synthesized with WebAudio, so the game
 * ships no audio files. Sounds near the camera play louder; far ones fade
 * out. A slow generative pad plays as music.
 */
export type Sfx =
  | 'click' | 'select' | 'order' | 'build' | 'complete' | 'train'
  | 'sword' | 'explosion' | 'death'
  // Weapons (see src/render/weapons.ts) and where explosives land.
  | 'bow' | 'sling' | 'musket' | 'rifle' | 'burst' | 'mg' | 'grenade'
  | 'cannon' | 'artillery' | 'tank' | 'rocket' | 'bomb' | 'blast' | 'blastBig'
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
  /** Music wanted: the menu theme or the in-game pad. Starts once audio is unlocked. */
  private mode: 'menu' | 'game' = 'game';
  private playing: 'menu' | 'game' | null = null;
  /** Per-mode output (faded on switches), feeding dry and reverb paths. */
  private musicOut: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  /** Outdoor echo for gunfire and blasts: a short, dark reverb on the effects bus. */
  private echoIn: GainNode | null = null;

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
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this.impulse(3.2);
    const wet = this.ctx.createGain();
    wet.gain.value = 0.55;
    this.reverb.connect(wet).connect(this.musicBus);
    const echo = this.ctx.createConvolver();
    echo.buffer = this.impulse(1.6);
    const dark = this.ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 1800;
    this.echoIn = this.ctx.createGain();
    this.echoIn.gain.value = 0.45;
    this.echoIn.connect(echo).connect(dark).connect(this.sfxBus);
    this.startMode();
  }

  /** Choose the music: 'menu' plays the theme, 'game' the calm pad. */
  setMusic(mode: 'menu' | 'game') {
    this.mode = mode;
    if (this.ctx && this.playing !== mode) this.startMode();
  }

  private startMode() {
    const ctx = this.ctx!;
    // Fade the old music out over two seconds, then start the new one.
    clearInterval(this.musicTimer);
    if (this.musicOut) {
      const old = this.musicOut;
      old.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      setTimeout(() => old.disconnect(), 4000);
    }
    const out = ctx.createGain();
    out.gain.value = 0;
    out.gain.setTargetAtTime(1, ctx.currentTime + 0.2, 0.8);
    out.connect(this.musicBus);
    out.connect(this.reverb!);
    this.musicOut = out;
    this.playing = this.mode;
    if (this.mode === 'menu') this.startTheme(out);
    else this.startMusic(out);
  }

  /** A stereo reverb impulse: decaying noise. */
  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    return buf;
  }

  /**
   * Menu theme: an eight-bar heroic progression in D minor at 72 bpm — strings,
   * low bass and timpani every pass, harp arpeggios in the second half, and a
   * horn melody on alternate passes. Scheduled a little ahead on the audio clock.
   */
  private startTheme(out: GainNode) {
    const ctx = this.ctx!;
    const beat = 60 / 72, bar = beat * 4;
    const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    const CHORDS = [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55], [50, 53, 57], [46, 50, 53], [55, 58, 62], [57, 61, 64]];
    const BASS = [38, 34, 41, 36, 38, 34, 43, 45];
    const MELODY: [number, number, number][][] = [
      [[0, 62, 1.5], [1.5, 65, 0.5], [2, 69, 2]], [[0, 70, 1.5], [1.5, 69, 0.5], [2, 65, 2]],
      [[0, 72, 2], [2, 69, 1], [3, 67, 1]], [[0, 67, 3], [3, 64, 1]],
      [[0, 62, 1], [1, 65, 1], [2, 69, 1], [3, 74, 1]], [[0, 72, 2], [2, 70, 1], [3, 69, 1]],
      [[0, 67, 1.5], [1.5, 70, 0.5], [2, 69, 1], [3, 67, 1]], [[0, 64, 1], [1, 61, 1], [2, 64, 2]],
    ];
    const voice = (type: OscillatorType, f: number, t: number, dur: number, peak: number, attack: number, release: number, cutoff: number, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
      g.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(flt).connect(g).connect(out);
      o.start(t);
      o.stop(t + dur + 0.05);
      return o;
    };
    const timpani = (t: number, m: number, peak: number) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(hz(m) * 1.5, t);
      o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 1.5);
      const n = ctx.createBufferSource();
      n.buffer = this.noise;
      const nf = ctx.createBiquadFilter();
      nf.type = 'lowpass';
      nf.frequency.value = 300;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(peak * 0.6, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      n.connect(nf).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.3);
    };
    let barIndex = 0;
    let next = ctx.currentTime + 0.3;
    const schedule = () => {
      while (next < ctx.currentTime + 1.2) {
        const b = barIndex % 8, pass = Math.floor(barIndex / 8);
        const t = next;
        // Strings: the chord, two detuned saws per note, slow swell.
        for (const m of CHORDS[b]) for (const d of [-7, 7]) voice('sawtooth', hz(m), t, bar + 0.6, 0.012, 0.9, 1.0, 1300, d);
        voice('sawtooth', hz(CHORDS[b][0] + 12), t, bar + 0.6, 0.006, 1.2, 1.0, 1800, 4);
        // Bass.
        voice('triangle', hz(BASS[b]), t, bar, 0.05, 0.15, 0.6, 600);
        // Timpani on the downbeat, a softer roll into the next bar on even bars.
        timpani(t, BASS[b] - 12 + 12, 0.18);
        if (b % 2 === 1) { timpani(t + beat * 3, BASS[b], 0.08); timpani(t + beat * 3.5, BASS[b], 0.1); }
        // Harp arpeggio in the second half of the phrase.
        if (b >= 4) {
          const notes = [...CHORDS[b].map((m) => m + 12), CHORDS[b][0] + 24, CHORDS[b][2] + 12];
          for (let k = 0; k < 8; k++) voice('triangle', hz(notes[k % notes.length]), t + k * (beat / 2), beat * 1.6, 0.03, 0.005, beat * 1.5, 3000);
        }
        // Horn melody on alternate passes (the first pass sets the scene).
        if (pass % 2 === 1) {
          for (const [at, m, len] of MELODY[b]) {
            const o = voice('square', hz(m), t + at * beat, len * beat + 0.15, 0.028, 0.08, 0.25, 1400);
            const lfo = ctx.createOscillator();
            lfo.frequency.value = 5.2;
            const depth = ctx.createGain();
            depth.gain.value = 6;
            lfo.connect(depth).connect(o.detune);
            lfo.start(t + at * beat + 0.3);
            lfo.stop(t + (at + len) * beat + 0.2);
          }
        }
        barIndex++;
        next += bar;
      }
    };
    schedule();
    this.musicTimer = window.setInterval(schedule, 250);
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
    // Distant fire is mostly echo: the dry part falls off faster than the wet.
    if (ECHO.has(name) && this.echoIn) {
      const wet = ctx.createGain();
      wet.gain.value = 1 + (1 - vol) * 1.5;
      out.connect(wet).connect(this.echoIn);
    }
    RECIPES[name](ctx, out, this.noise);
  }

  // ------------------------------------------------------------ music

  /** Slow modal pad: a few soft voices drifting through a Dorian scale. */
  private startMusic(out: GainNode) {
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
          o.connect(f).connect(g).connect(out);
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
        o.connect(g).connect(out);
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
  sword: 70, explosion: 120, death: 80, alert: 3000, select: 60, order: 60,
  bow: 45, sling: 150, musket: 35, rifle: 35, burst: 70, mg: 110, grenade: 120,
  cannon: 90, artillery: 130, tank: 100, rocket: 90, bomb: 200, blast: 70, blastBig: 150,
};

const ECHO = new Set<Sfx>(['musket', 'rifle', 'burst', 'mg', 'cannon', 'artillery', 'tank', 'rocket', 'blast', 'blastBig', 'explosion', 'nuke']);

/** One rifle report: a sharp crack over a short body. */
function crack(c: AudioContext, o: AudioNode, n: AudioBuffer, vol: number, delay = 0, body = 2400) {
  burst(c, o, n, 0.035, 'highpass', 2600, 0.55 * vol, delay, 0.7);
  burst(c, o, n, 0.16, 'lowpass', body, 0.42 * vol, delay, 1, 260);
  tone(c, o, 160 + Math.random() * 40, 0.08, 'triangle', 0.12 * vol, delay, 70);
}

/** A big gun: concussion, a falling boom and a low thump. */
function boom(c: AudioContext, o: AudioNode, n: AudioBuffer, vol: number, len: number, low: number) {
  burst(c, o, n, 0.05, 'highpass', 1600, 0.4 * vol, 0, 0.7);
  burst(c, o, n, len, 'lowpass', 1300, 0.75 * vol, 0, 0.9, 45);
  tone(c, o, low, len * 0.8, 'sine', 0.6 * vol, 0, low * 0.42);
}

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
  sword: (c, o, n) => {
    burst(c, o, n, 0.07, 'highpass', 3200, 0.26);
    tone(c, o, 2300 + Math.random() * 1200, 0.18, 'square', 0.035);
    tone(c, o, 3400 + Math.random() * 900, 0.12, 'triangle', 0.03, 0.01);
    burst(c, o, n, 0.09, 'lowpass', 700, 0.18, 0.02); // the thud behind the clash
  },
  // A bowstring's twang, then the arrow's hiss.
  bow: (c, o, n) => { tone(c, o, 210 + Math.random() * 30, 0.09, 'triangle', 0.16, 0, 150); burst(c, o, n, 0.22, 'bandpass', 2600, 0.13, 0.02, 1.4, 800); },
  // Throwing arm: a creak, the thump of the beam and a heavy whoosh.
  sling: (c, o, n) => {
    tone(c, o, 95, 0.22, 'sawtooth', 0.05, 0, 60);
    burst(c, o, n, 0.22, 'lowpass', 420, 0.45, 0.12);
    burst(c, o, n, 0.55, 'bandpass', 600, 0.16, 0.18, 1, 260);
  },
  // Black powder: a loud crack and a long, smoky roar.
  musket: (c, o, n) => {
    burst(c, o, n, 0.05, 'highpass', 1800, 0.5, 0, 0.7);
    burst(c, o, n, 0.4, 'lowpass', 1500, 0.55, 0, 0.9, 180);
    tone(c, o, 110, 0.28, 'sine', 0.25, 0, 48);
  },
  rifle: (c, o, n) => crack(c, o, n, 1),
  burst: (c, o, n) => { for (let i = 0; i < 3; i++) crack(c, o, n, 0.8, i * 0.075); },
  mg: (c, o, n) => { for (let i = 0; i < 6; i++) crack(c, o, n, 0.62, i * 0.055, 1800); },
  grenade: (c, o, n) => burst(c, o, n, 0.25, 'bandpass', 900, 0.1, 0, 1, 500),
  cannon: (c, o, n) => boom(c, o, n, 1, 0.9, 72),
  artillery: (c, o, n) => { boom(c, o, n, 1.1, 1.3, 56); burst(c, o, n, 0.6, 'bandpass', 220, 0.2, 0.05, 0.8, 90); },
  // Tank gun: a sharp, high-velocity report and the clank of the breech.
  tank: (c, o, n) => { boom(c, o, n, 1, 0.6, 85); tone(c, o, 1900, 0.06, 'square', 0.04, 0.32); tone(c, o, 1300, 0.08, 'square', 0.03, 0.36); },
  // Rocket: ignition, then a roaring hiss that climbs as it leaves.
  rocket: (c, o, n) => { burst(c, o, n, 0.06, 'highpass', 3000, 0.3); burst(c, o, n, 0.8, 'bandpass', 700, 0.4, 0.02, 0.8, 2600); },
  // A falling bomb's whistle.
  bomb: (c, o) => tone(c, o, 1500, 1.0, 'sine', 0.05, 0, 520),
  // Where an explosive lands: a roar, a deep thud and settling debris.
  blast: (c, o, n) => {
    burst(c, o, n, 0.9, 'lowpass', 1500, 0.65, 0, 0.9, 50);
    tone(c, o, 62, 0.7, 'sine', 0.55, 0, 28);
    burst(c, o, n, 0.4, 'highpass', 2800, 0.12, 0.08, 0.5);
  },
  blastBig: (c, o, n) => {
    burst(c, o, n, 1.6, 'lowpass', 1200, 0.85, 0, 0.9, 35);
    tone(c, o, 48, 1.3, 'sine', 0.7, 0, 22);
    burst(c, o, n, 0.8, 'highpass', 2400, 0.16, 0.1, 0.5);
    burst(c, o, n, 0.9, 'bandpass', 500, 0.2, 0.35, 1, 150); // rumble rolling away
  },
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
