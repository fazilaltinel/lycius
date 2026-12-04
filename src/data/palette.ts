/**
 * Lycius brand palette and the game's semantic colors derived from it.
 * CSS mirrors these as custom properties in src/ui/theme.css.
 */
export const BRAND = {
  bronze: '#C8A36A', // Ancient bronze
  limestone: '#E4D3B2', // Lycian limestone
  teal: '#246A68', // Mediterranean teal
  obsidian: '#141917', // Obsidian
} as const;

export const UI = {
  void: '#0D1110', // deeper than obsidian: map edge, unexplored fog
  obsidian: BRAND.obsidian,
  text: BRAND.limestone,
  accent: BRAND.bronze,
  /** Teal lifted for strokes on dark backgrounds (selection, focus). */
  tealLight: '#4FA8A2',
  good: '#93B46A',
  warn: '#D9924F',
  danger: '#C9564A',
} as const;

/** Colors for in-world feedback. */
export const FX = {
  select: UI.tealLight,
  move: UI.good,
  moveQueued: BRAND.bronze,
  work: UI.warn,
  rally: BRAND.limestone,
  placeOk: UI.good,
  placeBad: UI.danger,
  attack: UI.danger,
  barOwn: UI.good,
  barEnemy: '#D96B5A',
  barLow: UI.warn,
} as const;
