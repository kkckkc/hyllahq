import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { actionOf, type BulkDraft, EVERY, emptyDraft } from './bulkActionDraft';

const name = {
  id: 'name',
  type: 'text',
  localizable: true,
  scopable: false,
  overridable: false,
  config: {}
} as unknown as Attribute;
const weight = {
  id: 'weight',
  type: 'number',
  localizable: false,
  scopable: true,
  overridable: true,
  config: {}
} as unknown as Attribute;
const attributes = [name, weight];
const draft = (changes: Partial<BulkDraft>) => ({ ...emptyDraft('sv-SE', '*'), ...changes });

describe('actionOf', () => {
  it('waits for an attribute and a value', () => {
    expect(actionOf(draft({}), attributes)).toBeNull();
    expect(actionOf(draft({ attributeId: 'name' }), attributes)).toBeNull();
  });

  it('addresses the value as the attribute varies', () => {
    const value = { kind: 'text', text: '1.5' } as const;
    expect(
      actionOf(draft({ attributeId: 'weight', value, includeOverrides: true }), attributes)
    ).toEqual({
      type: 'set',
      attribute_id: 'weight',
      locale: '*',
      channel: '*',
      value: 1.5,
      include_overrides: true
    });
    expect(
      actionOf(draft({ type: 'fill_empty', attributeId: 'name', value }), attributes)
    ).toMatchObject({ type: 'fill_empty', locale: 'sv-SE', value: '1.5' });
  });

  it('finds in every text attribute, locale and channel unless narrowed', () => {
    const find = { type: 'find_replace', find: 'a', locale: EVERY, channel: undefined } as const;
    expect(actionOf(draft(find), attributes)).toEqual({
      type: 'find_replace',
      attribute_ids: ['name'],
      find: 'a',
      replace: '',
      match_case: false,
      whole_value: false
    });
    expect(actionOf(draft({ ...find, locale: 'en' }), attributes)).toMatchObject({
      locales: ['en']
    });
  });

  it.each(['*', 'web', 'every'])('uses %s as an explicit find and replace channel', channel => {
    expect(actionOf(draft({ type: 'find_replace', find: 'a', channel }), attributes)).toMatchObject(
      {
        channels: [channel]
      }
    );
  });
});
