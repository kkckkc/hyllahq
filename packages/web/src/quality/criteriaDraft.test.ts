import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { describe, expect, it } from 'vitest';
import { criteriaChanged, criteriaChanges, newCriterion } from './criteriaDraft';

const completeness: QualityCriterion = {
  id: 'a',
  entity_type_id: 't',
  kind: 'completeness',
  channel: null,
  weight: 1,
  config: {}
};
const images: QualityCriterion = {
  id: 'b',
  entity_type_id: 't',
  kind: 'image_count',
  channel: 'web',
  weight: 2,
  config: { min: 3 }
};

describe('criteriaChanges', () => {
  it('is empty without a draft, and for the saved criteria', () => {
    expect(criteriaChanged([completeness], null)).toBe(false);
    expect(criteriaChanged([completeness, images], [images, { ...completeness }])).toBe(false);
  });

  it('finds added, changed and removed criteria', () => {
    const added = newCriterion('t', images);
    const changed = { ...images, weight: 5 };
    expect(criteriaChanges([completeness, images], [changed, added])).toEqual({
      create: [expect.objectContaining({ kind: 'image_count', channel: 'web' })],
      update: [{ id: 'b', criterion: expect.objectContaining({ weight: 5 }) }],
      remove: ['a']
    });
  });

  it('does not send the id of a criterion that is added', () => {
    const [created] = criteriaChanges([], [newCriterion('t', completeness)]).create;
    expect(created).not.toHaveProperty('id');
    expect(created).not.toHaveProperty('entity_type_id');
  });
});
