import { catalogScope, channelScope, sharedScope } from '../contentScope';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { describe, expect, it } from 'vitest';
import { actionOf, type BulkDraft, emptyDraft } from './bulkActionDraft';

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
const draft = (changes: Partial<BulkDraft>) => ({ ...emptyDraft(), ...changes });
const here = { locale: 'sv-SE', scope: sharedScope };

describe('actionOf', () => {
  it('waits for an attribute and a value', () => {
    expect(actionOf(draft({}), attributes, here)).toBeNull();
    expect(actionOf(draft({ attributeId: 'name' }), attributes, here)).toBeNull();
  });

  it('addresses the value as the attribute varies', () => {
    const value = { kind: 'text', text: '1.5' } as const;
    expect(
      actionOf(draft({ attributeId: 'weight', value, includeOverrides: true }), attributes, here)
    ).toEqual({
      type: 'set',
      attribute_id: 'weight',
      locale: '*',
      catalog: '*',
      channel: '*',
      value: 1.5,
      include_overrides: true
    });
    expect(
      actionOf(draft({ onlyEmpty: true, attributeId: 'name', value }), attributes, here)
    ).toMatchObject({ type: 'fill_empty', locale: 'sv-SE', value: '1.5' });
    expect(actionOf(draft({ attributeId: 'name', value }), attributes, here)).toMatchObject({
      type: 'set',
      locale: 'sv-SE'
    });
  });

  it('needs a locale for a localized attribute', () => {
    const value = { kind: 'text', text: 'x' } as const;
    expect(actionOf(draft({ attributeId: 'name', value }), attributes, {})).toBeNull();
  });

  it('finds in every text attribute, locale and scope until the header narrows it', () => {
    const find = draft({ type: 'find_replace', find: 'a' });
    expect(actionOf(find, attributes, {})).toEqual({
      type: 'find_replace',
      attribute_ids: ['name'],
      find: 'a',
      replace: '',
      match_case: false,
      whole_value: false
    });
    expect(actionOf(find, attributes, { locale: 'en' })).toMatchObject({ locales: ['en'] });
  });

  it.each([
    ['shared values', sharedScope, { channels: ['*'] }],
    ['a channel', channelScope('every'), { channels: ['every'] }],
    ['a catalog', catalogScope('every'), { catalogs: ['every'] }]
  ])('finds in %s when that is the scope', (_name, scope, named) => {
    const { channels, catalogs } = actionOf(
      draft({ type: 'find_replace', find: 'a' }),
      attributes,
      { scope }
    ) as { channels?: string[]; catalogs?: string[] };
    expect({ channels, catalogs }).toEqual({ channels: undefined, catalogs: undefined, ...named });
  });
});
