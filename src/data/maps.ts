import { Climate } from './terrain';

/**
 * Map styles, modelled on how Rise of Nations builds its maps: each style is a
 * recipe of a land-and-water layout, weighted climates, and how much of each
 * resource there is and where it lies. Every start gets the same guaranteed
 * kit; the rest of a style's resources are shared out by region, so that land
 * worth fighting over really is richer.
 */

/** 0 scarce · 1 uncommon · 2 average · 3 plenty. */
export type Amount = 0 | 1 | 2 | 3;

export type Layout =
  | 'continent'      // one landmass ringed by sea
  | 'open'           // land to the edges, no sea
  | 'lake'           // open land with one lake in the middle
  | 'lakes'          // open land with several lakes toward the middle, starts at the edges
  | 'innerSea'       // land around a big inner sea with an island in it
  | 'ownIslands'     // each player on their own large landmass across open sea
  | 'bigIslands'     // a few large islands; neighbours may share one
  | 'archipelago'    // many small islands
  | 'halves'         // two continents split by a channel (one per team side)
  | 'colonial'       // poor home shore, a rich land across the water
  | 'homeIslands'    // small home islands round a big contested mainland
  | 'straits'        // land cut into quarters by narrow straits with fords
  | 'mountainCore'   // a knot of ranges and passes in the middle, forest at the rim
  | 'mesa'           // plateaus walled by cliffs, metal at their feet
  | 'isthmus';       // a long strip with players in a row, islands off both coasts

/** Where the map's shared pool of rare resources (and its riches) goes. */
export type RichZone =
  | 'even'      // spread evenly over every home region, plus a little in between
  | 'lake'      // ringed around the central lake
  | 'center'    // concentrated in the middle (inner-sea island, mountain core)
  | 'mainland'  // on the contested mainland / across the water
  | 'perLand';  // shared equally between landmasses

export interface MapStyle {
  id: string;
  name: string;
  blurb: string;
  layout: Layout;
  /** Climate weights. */
  climates: [Climate, number][];
  timber: Amount;
  metal: Amount;
  oil: Amount;
  rares: Amount;
  fish: Amount;
  ruins: Amount;
  richZone: RichZone;
  /** Oil patches every player finds near their start. */
  startOil: number;
  /** Rare resources every player finds in their home region. */
  startRares: number;
  /** Share of oil that lies offshore (0–1). */
  seaOil: number;
  /** Desert oil comes in pairs. */
  oilPairs?: boolean;
  /** Winding rivers with fords. */
  rivers: number;
}

