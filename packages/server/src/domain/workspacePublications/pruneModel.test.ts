import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { describe, expect, it } from 'vitest';
import {
  assetRole,
  attribute,
  family,
  group,
  locale,
  model,
  relationType,
  type
} from './testing/modelFixture';
import { pruneModel } from './pruneModel';

const prune = (document: ModelDocument, families: string[], definitions: string[] = []) =>
  pruneModel(document, {
    families: new Set(families),
    definitions: new Set(definitions),
    locales: new Set(['sv']),
    roles: new Set(['hero']),
    relationTypes: new Set(['made_of'])
  });
const codes = (items: { code: string }[] | undefined) => items?.map(item => item.code);

describe('names by locale', () => {
  it('keeps the translations into the locales that are published', () => {
    const labels = { sv: 'Namn', de: 'Name' };
    const pruned = prune(
      model({
        locales: [locale('en'), locale('sv', 'en'), locale('de')],
        attribute_groups: [{ ...group('basic'), labels }],
        attributes: [{ ...attribute('name', ['basic']), labels }],
        entity_types: [{ ...type('product', ['basic']), labels }],
        families: [{ ...family('product', 'default'), labels }],
        asset_roles: [],
        relation_types: [],
        variant_definitions: []
      }),
      ['product/default']
    );
    for (const section of ['attribute_groups', 'attributes', 'entity_types', 'families'] as const) {
      expect(pruned[section]?.[0]?.labels, section).toEqual({ sv: 'Namn' });
    }
  });
});

const document = model({
  relation_types: [
    relationType('made_of', ['product', 'material'], ['brand']),
    relationType('unused')
  ],
  locales: [locale('en'), locale('sv', 'en'), locale('de')],
  asset_roles: [assetRole('hero', 'extra'), assetRole('extra'), assetRole('manual')],
  attribute_groups: [
    { ...group('basic'), sources: ['import:erp'] },
    group('brand'),
    group('shoes'),
    group('unused')
  ],
  attributes: [
    { ...attribute('name', ['basic', 'unused']), sources: ['import:erp', 'ui'] },
    attribute('brand', ['basic'], 'entity_reference', { entity_types: ['brand'] }),
    attribute('title', ['brand']),
    { ...attribute('old', ['basic']), archived: true },
    { ...attribute('size', ['shoes']), archived: true },
    {
      ...attribute('fit', ['shoes']),
      scope: { kind: 'family', entity_type: 'product', code: 'hats' }
    },
    attribute('other', ['unused'])
  ],
  entity_types: [
    { ...type('product', ['basic']), requirements: [{ channel: 'web', attribute: 'name' }] },
    type('brand', ['brand']),
    type('material')
  ],
  families: [
    family('product', 'default'),
    family('product', 'shoes', ['shoes']),
    family('product', 'hats', ['unused']),
    family('brand', 'default'),
    family('material', 'default')
  ],
  variant_definitions: [
    {
      entity_type: 'product',
      family: 'shoes',
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: ['size'], attributes: ['fit', 'old'] }]
    }
  ]
});

describe('pruneModel', () => {
  it('keeps what the families need, following references and locale fallbacks', () => {
    const pruned = prune(document, ['product/default']);
    expect(codes(pruned.entity_types)).toEqual(['product', 'brand']);
    expect(pruned.families?.map(item => `${item.entity_type}/${item.code}`)).toEqual([
      'product/default',
      'brand/default'
    ]);
    expect(codes(pruned.attribute_groups)).toEqual(['basic', 'brand']);
    expect(codes(pruned.attributes)).toEqual(['name', 'brand', 'title']);
    expect(pruned.attributes?.[0]?.groups).toEqual(['basic']);
    expect(codes(pruned.locales)).toEqual(['en', 'sv']);
    expect(pruned.variant_definitions).toEqual([]);
  });

  it('keeps the asset roles in use, and those they demote to', () => {
    expect(codes(prune(document, ['product/default']).asset_roles)).toEqual(['hero', 'extra']);
  });

  it('keeps the roles that a type accepts as far as they are published', () => {
    const named = {
      ...document,
      entity_types: document.entity_types!.map(item => ({
        ...item,
        asset_roles: [
          { role: 'hero', kinds: null },
          { role: 'unused', kinds: null }
        ]
      }))
    };
    expect(prune(named, ['product/default']).entity_types?.[0]?.asset_roles).toEqual([
      { role: 'hero', kinds: null }
    ]);
    expect(prune(document, ['product/default']).entity_types?.[0]?.asset_roles).toEqual([]);
  });

  it('keeps the relation types in use, narrowed to the published types', () => {
    expect(prune(document, ['product/default']).relation_types).toEqual([
      relationType('made_of', ['product'], ['brand'])
    ]);
  });

  it('leaves out source precedence and requirements', () => {
    const pruned = prune(document, ['product/default']);
    expect(pruned.attributes?.[0]?.sources).toBeNull();
    expect(pruned.attribute_groups?.[0]?.sources).toBeNull();
    expect(pruned.entity_types?.[0]?.requirements).toEqual([]);
  });

  it('keeps an archived axis, and makes global what was local to a family left behind', () => {
    const pruned = prune(document, ['product/shoes'], ['product/shoes/sizes']);
    expect(pruned.attributes?.find(item => item.code === 'size')?.archived).toBe(false);
    expect(pruned.attributes?.find(item => item.code === 'fit')?.scope).toEqual({ kind: 'global' });
    expect(pruned.variant_definitions?.[0]?.levels).toEqual([
      { axes: ['size'], attributes: ['fit'] }
    ]);
  });
});
