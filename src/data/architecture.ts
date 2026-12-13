import { BRAND } from './palette';

/** Local stone, secondary walls, roof covering and dressed edges in age order. */
export const ARCHITECTURE = [
  { wall: '#dab17c', secondary: '#b57b50', roof: '#ad774d', trim: '#f2d097' },
  { wall: '#f5e7ca', secondary: '#d9bf92', roof: '#bc5736', trim: '#fff5d9' },
  { wall: '#adaba0', secondary: '#d6bf97', roof: '#49576a', trim: '#d9d1b8' },
  { wall: '#e5c497', secondary: '#bf9165', roof: '#9e4732', trim: '#fae5bc' },
  { wall: '#e0bb86', secondary: BRAND.limestone, roof: '#515a67', trim: '#fff2d2' },
  { wall: '#9f5140', secondary: '#ba7651', roof: '#4d565c', trim: '#efcf9d' },
  { wall: '#c9c5b9', secondary: '#989990', roof: '#686e6d', trim: '#efe8d6' },
  { wall: '#80b4c9', secondary: '#54849f', roof: '#394f60', trim: '#e3e8e5' },
];

/** National building traditions in nation order. The base kit uses index zero. */
export const TRADITIONS = [
  null,
  { roof: '#465769', trim: '#d6d2c4', pitch: 1.15, ridge: .88, band: 0 }, // Taurian slate
  { roof: '#a64b32', trim: '#f3e4bc', pitch: .86, ridge: .72, band: 1 }, // Ankyrian tile
  { roof: '#476457', trim: '#daaf74', pitch: 1.12, ridge: .26, band: 2 }, // Kutarian hipped roofs
  { roof: '#49817a', trim: '#e9be78', pitch: .78, ridge: .58, band: 1 }, // Lydoran copper
  { roof: '#663c32', trim: '#bf9374', pitch: .72, ridge: .94, band: 0 }, // Hattoran brick
  { roof: '#485775', trim: '#ded6b7', pitch: 1.08, ridge: .48, band: 2 }, // Gordian ceramics
];
