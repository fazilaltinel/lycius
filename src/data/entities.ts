// Entity definitions. Expanded heavily from milestone 2 on.
export const enum EntityKind {
  City = 1,
  Citizen = 2,
  Scout = 3,
}

export interface EntityDef {
  kind: EntityKind;
  name: string;
  building: boolean;
  /** Footprint in tiles (buildings). */
  footprint: number;
  hp: number;
  /** Speed in tiles per second (units). */
  speed: number;
  /** Line of sight in tiles. */
  sight: number;
  /** Collision radius in tiles (units). */
  radius: number;
}

export const ENTITY_DEFS: Record<number, EntityDef> = {
  [EntityKind.City]: { kind: EntityKind.City, name: 'City', building: true, footprint: 4, hp: 3000, speed: 0, sight: 12, radius: 0 },
  [EntityKind.Citizen]: { kind: EntityKind.Citizen, name: 'Citizen', building: false, footprint: 0, hp: 60, speed: 2.5, sight: 6, radius: 0.28 },
  [EntityKind.Scout]: { kind: EntityKind.Scout, name: 'Scout', building: false, footprint: 0, hp: 90, speed: 4.5, sight: 11, radius: 0.38 },
};
