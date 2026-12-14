import { ENTITY_DEFS, EntityKind as K } from '../data/entities';
import { SNAP_STRIDE } from '../protocol';
import { FP } from '../sim/fixed';
import { hash2 } from '../sim/rng';
import { BATTLE_END, BATTLE_START, BEAT, LOTS, ramp, X, Z } from './valley';

const FILES = 17, RANKS = 8;
const FOOT = FILES * RANKS;
const COMPANY = FOOT + 16 + 5;
const FIRST = 200;

/** Scripted menu actors have stable ids so that changing the town never resets a moving formation. */
export class Procession {
  readonly buffer = new Int32Array(512 * SNAP_STRIDE);
  count = 0;

  private put(id: number, kind: K, x: number, z: number, action = 0, target = 0, owner = 0, built = 1000) {
    const o = this.count++ * SNAP_STRIDE, a = this.buffer;
    a[o] = id;
    a[o + 1] = kind;
    a[o + 2] = owner;
    a[o + 3] = Math.round((X + x) * FP);
    a[o + 4] = Math.round((Z + z) * FP);
    a[o + 5] = a[o + 9] = ENTITY_DEFS[kind].hp;
    a[o + 6] = built;
    a[o + 7] = action;
    a[o + 8] = target;
    a[o + 11] = kind;
  }

  /** Settlers come through the gap in the woods, then turn west along the farms. */
  private caravan(b: number) {
    for (let row = 0; row < 13; row++) {
      const travel = b * 1.1 - row * 1.12;
      const turn = ramp(travel, 3, 11);
      const x = 4 + 1.85 * Math.sin(travel * .31) - travel * .19 - Math.max(0, travel - 6);
      const z = 12 - Math.min(travel, 7) - 1.25 * turn;
      const wagon = row % 4 === 2;
      const kind = wagon ? K.SupplyWagon : row === 0 || row === 12 ? K.Rider : K.Citizen;
      for (let j = 0; j < (wagon ? 1 : 3); j++) {
        const offset = wagon ? 0 : (j - 1) * .96;
        const sway = (hash2(row, j, 66) - .5) * .45;
        this.put(100 + row * 3 + j, kind, x + offset * (1 - turn) + sway, z - offset * turn + sway);
      }
    }
  }

  /** Two wings sweep ahead of the infantry. The back ranks stay on the ridge to fire. */
  private advance(b: number, side: number) {
    const sign = side ? 1 : -1;
    const time = b - BATTLE_START - side * .46;
    for (let i = 0; i < COMPANY; i++) {
      const id = FIRST + side * COMPANY + i;
      const opposite = FIRST + (1 - side) * COMPANY + i;
      const rank = Math.floor(i / FILES);
      const jitter = hash2(i, side, 64) - .5;
      const march = ramp(time - jitter * .45, rank * .28, 8 + rank * .24);
      let x: number, z: number, kind: K;
      if (i < FOOT) {
        kind = rank < 5 ? K.Pikeman : K.Crossbowman;
        x = 10 + rank * 1.03 - march * 9.34 + jitter * (.22 + .46 * march);
        z = (i % FILES - 8) * .88 + .26 * (rank % 2) + jitter * .25;
      } else if (i < FOOT + 16) {
        const k = i - FOOT;
        const charge = ramp(time, 1, 6.5 + jitter);
        kind = K.Knight;
        x = 14 + Math.floor(k / 4) * 1.65 - charge * 13.12;
        z = (k % 2 ? 1 : -1) * (8.25 + (k % 4 >= 2 ? 1.6 : 0) + Math.sin(charge * Math.PI) * 1.2);
      } else {
        kind = K.Trebuchet;
        x = 19 - 5 * ramp(time, 0, 5);
        z = (i - COMPANY + 3) * 3.4;
      }
      // Both lines follow the same changing front as the two sides push back and forth.
      const contact = ramp(b - BATTLE_START, 4, 9);
      const front = contact * (1.25 * Math.sin(z * .46 + b * .58) + .65 * Math.sin(z * .87 - b * .41));
      if (i < FOOT) {
        x += contact * (.18 * Math.sin(b * 3.2 + i) + rank * .09 * Math.sin(z + side));
        z += contact * (hash2(i, side, 71) - .5) * .58;
      }
      const firing = time > (kind === K.Trebuchet ? 2 : kind === K.Crossbowman ? 3 : kind === K.Knight ? 6 : 7.5);
      this.put(id, kind, -1 + sign * x + front, 15 + z, firing ? 8 : 0, opposite, side);
    }
  }

  /** Pair each volley with a target in the opposing front ranks. */
  volley(side: number, wave: number, index: number) {
    const siege = index === 0;
    const gun = siege ? COMPANY - 5 + wave % 5 : 5 * FILES + (wave * 13 + index * 7) % (3 * FILES);
    const aim = (wave * 17 + index * 5 + side * 11) % (5 * FILES);
    return { id: FIRST + side * COMPANY + gun, target: FIRST + (1 - side) * COMPANY + aim, siege };
  }

  /** Fill the reusable renderer snapshot for a particular beat. */
  sample(b: number, age: number) {
    this.count = 0;
    const t = b * BEAT;
    for (let i = 0; i < LOTS.length; i++) {
      const [kind, x, z, birth] = LOTS[i];
      if (b < birth) continue;
      const built = Math.floor(1000 * ramp(b, birth, birth + 1.9));
      this.put(1000 + i, kind, x, z, 0, 2, 0, built);
      if (built < 1000 || kind !== K.Farm) continue;
      for (let k = 0; k < 3; k++) {
        const work = Math.sin(t * 1.4 + i * 7 + k);
        this.put(600 + i * 3 + k, K.Citizen, x + (k - 1) * .92, z + .8 * work, 6, 1000 + i);
      }
    }
    if (b < BATTLE_START) this.caravan(b);
    if (b >= BATTLE_START && b < BATTLE_END) {
      this.advance(b, 0);
      this.advance(b, 1);
    }
    // Each pass starts and ends well beyond the frame. One lane for each direction.
    for (let i = 0; i < 8; i++) {
      const ship = age < 2 ? K.Galley : age < 5 ? K.WarGalley : age === 5 ? K.Ironclad : i % 2 ? K.Cruiser : K.Destroyer;
      const z = (t * 1.6 + 34 * Math.floor(i / 2) + 55) % 136 - 68;
      this.put(800 + i, ship, 31 + (i % 2) * 5 + Math.sin(i + t * .08), i % 2 ? -z : z);
    }
    if (age >= 5) {
      const pass = (t - 42 * BEAT) % 24;
      for (let i = 0; i < 9; i++) {
        const offset = Math.ceil(i / 2);
        const x = -85 + pass * 9.8 - offset * 3.5;
        if (Math.abs(x) > 78) continue;
        const kind = t < 42 * BEAT + 24 ? K.Fighter : i === 0 ? K.StealthBomber : K.JetFighter;
        this.put(850 + i, kind, x, 6 - .35 * x + (i % 2 ? -1 : 1) * offset * 3);
      }
    }
    if (b > 62) {
      // Two patrols follow the waterfront and the long boulevard between districts.
      for (let i = 0; i < 12; i++) {
        const z = 4 + 14 * Math.sin(t * .11 + i * .14);
        this.put(900 + i, K.AssaultInfantry, 19.45 + .52 * (i % 2), z);
        this.put(920 + i, K.Citizen, -5 + 21 * Math.sin(t * .09 + i * .63), 3.5 + .5 * (i % 2));
      }
    }
  }
}
