import type { ModelDocument, ModelItem } from '@hyllahq/api-types/modelTransferContract';
import { describe, expect, it } from 'vitest';
import { canonicalize, diffModel, duplicates, reconcile } from './diffModel';

const document = (sections: Partial<ModelDocument>): ModelDocument =>
  canonicalize({ format: 'hyllahq.model', version: 1, ...sections });

const attribute = (
  code: string,
  extra: Partial<ModelItem<'attributes'>> = {}
): ModelItem<'attributes'> => ({
  code,
  label: code,
  description: '',
  type: 'text',
  config: {},
  scope: { kind: 'global' },
  localizable: false,
  scopable: false,
  key_attribute: false,
  overridable: false,
  sources: null,
  sort_order: 0,
  archived: false,
  groups: [],
  ...extra
});

const channel = (locales: string[]): ModelItem<'channels'> => ({
  code: 'shop',
  label: 'Shop',
  catalog: null,
  locales,
  category_trees: [],
  syndication_level: null,
  currencies: [],
  mappings: [],
  templates: [],
  content_generation: null,
  assets: { video: 'file', document: 'file', renditions: [], rules: [] }
});

const locale = (code: string) => ({ code, label: code, fallback_code: null, enabled: true });

const summary = (current: ModelDocument, incoming: ModelDocument) =>
  diffModel(current, incoming).map(({ key, action, fields }) => [key, action, ...fields]);

describe('diffModel', () => {
  it('reports what is added, changed and only in the target', () => {
    const current = document({ attributes: [attribute('a'), attribute('b')] });
    const incoming = document({
      attributes: [attribute('b', { label: 'Bee' }), attribute('c')]
    });
    expect(summary(current, incoming)).toEqual([
      ['b', 'change', 'label'],
      ['c', 'add'],
      ['a', 'remove']
    ]);
  });

  it('leaves a section the document does not have alone', () => {
    expect(summary(document({ attributes: [attribute('a')] }), document({}))).toEqual([]);
  });

  it('does not make a restricted passport attribute public', () => {
    const mapped = (passport_access?: 'safety') =>
      document({
        channels: [
          {
            ...channel([]),
            mappings: [
              {
                attribute: 'a',
                target_field: 'a',
                unit: null,
                decimals: null,
                value_map: {},
                locale_value_maps: {},
                ...(passport_access && { passport_access })
              }
            ]
          }
        ]
      });
    // A document from before mappings had it
    const { document: result } = reconcile(mapped('safety'), mapped(), false);
    expect(result.channels![0]!.mappings[0]!.passport_access).toBe('safety');
    const { document: added } = reconcile(document({}), mapped(), false);
    expect(added.channels![0]!.mappings[0]!.passport_access).toBe('public');
  });

  it('ignores the order of what is a set', () => {
    expect(
      summary(
        document({ attributes: [attribute('a', { groups: ['x', 'y'] })] }),
        document({ attributes: [attribute('a', { groups: ['y', 'x'] })] })
      )
    ).toEqual([]);
  });

  it('does not list what cannot go on its own', () => {
    const current = document({
      attributes: [attribute('a', { archived: true })],
      families: [
        {
          entity_type: 'product',
          code: 'default',
          label: 'Product',
          sort_order: 0,
          groups: [],
          requirements: []
        }
      ]
    });
    expect(summary(current, document({ attributes: [], families: [] }))).toEqual([]);
  });

  it('finds items the document names twice', () => {
    expect(duplicates(document({ locales: [locale('en'), locale('en')] }))).toMatchObject([
      { section: 'locales', key: 'en' }
    ]);
  });
});

