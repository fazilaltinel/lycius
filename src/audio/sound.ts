import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { settings } from '../ui/settings';

/**
 * Effects and the in-game pad use Web Audio. The menu streams a recorded theme.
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
  private age = 0;
  private combatUntil = 0;
  private atmosphere: 'shore' | 'woods' | 'town' | 'works' | 'open' = 'open';
  private nextAmbience = 0;
  private nextResponse = 0;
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
      if (this.mode === 'menu' && this.track?.paused) void this.track.play().catch(() => {});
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
    // The menu plays its recorded theme; stop it once it has faded under the game's music.
    if (this.track && this.mode !== 'menu') {
      const t = this.track;
      setTimeout(() => { if (this.mode !== 'menu') t.pause(); }, 4000);
    }
    const out = ctx.createGain();
    out.gain.value = 0;
    if (this.mode === 'menu') out.gain.linearRampToValueAtTime(1, ctx.currentTime + .32);
    else out.gain.setTargetAtTime(1, ctx.currentTime + .2, .8);
    out.connect(this.musicBus);
    this.musicOut = out;
    this.playing = this.mode;
    if (this.mode === 'menu') this.startTrack(out);
    else {
      out.connect(this.reverb!);
      this.startMusic(out);
    }
  }

  /**
   * Menu theme: 'Song Of The Forge' by Scott Buckley, released under CC-BY 4.0
   * (www.scottbuckley.com.au; credited in the Credits dialog and CREDITS.md).
   * Streamed, so it never delays the game's own loading.
   */
  private track: HTMLAudioElement | null = null;
  private trackNode: MediaElementAudioSourceNode | null = null;
  private startTrack(out: GainNode) {
    const ctx = this.ctx!;
    if (!this.track) {
      const track = this.track = new Audio('/audio/song-of-the-forge.mp3');
      // Keep a short pickup before the orchestral entry at 46.95 s. Seek
      // once per playthrough, never when a second user gesture unlocks audio.
      const cue = () => { track.currentTime = 46.35; };
      if (track.readyState >= HTMLMediaElement.HAVE_METADATA) cue();
      else track.addEventListener('loadedmetadata', cue, { once: true });
      track.addEventListener('ended', () => {
        cue();
        if (this.mode === 'menu') void track.play().catch(() => {});
      });
      this.track.preload = 'auto';
      this.trackNode = ctx.createMediaElementSource(this.track);
    }
    this.trackNode!.disconnect();
    // The recording carries its own hall: a little quieter than the synth pad, no added reverb.
    const level = ctx.createGain();
    level.gain.value = 0.7;
    this.trackNode!.connect(level).connect(out);
    void this.track.play().catch(() => { /* blocked until a gesture: unlock() retries */ });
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

  setListener(x: number, z: number, range: number) {
    this.listener.x = x;
    this.listener.z = z;
    this.listener.range = range;
  }

  /** A short, nonverbal response. A group answers once, via its lead unit. */
  acknowledge(kind: EntityKind | undefined, moving: boolean) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || c.currentTime < this.nextResponse) return;
    const d = kind === undefined ? undefined : ENTITY_DEFS[kind];
    if (!d || d.building) return this.play(moving ? 'order' : 'select');
    this.nextResponse = c.currentTime + .12;
    const pitch = d.air ? 880 : d.naval ? 220 : d.builder ? 587 : d.armor === 'cavalry' ? 440 : 330;
    const form = d.naval || d.air ? 'sine' : 'triangle';
    const f = pitch * (moving ? .75 : 1);
    tone(c, this.sfxBus, f, .15, form, .085);
    tone(c, this.sfxBus, f * (moving ? 1.5 : 1.25), .19, form, .065, .075);
    if (d.builder || d.armor === 'cavalry') burst(c, this.sfxBus, this.noise, .09, 'lowpass', 670, .14, .025);
  }

  /** The camera supplies only explored terrain and visible settlements. */
  landscape(age: number, place: typeof this.atmosphere) {
    this.age = age;
    this.atmosphere = place;
    const c = this.ctx;
    if (!c || this.mode !== 'game' || c.state !== 'running' || document.hidden ||
        c.currentTime < this.nextAmbience || c.currentTime < this.combatUntil) return;
    this.nextAmbience = c.currentTime + 3.2 + Math.random() * 2;
    const bus = this.sfxBus;
    if (place === 'woods') {
      const f = 1550 + Math.random() * 620;
      tone(c, bus, f, .21, 'sine', .014, 0, f * 1.32);
      tone(c, bus, f * 1.22, .27, 'sine', .011, .26, f * .9);
    } else if (place === 'works') {
      for (let i = 0; i < 3; i++) {
        burst(c, bus, this.noise, .27, 'lowpass', 540, .065, i * .62);
        tone(c, bus, 148, .32, 'triangle', .025, i * .62, 91);
      }
    } else if (place === 'town') {
      tone(c, bus, 660, 1.8, 'sine', .014);
      tone(c, bus, 990, 1.25, 'sine', .008, .012);
    }
    // A soft swell rather than a per-frame emitter. Loop the short noise bed under its envelope.
    const src = c.createBufferSource(), filter = c.createBiquadFilter(), gain = c.createGain();
    src.buffer = this.noise;
    src.loop = true;
    src.playbackRate.value = .68 + Math.random() * .28;
    filter.type = 'bandpass';
    filter.frequency.value = place === 'shore' ? 810 : place === 'woods' ? 1150 : 310;
    const t = c.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(place === 'shore' ? .075 : .03, t + 1.2);
    gain.gain.linearRampToValueAtTime(0, t + 3.7);
    src.connect(filter).connect(gain).connect(bus);
    src.start(t);
    src.stop(t + 3.8);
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
    if (pos && ECHO.has(name)) {
      this.combatUntil = ctx.currentTime + 9;
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.max(-.8, Math.min(.8, (pos.x - this.listener.x) / 28));
      out.gain.value *= .9 + Math.random() * .1;
      out.connect(pan).connect(this.sfxBus);
    } else out.connect(this.sfxBus);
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
      const war = t < this.combatUntil;
      // Hand drum, plucked strings and later a low pulse share the pad's harmony.
      const beats = war ? 14 : this.age >= 5 ? 7 : 4;
      const base = root * Math.pow(2, chord[0] / 12);
      for (let i = 0; i < beats; i++) {
        const delay = i * 7 / beats;
        if (war || this.age >= 4) tone(ctx, out, base * .68, .34, 'sine', war ? .084 : .034, delay, 46);
        const note = chord[(i + this.age) % chord.length];
        if (!war || i % 2 === 0) tone(ctx, out, root * (this.age < 3 ? 3 : 2) * 2 ** (note / 12),
          war ? .42 : 1.2, this.age >= 5 ? 'triangle' : 'sine', .022, delay + .08);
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
