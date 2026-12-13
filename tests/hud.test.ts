import { describe, expect, it } from 'vitest';
import { START_RESOURCES } from '../src/data/resources';
import { LIBRARY_LINES, lineTechId, MAX_LINE_LEVEL, TECH_BASE, TECHS } from '../src/data/tech';
import { commandLabel, iconFor, missingResources } from '../src/ui/hud';

describe('command panel', () => {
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
