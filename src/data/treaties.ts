/** An optional path to victory alongside conquest and the time limit. */
export type Objective = 'off' | 'dominion' | 'wonders';
export const OBJECTIVES: [Objective, string][] = [['off', 'None'], ['dominion', 'Most rare sites'], ['wonders', 'Two wonders']];
/** Hold the objective continuously, measured at one-second intervals. */
export const HOLD_SECONDS = 120;
/** Extra wealth per minute at each trading partner's markets, before caps. */
export const PACT_RATE = 15;
