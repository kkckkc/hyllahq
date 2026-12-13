import { describe, expect, it } from 'vitest';
import { type EntityMatchFilter, withoutImpliedReach } from './entitiesDatabase';

const filter = (extra: Partial<EntityMatchFilter>): EntityMatchFilter => ({
  entity_type_id: 'product',
  ...extra
});

describe('withoutImpliedReach', () => {
  it('drops the reach when a grant covers the catalogs the records are held to', () => {
    const asked = filter({
      in_catalogs: ['outlet'],
      value_reach: [{ catalogs: ['outlet', 'web'] }]
    });
    expect(withoutImpliedReach(asked).value_reach).toBeUndefined();
    expect(withoutImpliedReach(asked).in_catalogs).toEqual(['outlet']);
  });

  it('keeps the other limits of such a grant', () => {
    const asked = filter({
      in_catalogs: ['outlet'],
      value_reach: [{ catalogs: ['outlet'], locales: ['sv'] }]
    });
    expect(withoutImpliedReach(asked).value_reach).toEqual([{ locales: ['sv'] }]);
  });

  it('keeps a grant that covers only some of the catalogs', () => {
    const asked = filter({
      in_catalogs: ['outlet', 'web'],
      value_reach: [{ catalogs: ['outlet'], locales: ['sv'] }, { catalogs: ['web'] }]
    });
    expect(withoutImpliedReach(asked)).toEqual(asked);
  });

  it('keeps the reach when the records are not held to catalogs', () => {
    const asked = filter({ value_reach: [{ catalogs: ['outlet'] }] });
    expect(withoutImpliedReach(asked)).toBe(asked);
  });
});
