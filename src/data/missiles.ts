import { Cost, EntityKind } from './entities';

/**
 * Missiles, as in Rise of Nations. The silo (Modern age) builds two kinds and
 * stores them until launched:
 *  - Conventional: the Rocket hits one spot within range of its silo; in the
 *    Information age it becomes the Cruise missile (harder hitting, longer
 *    range, flies to the target instead of dropping on it).
 *  - Nuclear: the Nuclear missile reaches anywhere and flattens a wide area; in
 *    the Information age it becomes the ICBM, which razes a whole city.
 * Each missile you have stored or queued makes the next dearer, and every nuke
 * you have fired does too. Nuclear launches move the Armageddon clock and put
 * the launcher's team under a trade embargo; a Missile Shield stops enemy
 * missiles over your land.
 */
export interface MissileSpec {
  kind: EntityKind.Rocket | EntityKind.Nuke;
  name: string;
  cost: Cost;
  /** Added to the cost for each missile counted against the player (see rampCount). */
  ramp: Cost;
  nuclear: boolean;
  /** Tiles from the silo (0 = the whole map). */
  range: number;
  /** Blast radius, tiles. */
  radius: number;
  /** Damage to units and buildings at the centre (falls to half at the rim); nuclear blasts use the shares below. */
  damage: number;
  /** Nuclear: share of a building's full health the blast takes (percent). Units in the blast die. */
  buildingPct: number;
  /** Ticks in flight: fixed (launch + drop), or by distance at `speed` tiles per tick (cruise missiles). */
  flightTicks: number;
  speed: number;
}

const INFO = 7;

export function missileSpec(kind: EntityKind.Rocket | EntityKind.Nuke, age: number): MissileSpec {
  const late = age >= INFO;
  if (kind === EntityKind.Rocket) {
    return late
      ? { kind, name: 'Cruise missile', cost: { knowledge: 100, oil: 100 }, ramp: { knowledge: 20, oil: 20 }, nuclear: false, range: 48, radius: 2, damage: 1100, buildingPct: 0, flightTicks: 30, speed: 0.8 }
      : { kind, name: 'Rocket', cost: { knowledge: 100, oil: 100 }, ramp: { knowledge: 20, oil: 20 }, nuclear: false, range: 30, radius: 1.5, damage: 600, buildingPct: 0, flightTicks: 100, speed: 0 };
  }
  return late
    ? { kind, name: 'ICBM', cost: { knowledge: 750, oil: 900 }, ramp: { knowledge: 75, oil: 75 }, nuclear: true, range: 0, radius: 7, damage: 0, buildingPct: 100, flightTicks: 100, speed: 0 }
    : { kind, name: 'Nuclear missile', cost: { knowledge: 500, oil: 600 }, ramp: { knowledge: 50, oil: 60 }, nuclear: true, range: 0, radius: 5, damage: 0, buildingPct: 60, flightTicks: 100, speed: 0 };
}

export const isMissile = (kind: number): kind is EntityKind.Rocket | EntityKind.Nuke => kind === EntityKind.Rocket || kind === EntityKind.Nuke;

/** Cost with the ramp applied `n` times. */
export function rampedCost(spec: MissileSpec, n: number): Cost {
  const out: Cost = { ...spec.cost };
  for (const [r, v] of Object.entries(spec.ramp)) (out as Record<string, number>)[r] = ((out as Record<string, number>)[r] ?? 0) + (v as number) * n;
  return out;
}

/** Launches allowed before Armageddon: 4, +1 per nation, +2 per team, +2 per Missile Shield. */
export function armageddonLimit(nations: number, teams: number, shields: number): number {
  return 4 + nations + 2 * teams + 2 * shields;
}

/** Ticks of trade embargo per nuclear launch (two minutes). */
export const EMBARGO_TICKS = 2 * 60 * 10;

/** Research id of the Missile Shield (a Library research of the Information age). */
export const MISSILE_SHIELD = 4000;
