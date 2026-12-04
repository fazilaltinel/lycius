// Original nations. Their bonuses live in src/data/bonuses.ts.
export interface NationDef {
  id: string;
  name: string;
  theme: 'economy' | 'military' | 'expansion' | 'science' | 'naval' | 'cavalry';
  blurb: string;
}

export const NATIONS: NationDef[] = [
  { id: 'aurelia', name: 'Aurelian Concord', theme: 'economy', blurb: 'Merchant princes. Gather caps +20%.' },
  { id: 'ironmark', name: 'Ironmark', theme: 'military', blurb: 'Forge states. Units train 20% faster; heavy infantry 10% cheaper.' },
  { id: 'solmir', name: 'Solmir Dominion', theme: 'expansion', blurb: 'Settlers of the sun. +1 city limit, wider borders, cheaper cities.' },
  { id: 'elyria', name: 'Elyrian Republic', theme: 'science', blurb: 'Scholars first. Research 20% cheaper.' },
  { id: 'thessara', name: 'Thessaran League', theme: 'naval', blurb: 'Island traders. Ships, transports and docks 25% cheaper.' },
  { id: 'varka', name: 'Varkan Steppe Host', theme: 'cavalry', blurb: 'Horse lords. Faster cavalry and armor; half attrition.' },
];
