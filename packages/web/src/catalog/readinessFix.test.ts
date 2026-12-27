import { describe, expect, it } from 'vitest';
import { fixesOf } from './readinessFix';

const issue = {
  code: 'required' as const,
  attribute_id: 'gtin',
  locale: null,
  entity_ids: ['variant'],
  rejection: null,
  rule_id: null
};

describe('fixesOf', () => {
  it('opens the value on the record that lacks it, in the channel and locale', () => {
    expect(fixesOf({ ...issue, locale: 'de_DE' }, 'amazon', 'model')).toEqual([
      {
        kind: 'content',
        entityId: 'variant',
        focus: { channel: 'amazon', locale: 'de_DE', attribute: 'gtin' }
      }
    ]);
  });

  it('opens the record shown when several records share the issue', () => {
    expect(fixesOf({ ...issue, entity_ids: ['a', 'b'] }, 'web', 'model')).toEqual([
      { kind: 'content', entityId: 'model', focus: { channel: 'web', attribute: 'gtin' } }
    ]);
  });

  it('opens the assets for missing or expired assets', () => {
    expect(fixesOf({ ...issue, code: 'asset', attribute_id: null }, 'web', 'model')).toEqual([
      { kind: 'assets', entityId: 'variant' }
    ]);
  });

  it('opens the assets for asset rules and alt text', () => {
    expect(fixesOf({ ...issue, code: 'asset_rule', attribute_id: null }, 'web', 'model')).toEqual([
      { kind: 'assets', entityId: 'variant' }
    ]);
  });

  it('leads to the categories of the record for one that is required', () => {
    expect(fixesOf({ ...issue, code: 'category', attribute_id: null }, 'web', 'model')).toEqual([
      { kind: 'categories', entityId: 'variant' }
    ]);
  });

  it('offers the channel setup and dismissal for a rejection without a field', () => {
    const rejection = {
      id: 'r1',
      channel: 'web',
      entity_id: 'variant',
      locale: '',
      field: null,
      code: null,
      reason: 'No',
      created_at: '2026-01-01T00:00:00.000Z'
    };
    expect(
      fixesOf({ ...issue, code: 'rejected', attribute_id: null, rejection }, 'web', 'model')
    ).toEqual([{ kind: 'channel' }, { kind: 'dismiss', rejectionId: 'r1' }]);
    expect(fixesOf({ ...issue, code: 'rejected', rejection }, 'web', 'model')[0]).toMatchObject({
      kind: 'content',
      focus: { attribute: 'gtin' }
    });
  });

  it('leads from a failed check to the value it asks for and to the rule', () => {
    const failed = { ...issue, code: 'check' as const, rule_id: 'r1' };
    const rule = { kind: 'rule', ruleId: 'r1' };
    expect(fixesOf(failed, 'web', 'model')).toEqual([
      {
        kind: 'content',
        entityId: 'variant',
        focus: { channel: 'web', attribute: 'gtin' }
      },
      rule
    ]);
    // One that is only about the family has no value
    expect(fixesOf({ ...failed, attribute_id: null }, 'web', 'model')).toEqual([rule]);
  });
});
