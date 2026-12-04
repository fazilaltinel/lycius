/**
 * Wild animals, as in RoN: a few herds roam the map and citizens can hunt
 * them. Each animal is a one-time payout: once brought down, all its food goes
 * straight into the stockpile (not a gather rate, so no cap applies).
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
  /** Food paid out when the animal is brought down. */
  food: number;
  /** Hunter-ticks of work to bring it down. */
  toughness: number;
  /** Wandering speed, tiles per second. */
  speed: number;
  /** Render model and scale (see render/animals.ts). */
  model: string;
}

export const ANIMALS: Record<AnimalKind, AnimalDef> = {
  [AnimalKind.Boar]: { name: 'Wild boar', food: 250, toughness: 50, speed: 0.7, model: 'Pig' },
  [AnimalKind.Aurochs]: { name: 'Aurochs', food: 450, toughness: 90, speed: 0.5, model: 'Cow' },
  [AnimalKind.Horse]: { name: 'Wild horses', food: 350, toughness: 70, speed: 0.9, model: 'Horse' },
  [AnimalKind.Zebra]: { name: 'Zebra', food: 350, toughness: 70, speed: 0.9, model: 'Zebra' },
  [AnimalKind.Llama]: { name: 'Guanaco', food: 300, toughness: 60, speed: 0.7, model: 'Llama' },
  [AnimalKind.Sheep]: { name: 'Wild sheep', food: 250, toughness: 50, speed: 0.6, model: 'Sheep' },
};

/** Hunters that can work one animal at once. */
export const HUNTERS_PER_ANIMAL = 3;