export const MAP_STYLES: MapStyle[] = [
  {
    id: 'salt-lake', name: 'Salt Lake', layout: 'lake',
    blurb: 'Dry uplands around a lone lake. Every rare resource lies on its shores, so the middle is the prize.',
    climates: [['arid', 3], ['steppe', 2]], timber: 0, metal: 2, oil: 3, rares: 1, fish: 1, ruins: 1,
    richZone: 'lake', startOil: 1, startRares: 0, seaOil: 0, rivers: 0,
  },
  {
    id: 'pontic-forests', name: 'Pontic Forests', layout: 'open',
    blurb: 'Deep forest cut by rivers. Plenty of timber and rare goods; fords are the battlefields.',
    climates: [['forest', 3], ['temperate', 1]], timber: 3, metal: 2, oil: 2, rares: 3, fish: 0, ruins: 1,
    richZone: 'even', startOil: 2, startRares: 1, seaOil: 0, rivers: 2,
  },
  {
    id: 'aegean-shores', name: 'Aegean Shores', layout: 'ownIslands',
    blurb: 'A landmass for every nation across a wide sea. Each is well stocked; the sea decides the war.',
    climates: [['temperate', 2], ['arid', 1], ['steppe', 1]], timber: 2, metal: 2, oil: 2, rares: 2, fish: 3, ruins: 1,
    richZone: 'perLand', startOil: 2, startRares: 2, seaOil: 0.35, rivers: 0,
  },
  {
    id: 'lycian-coast', name: 'Lycian Coast', layout: 'continent',
    blurb: 'One land ringed by sea teeming with fish. Close neighbours, small groves, few oil fields.',
    climates: [['arid', 2], ['temperate', 2], ['forest', 1]], timber: 1, metal: 2, oil: 1, rares: 2, fish: 3, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 0, seaOil: 0.3, rivers: 0,
  },
  {
    id: 'twin-isles', name: 'Twin Isles', layout: 'bigIslands',
    blurb: 'A few large islands; neighbours may share one. Metal is scarce and every drop of oil lies offshore.',
    climates: [['temperate', 2], ['snow', 1]], timber: 1, metal: 1, oil: 2, rares: 2, fish: 2, ruins: 1,
    richZone: 'perLand', startOil: 0, startRares: 0, seaOil: 1, rivers: 0,
  },
  {
    id: 'distant-shores', name: 'Distant Shores', layout: 'colonial',
    blurb: 'You start on a poor shore with your rivals close by. Across the water lies a land of plenty.',
    climates: [['temperate', 2], ['forest', 1]], timber: 2, metal: 2, oil: 2, rares: 3, fish: 2, ruins: 2,
    richZone: 'mainland', startOil: 0, startRares: 0, seaOil: 0.2, rivers: 0,
  },
  {
    id: 'cyclades', name: 'Cyclades', layout: 'archipelago',
    blurb: 'Islands everywhere. Armies hop from shore to shore; most oil lies at sea.',
    climates: [['arid', 2], ['temperate', 2]], timber: 0, metal: 2, oil: 1, rares: 2, fish: 3, ruins: 1,
    richZone: 'perLand', startOil: 1, startRares: 1, seaOil: 0.65, rivers: 0,
  },
  {
    id: 'two-continents', name: 'Two Continents', layout: 'halves',
    blurb: 'Allies grow together on one continent, facing the others across a fish-rich channel.',
    climates: [['temperate', 2], ['steppe', 1], ['snow', 1]], timber: 2, metal: 2, oil: 2, rares: 2, fish: 3, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 1, seaOil: 0.25, rivers: 0,
  },
  {
    id: 'pisidian-lakes', name: 'Pisidian Lakes', layout: 'lakes',
    blurb: 'Starts at the edges, a chain of lakes in the middle, each with fish and oil beneath it.',
    climates: [['temperate', 3], ['forest', 1]], timber: 2, metal: 2, oil: 2, rares: 3, fish: 2, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 1, seaOil: 0.3, rivers: 0,
  },
  {
    id: 'syrian-desert', name: 'Syrian Desert', layout: 'open',
    blurb: 'Open sand with trees only at the oases. Wood is precious; oil and rare goods are everywhere.',
    climates: [['arid', 1]], timber: 0, metal: 2, oil: 3, rares: 3, fish: 0, ruins: 2,
    richZone: 'even', startOil: 2, startRares: 1, seaOil: 0, oilPairs: true, rivers: 0,
  },
  {
    id: 'taurus-range', name: 'Taurus Range', layout: 'mountainCore',
    blurb: 'Ranges and passes in the middle, forest round the rim, snow on everything. Hold the passes.',
    climates: [['snow', 3], ['steppe', 1]], timber: 3, metal: 3, oil: 1, rares: 2, fish: 0, ruins: 1,
    richZone: 'center', startOil: 1, startRares: 0, seaOil: 0, rivers: 0,
  },
  {
    id: 'inner-sea', name: 'Inner Sea', layout: 'innerSea',
    blurb: 'Land around a great inner sea. Its island holds rare goods and ruins: a base for any who take it.',
    climates: [['temperate', 2], ['arid', 2]], timber: 1, metal: 2, oil: 2, rares: 2, fish: 2, ruins: 1,
    richZone: 'center', startOil: 1, startRares: 0, seaOil: 0.25, rivers: 0,
  },
  {
    id: 'promised-land', name: 'Promised Land', layout: 'homeIslands',
    blurb: 'Each nation holds a cramped island. The rich mainland between them must be won.',
    climates: [['temperate', 2], ['forest', 1], ['arid', 1]], timber: 2, metal: 2, oil: 2, rares: 3, fish: 3, ruins: 2,
    richZone: 'mainland', startOil: 1, startRares: 1, seaOil: 0.3, rivers: 0,
  },
  {
    id: 'the-straits', name: 'The Straits', layout: 'straits',
    blurb: 'Broad lands split by narrow straits. Fords cross them; guns reach across them.',
    climates: [['arid', 2], ['temperate', 2]], timber: 2, metal: 2, oil: 2, rares: 2, fish: 1, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 1, seaOil: 0.2, rivers: 0,
  },
  {
    id: 'anatolian-plateau', name: 'Anatolian Plateau', layout: 'open',
    blurb: 'One great land, no sea. Rivers, forests and ridges make every route a choice.',
    climates: [['steppe', 2], ['temperate', 2], ['snow', 1]], timber: 2, metal: 2, oil: 2, rares: 2, fish: 0, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 1, seaOil: 0, rivers: 3,
  },
  {
    id: 'cappadocia', name: 'Cappadocia', layout: 'mesa',
    blurb: 'Plateaus walled by cliffs, rich in metal at their feet. Every start sits on its own mesa.',
    climates: [['arid', 2], ['steppe', 1]], timber: 1, metal: 3, oil: 2, rares: 2, fish: 0, ruins: 1,
    richZone: 'even', startOil: 1, startRares: 1, seaOil: 0, rivers: 0,
  },
  {
    id: 'the-isthmus', name: 'The Isthmus', layout: 'isthmus',
    blurb: 'A long strip with everyone in a row, islands rich in metal offshore, and clusters of ruins.',
    climates: [['temperate', 1], ['arid', 1], ['snow', 1]], timber: 1, metal: 1, oil: 1, rares: 2, fish: 3, ruins: 3,
    richZone: 'perLand', startOil: 1, startRares: 0, seaOil: 0.4, rivers: 1,
  },
];

/** The first map layouts, still found in older saves and links. */
const LEGACY: Record<string, string> = {
  continental: 'lycian-coast', islands: 'aegean-shores', highlands: 'taurus-range', coastal: 'inner-sea',
};

export const RANDOM_MAP = 'random';

export function mapStyle(id: string): MapStyle {
  const key = LEGACY[id] ?? id;
  return MAP_STYLES.find((m) => m.id === key) ?? MAP_STYLES[0];
}

/** A style for a "random" pick, from the seed so every client agrees. */
export function resolveStyle(id: string, seed: number): MapStyle {
  if (id !== RANDOM_MAP) return mapStyle(id);
  return MAP_STYLES[(Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0) % MAP_STYLES.length];
}
