export const RESOURCES = ['food', 'timber', 'metal', 'wealth', 'knowledge', 'oil'] as const;
export type ResourceId = (typeof RESOURCES)[number];
export type ResourceBag = Record<ResourceId, number>;

export type StartResources = 'normal' | 'high' | 'deathmatch';

export const START_RESOURCES: Record<StartResources, ResourceBag> = {
  normal: { food: 300, timber: 300, metal: 100, wealth: 100, knowledge: 50, oil: 0 },
  high: { food: 2000, timber: 2000, metal: 1500, wealth: 1500, knowledge: 1000, oil: 0 },
  deathmatch: { food: 20000, timber: 20000, metal: 20000, wealth: 20000, knowledge: 20000, oil: 20000 },
};

export const RESOURCE_LABEL: Record<ResourceId, string> = {
  food: 'Food',
  timber: 'Timber',
  metal: 'Metal',
  wealth: 'Wealth',
  knowledge: 'Knowledge',
  oil: 'Oil',
};
