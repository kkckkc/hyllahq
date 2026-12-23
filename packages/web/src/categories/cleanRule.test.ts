import { describe, expect, it } from 'vitest';
import { cleanRule } from './cleanRule';

describe('cleanRule', () => {
  it('drops empty criteria and too short text', () => {
    expect(
      cleanRule({ entity_type_id: 'p', status: undefined, family_ids: [], catalog: '', q: 'ab' })
    ).toEqual({
      entity_type_id: 'p',
      status: undefined,
      family_ids: undefined,
      catalog: undefined,
      attribute_filters: undefined,
      q: undefined
    });
  });
});
