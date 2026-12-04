// Original nations. Bonuses are filled in at milestone 10; themes guide design.
export interface NationDef {
  id: string;
  name: string;
  theme: 'economy' | 'military' | 'expansion' | 'science' | 'naval' | 'cavalry';
  blurb: string;
}

export const NATIONS: NationDef[] = [
  { id: 'aurelia', name: 'Aurelian Concord', theme: 'economy', blurb: 'Merchant princes. Higher gather caps and cheaper markets.' },
  { id: 'ironmark', name: 'Ironmark', theme: 'military', blurb: 'Forge states. Faster unit production and tougher infantry.' },
  { id: 'solmir', name: 'Solmir Dominion', theme: 'expansion', blurb: 'Settlers of the sun. One extra city and wider borders.' },
  { id: 'elyria', name: 'Elyrian Republic', theme: 'science', blurb: 'Scholars first. Cheaper research and a free tech each age.' },
  { id: 'thessara', name: 'Thessaran League', theme: 'naval', blurb: 'Island traders. Cheaper ships and faster fishing.' },
  { id: 'varka', name: 'Varkan Steppe Host', theme: 'cavalry', blurb: 'Horse lords. Fast cavalry that ignores half of attrition.' },
];
