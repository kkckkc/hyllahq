import { describe, expect, it } from 'vitest';
import { criterionOf, draftOf, emptyDraft } from './criterionDraft';

describe('criterion draft', () => {
  it('needs an attribute and a limit for a text length', () => {
    const draft = { ...emptyDraft, kind: 'text_length' as const };
    expect(criterionOf(draft)).toBeNull();
    expect(criterionOf({ ...draft, attributeId: 'a' })).toBeNull();
    expect(criterionOf({ ...draft, attributeId: 'a', max: 5 })).toEqual({
      kind: 'text_length',
      weight: 1,
      channel: null,
      config: { attribute_id: 'a', max: 5, unit: 'words' }
    });
  });

  it('keeps a criterion through editing', () => {
    const criterion = {
      id: 'c',
      entity_type_id: 't',
      kind: 'image_count' as const,
      weight: 3,
      channel: 'web',
      config: { min: 2, role_code: 'main' }
    };
    const { id: _, entity_type_id: __, ...input } = criterion;
    expect(criterionOf(draftOf(criterion))).toEqual(input);
  });
});
