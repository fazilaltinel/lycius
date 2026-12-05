// The six nations of Lycius. Their bonuses live in src/data/bonuses.ts,
// their flags in src/ui/flags.ts.
export type NationId = 'tauria' | 'ankyria' | 'kutaria' | 'lydora' | 'hattora' | 'gordia';

export interface NationDef {
  id: NationId;
  name: string;
  /** "The Mountain Kingdom". */
  title: string;
  /** Where the name comes from. */
  origin: string;
  /** What the nation is good at, in a few words. */
  focus: string;
  strength: string;
  citizens: string;
  symbol: string;
  motto: string;
  /** Official colour (flags, UI); see PLAYER_COLORS for the in-world tint. */
  color: string;
  /** Index into PLAYER_COLORS: a player of this nation gets this colour by default. */
  colorIndex: number;
}

export const NATIONS: NationDef[] = [
  {
    id: 'tauria', name: 'Tauria', title: 'The Mountain Kingdom', origin: 'Taurus Mountains',
    focus: 'Fortifications, defense and heavy infantry', strength: 'Defense', citizens: 'Taurians',
    symbol: 'Mountain', motto: 'Stand against all.', color: '#315D46', colorIndex: 0,
  },
  {
    id: 'ankyria', name: 'Ankyria', title: 'The Central Kingdom', origin: 'Ankyra, ancient Ankara',
    focus: 'Balanced military, logistics and expansion', strength: 'Versatility', citizens: 'Ankyrians',
    symbol: 'Anchor', motto: 'Order brings victory.', color: '#28466C', colorIndex: 1,
  },
  {
    id: 'kutaria', name: 'Kutaria', title: 'The Steppe Empire', origin: 'Kut, ancient Turkic divine sovereignty',
    focus: 'Cavalry, mobility and aggressive warfare', strength: 'Cavalry', citizens: 'Kutarians',
    symbol: 'Eagle', motto: 'Born to rule.', color: '#762E35', colorIndex: 2,
  },
  {
    id: 'lydora', name: 'Lydora', title: 'The Golden Kingdom', origin: 'Ancient Lydia',
    focus: 'Economy, trade and resource production', strength: 'Economy', citizens: 'Lydorans',
    symbol: 'Golden sun', motto: 'Wealth is power.', color: '#8B6B27', colorIndex: 3,
  },
  {
    id: 'hattora', name: 'Hattora', title: 'The Iron Kingdom', origin: 'Hatti and the Hittite civilization',
    focus: 'Siege warfare, engineering and military technology', strength: 'Siege', citizens: 'Hattorans',
    symbol: 'Fortress', motto: 'Nothing shall withstand us.', color: '#75462F', colorIndex: 4,
  },
  {
    id: 'gordia', name: 'Gordia', title: 'The Kingdom of Ingenuity', origin: 'Gordion, the Phrygian capital',
    focus: 'Production, technological advancement and ranged warfare', strength: 'Technology', citizens: 'Gordians',
    symbol: 'Gordian knot', motto: 'Wisdom conquers strength.', color: '#54416F', colorIndex: 5,
  },
];

/** Nations from before the rename, so older saves and links still load. */
const LEGACY: Record<string, NationId> = {
  aurelia: 'lydora', ironmark: 'hattora', solmir: 'ankyria', elyria: 'gordia', thessara: 'ankyria', varka: 'kutaria',
};
export const nationId = (id: string): NationId => (LEGACY[id] ?? id) as NationId;
export const nationOf = (id: string): NationDef => NATIONS.find((n) => n.id === nationId(id)) ?? NATIONS[0];
