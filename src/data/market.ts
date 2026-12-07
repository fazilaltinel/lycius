import type { ResourceId } from './resources';

/**
 * The market, as in the genre's classic: food, timber, metal and oil are bought and sold for
 * wealth, 100 at a time. Prices are shared by every player: each purchase raises a resource's
 * price, each sale lowers it, and prices drift back toward the base over time. Knowledge cannot
 * be traded.
 */
export const TRADE_RESOURCES = ['food', 'timber', 'metal', 'oil'] as const satisfies readonly ResourceId[];
export type TradeResource = (typeof TRADE_RESOURCES)[number];

/** Units bought or sold per trade. */
export const TRADE_LOT = 100;
/** Starting (and resting) price of a lot, in wealth. */
export const BASE_PRICE = 100;
/** Price change per lot traded. */
export const PRICE_STEP = 4;
export const PRICE_MIN = 25;
export const PRICE_MAX = 400;
/** A sale pays this share of the buying price (percent). */
export const SELL_PCT = 70;
/** Ticks between one-point drifts back toward the base price. */
export const PRICE_DRIFT_EVERY = 50;

/** Wealth a sale of one lot pays at `price`. */
export const sellPrice = (price: number) => Math.floor((price * SELL_PCT) / 100);
