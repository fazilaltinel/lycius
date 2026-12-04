/**
 * Wild animals, as in RoN: a few herds roam the map and citizens can hunt
 * them for food. Hunting is quicker than farming but each animal runs out.
 */
export const enum AnimalKind {
  Boar = 0,
  Aurochs = 1,
  Horse = 2,
  Zebra = 3,
  Llama = 4,
  Sheep = 5,
}

export interface AnimalDef {
  name: string;
  /** Food in one animal. */
  food: number;
  /** Wandering speed, tiles per second. */
  speed: number;
  /** Render model and scale (see render/animals.ts). */
  model: string;
}

export const ANIMALS: Record<AnimalKind, AnimalDef> = {
  [AnimalKind.Boar]: { name: 'Wild boar', food: 300, speed: 0.7, model: 'Pig' },
  [AnimalKind.Aurochs]: { name: 'Aurochs', food: 550, speed: 0.5, model: 'Cow' },
  [AnimalKind.Horse]: { name: 'Wild horses', food: 400, speed: 0.9, model: 'Horse' },
  [AnimalKind.Zebra]: { name: 'Zebra', food: 400, speed: 0.9, model: 'Zebra' },
  [AnimalKind.Llama]: { name: 'Guanaco', food: 350, speed: 0.7, model: 'Llama' },
  [AnimalKind.Sheep]: { name: 'Wild sheep', food: 300, speed: 0.6, model: 'Sheep' },
};

/** Food per minute for one hunter (a farm worker makes 36). */
export const HUNT_RATE = 60;
/** Hunters that can work one animal at once. */
export const HUNTERS_PER_ANIMAL = 3;