describe('reconcile', () => {
  it('keeps criteria that a document does not have, and says what a change of kind does', () => {
    const smart = (values: string[], applies_to?: 'records') => ({
      entity_type: 'product',
      ...(applies_to && { applies_to }),
      record_filter: {
        match: 'all' as const,
        conditions: [{ field: 'family' as const, op: 'any_of' as const, values }]
      }
    });
    const withCriteria = (criteria?: ModelItem<'categories'>['criteria']) =>
      document({
        categories: [
          {
            tree: 'web',
            code: 'a',
            parent: null,
            label: 'A',
            sort_order: 0,
            ...(criteria !== undefined && { criteria })
          }
        ]
      });
    const changes = (current: ModelDocument, incoming: ModelDocument) => {
      const { document: target, notes } = reconcile(current, incoming, false);
      return diffModel(current, target, notes);
    };
    const mine = withCriteria(smart(['x', 'y'], 'records'));
    expect(changes(mine, withCriteria())).toEqual([]);
    expect(changes(mine, withCriteria(smart(['y', 'x'])))).toEqual([]);
    expect(changes(mine, withCriteria(null))).toMatchObject([
      { fields: ['criteria'], criteria: { after: null }, note: expect.stringContaining('manual') }
    ]);
    expect(changes(withCriteria(null), mine)).toMatchObject([
      { criteria: { before: null }, note: expect.stringContaining('by hand') }
    ]);
    expect(changes(document({ categories: [] }), withCriteria())).toMatchObject([
      { action: 'add', after: { criteria: null } }
    ]);
  });

  const select = (...codes: string[]) =>
    attribute('a', {
      type: 'select',
      config: { options: codes.map(code => ({ code, label: code, retired: false })) }
    });
  const options = (result: ReturnType<typeof reconcile>) =>
    (result.document.attributes![0]!.config as { options: { code: string; retired: boolean }[] })
      .options;

  it('keeps options only the target has, and retires them when removal is asked for', () => {
    const current = document({ attributes: [select('red', 'blue')] });
    const incoming = document({ attributes: [select('red')] });
    expect(options(reconcile(current, incoming, false))[1]).toMatchObject({ retired: false });
    expect(options(reconcile(current, incoming, true))[1]).toMatchObject({
      code: 'blue',
      retired: true
    });
  });

  it('keeps the approval setting of a language when the document has none', () => {
    const current = document({ locales: [{ ...locale('sv'), review_translations: true }] });
    const incoming = document({ locales: [locale('en'), locale('sv')] });
    const result = reconcile(current, incoming, false).document;
    expect(result.locales).toMatchObject([
      { code: 'en', review_translations: false },
      { code: 'sv', review_translations: true }
    ]);
    expect(summary(current, result)).toEqual([['en', 'add']]);

    const off = document({ locales: [{ ...locale('sv'), review_translations: false }] });
    expect(summary(current, reconcile(current, off, false).document)).toEqual([
      ['sv', 'change', 'review_translations']
    ]);
  });

  it('keeps links to what only the target has unless removal is asked for', () => {
    const current = document({
      locales: [locale('de'), locale('en')],
      channels: [channel(['de', 'en'])]
    });
    const incoming = document({ locales: [locale('en')], channels: [channel(['en'])] });
    expect(reconcile(current, incoming, false).document.channels![0]!.locales).toEqual([
      'de',
      'en'
    ]);
    expect(reconcile(current, incoming, true).document.channels![0]!.locales).toEqual(['en']);
  });

  it('keeps the types of plugins, and what is set on them, as they are here', () => {
    const model = (label: string, code: string) =>
      document({
        entity_types: [
          {
            code: 'dpp.battery',
            label,
            icon: null,
            sort_order: 0,
            plugin: 'dpp',
            asset_roles: [],
            base_groups: [],
            identifier_types: [{ code, label: code, format: 'text' }],
            requirements: []
          }
        ],
        variant_definitions: [
          {
            entity_type: 'dpp.battery',
            family: 'default',
            code,
            label,
            levels: [{ axes: ['a'], attributes: [] }]
          }
        ],
        quality_criteria: [
          {
            entity_type: 'dpp.battery',
            kind: 'text_length',
            channel: null,
            weight: 1,
            config: { attribute: code, min: 1 }
          }
        ]
      });
    const current = model('Here', 'mine');
    for (const remove of [false, true]) {
      const result = reconcile(current, model('There', 'theirs'), remove);
      expect(result.problems).toEqual([]);
      expect(summary(current, result.document)).toEqual([]);
    }
  });
});
