import manifest from './models.json' with { type: 'json' };

/** Static models baked into instanced geometry at startup. */
export const MODELS = manifest;

/** Skinned, animated models kept whole (characters and their animation library). */
export const SKINNED: Record<string, string[]> = { 'q/animals': ['Horse'], 'q/chars': ['peasant', 'peasantF', 'ranger', 'anims', 'baseM', 'baseF', 'hairM', 'hairF'] };
