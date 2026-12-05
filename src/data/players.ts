// Player colours: the six national colours first (a player of a nation gets its
// colour by default), then two spares for duplicates. `hex` is the official colour
// (flags, UI swatches); `tint` is a lifted shade that reads on terrain (units,
// borders, minimap).
export const PLAYER_COLORS = [
  { name: 'Taurian green', hex: '#315D46', tint: '#4F9B6F' },
  { name: 'Ankyrian blue', hex: '#28466C', tint: '#4675B8' },
  { name: 'Kutarian red', hex: '#762E35', tint: '#B9454F' },
  { name: 'Lydoran gold', hex: '#8B6B27', tint: '#D3A23A' },
  { name: 'Hattoran rust', hex: '#75462F', tint: '#B86C45' },
  { name: 'Gordian purple', hex: '#54416F', tint: '#8865B8' },
  { name: 'Teal', hex: '#246A68', tint: '#2FA39B' },
  { name: 'Rose', hex: '#7A3E58', tint: '#CC6F96' },
] as const;

/** PLAYER_COLORS index per player (owner) in the current game, from the lobby's choices. */
let ownerColors: number[] = [0, 1, 2, 3, 4, 5, 6, 7];
export function setOwnerColors(colors: number[]) {
  ownerColors = [...colors, ...[0, 1, 2, 3, 4, 5, 6, 7].filter((c) => !colors.includes(c))];
}
/** The colour entry a player (owner) plays in. */
export const colorOf = (owner: number) => PLAYER_COLORS[ownerColors[owner] ?? 0] ?? PLAYER_COLORS[0];
