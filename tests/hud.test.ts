import { describe, expect, it } from 'vitest';
import { airDefenseFor, CITIZEN_BUILDS, ENTITY_DEFS, EntityKind, WONDERS } from '../src/data/entities';
import { START_RESOURCES } from '../src/data/resources';
import { LIBRARY_LINES, lineTechId, MAX_LINE_LEVEL, TECH_BASE, TECHS } from '../src/data/tech';
import { BUILD_KEYS, commandLabel, iconFor, missingResources } from '../src/ui/hud';

describe('command panel', () => {
  it('keeps all regular buildings one key away, including late defences', () => {
    const keys = CITIZEN_BUILDS.map(([key]) => key);
    expect([...keys, 'X', 'C', 'B'].sort()).toEqual([...BUILD_KEYS].sort());
    expect(new Map(CITIZEN_BUILDS).get('V')).toBe(EntityKind.MissileSilo);
    for (let age = 0; age < 8; age++) {
      const builds = [...CITIZEN_BUILDS.map(([, kind]) => kind), airDefenseFor(age) ?? EntityKind.AirDefenseGun];
      expect(new Set(builds).size).toBe(builds.length);
      expect(builds.every(k => ENTITY_DEFS[k].building && !ENTITY_DEFS[k].wonder)).toBe(true);
    }
    expect(new Set(WONDERS.map(iconFor)).size).toBe(WONDERS.length);
  });

  it('uses the destination name and silhouette on every upgrade', () => {
    for (const tech of Object.values(TECHS)) {
      if (tech.type !== 'upgrade') continue;
      expect(iconFor(tech.id)).toBe(iconFor(tech.to!));
      expect(commandLabel({ id: `tech:${tech.id}`, key: 'A', title: tech.name, desc: '', enabled: true, icon: iconFor(tech.id) }))
        .toBe(ENTITY_DEFS[tech.to!].name);
    }
    expect(iconFor(EntityKind.Howitzer)).not.toBe(iconFor(EntityKind.Catapult));
    expect(Object.values(ENTITY_DEFS).filter(d => iconFor(d.kind) === 'alert')).toEqual([]);
  });

  it('shows the research line and target level for every tier', () => {
    for (const line of LIBRARY_LINES) {
      for (let level = 1; level <= MAX_LINE_LEVEL; level++) {
        const id = lineTechId(line, level);
        const button = { ...TECHS[id], id: `tech:${id}`, key: 'A', enabled: true, icon: iconFor(id), title: TECHS[id].name };
        expect(commandLabel(button)).toBe(`${line} ${level}`);
      }
    }
  });

  it('keeps age advances distinct from upgrades', () => {
    const id = TECH_BASE + 4;
    expect(commandLabel({ id: `tech:${id}`, key: 'Q', enabled: true, icon: iconFor(id), title: TECHS[id].name, desc: '' }))
      .toBe('Advance to the Enlightenment Age');
  });

  it('lists only missing resources in HUD order, including exact-cost purchases', () => {
    const res = START_RESOURCES.normal;
    expect(missingResources({ knowledge: 100, food: 400, timber: 300 }, res)).toBe('100 food, 50 knowledge');
    expect(missingResources({ food: 300, metal: 50 }, res)).toBe('');
    expect(missingResources({}, res)).toBe('');
  });
});
