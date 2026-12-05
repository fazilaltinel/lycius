import { EntityKind } from '../data/entities';

/**
 * What a shot sounds and looks like, by the unit that fired it. The sim only
 * knows four missile types; the client picks a weapon for the shooter so a
 * musket volley, a machine gun and a howitzer each feel different.
 */
export type Weapon =
  | 'bow' | 'sling' | 'musket' | 'rifle' | 'burst' | 'mg' | 'grenade'
  | 'cannon' | 'artillery' | 'tank' | 'rocket' | 'bomb';

const BY_KIND: Partial<Record<EntityKind, Weapon>> = {
  [EntityKind.Catapult]: 'sling', [EntityKind.Trebuchet]: 'sling',
  [EntityKind.Musketeer]: 'musket', [EntityKind.Fusilier]: 'musket', [EntityKind.Dragoon]: 'musket',
  [EntityKind.Rifleman]: 'rifle', [EntityKind.Infantry]: 'rifle',
  [EntityKind.AssaultInfantry]: 'burst',
  [EntityKind.MachineGunner]: 'mg', [EntityKind.ArmoredCar]: 'mg', [EntityKind.Biplane]: 'mg',
  [EntityKind.Fighter]: 'mg', [EntityKind.Gunship]: 'mg', [EntityKind.AAGun]: 'mg',
  [EntityKind.Grenadier]: 'grenade',
  [EntityKind.Bombard]: 'cannon', [EntityKind.Cannon]: 'cannon', [EntityKind.Galleon]: 'cannon',
  [EntityKind.Frigate]: 'cannon', [EntityKind.Ironclad]: 'cannon',
  [EntityKind.FieldGun]: 'artillery', [EntityKind.Howitzer]: 'artillery',
  [EntityKind.Tank]: 'tank', [EntityKind.BattleTank]: 'tank', [EntityKind.Destroyer]: 'tank',
  [EntityKind.RocketArtillery]: 'rocket', [EntityKind.AntiTank]: 'rocket', [EntityKind.MissileTeam]: 'rocket',
  [EntityKind.Cruiser]: 'rocket', [EntityKind.JetFighter]: 'rocket', [EntityKind.AttackHelicopter]: 'rocket',
  [EntityKind.MobileSAM]: 'rocket',
  [EntityKind.AirDefenseGun]: 'mg', [EntityKind.RadarAirDefense]: 'artillery', [EntityKind.SamSite]: 'rocket',
  [EntityKind.Bomber]: 'bomb', [EntityKind.HeavyBomber]: 'bomb', [EntityKind.StealthBomber]: 'bomb',
};

export function weaponOf(kind: EntityKind, missile: 'arrow' | 'stone' | 'shot' | 'shell'): Weapon {
  return BY_KIND[kind] ?? (missile === 'arrow' ? 'bow' : missile === 'stone' ? 'sling' : missile === 'shot' ? 'rifle' : 'cannon');
}

/** Firearms flash at the muzzle; black powder also leaves a cloud. */
export const MUZZLE: Partial<Record<Weapon, { size: number; smoke: number; color: string }>> = {
  musket: { size: 0.32, smoke: 0.55, color: '#ffd27a' },
  rifle: { size: 0.22, smoke: 0.12, color: '#ffe0a0' },
  burst: { size: 0.22, smoke: 0.1, color: '#ffe0a0' },
  mg: { size: 0.2, smoke: 0.08, color: '#fff0b8' },
  cannon: { size: 0.75, smoke: 1.0, color: '#ffb347' },
  artillery: { size: 0.85, smoke: 0.8, color: '#ffb347' },
  tank: { size: 0.7, smoke: 0.5, color: '#ffc061' },
  rocket: { size: 0.45, smoke: 0.4, color: '#ffcf70' },
};

/** How big the blast is where an explosive lands (0 = no blast). */
export const BLAST: Partial<Record<Weapon, number>> = {
  grenade: 0.55, cannon: 0.8, artillery: 1.2, tank: 0.9, rocket: 1.0, bomb: 1.6, sling: 0.5,
};
