import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import { describe, expect, it } from 'vitest';
import { type CatalogSearch, validateCatalogSearch } from './catalogSearch';
import {
  backToPanel,
  editorSearchOf,
  recordSearchOf,
  requestOf,
  searchOf,
  shownSearch
} from './searchFilter';

const all = (...conditions: Condition[]): RecordFilter => ({ match: 'all', conditions });
const color: Condition = {
  field: 'attribute',
  attribute_id: 'color',
  op: 'any_of',
  values: ['red']
};

const panelSearches: CatalogSearch[] = [
  {},
  { q: 'jacket', status: 'active', families: ['a', 'b'], catalog: 'sweden' },
  { categories: ['c'], outdated: 'sv' },
  { uncategorized: 'master' },
  {
    channel: 'web',
    locale: 'sv',
    attributes: [
      { attribute_id: 'color', values: ['red'] },
      { attribute_id: 'weight', min: '5' }
    ]
  },
  { completenessChannel: 'web', completenessLocale: '', incomplete: true },
  { completenessChannel: 'web', completenessLocale: 'sv', completenessMin: 80 },
  { completenessChannel: 'web', completenessLocale: 'sv' },
  { readiness: 'not_ready', readinessChannel: 'web', readinessLocale: '' },
  { signalChannel: 'web', signalKind: 'rating', signalMax: 3, signalSort: 'asc' }
];

describe('the filters of the panel', () => {
  it('go from the URL to a saved view and back', () => {
    for (const search of panelSearches) {
      expect(validateCatalogSearch(search)).toEqual(search);
      expect(searchOf(recordSearchOf(search))).toEqual(search);
    }
  });

  it('become conditions and go back, asking the same', () => {
    for (const search of panelSearches) {
      const conditions = validateCatalogSearch(editorSearchOf(search));
      expect(conditions.filter).toBeDefined();
      expect(recordSearchOf(conditions)).toEqual(recordSearchOf(search));
      expect(backToPanel(conditions)).toEqual(search);
    }
  });

  it('are sent as conditions', () => {
    expect(requestOf({ status: 'archived', archive: 'pending', locale: 'sv' })).toEqual({
      locale: 'sv',
      archive_state: 'pending',
      record_filter: JSON.stringify(all({ field: 'status', op: 'any_of', values: ['archived'] }))
    });
    expect(requestOf({ q: 'ab' })).toEqual({});
  });
});

describe('what the panel cannot show', () => {
  const beyond: RecordFilter[] = [
    { match: 'any', conditions: [color, { field: 'text', text: 'jacket' }] },
    all({ field: 'status', op: 'none_of', values: ['archived'] }),
    all({ field: 'status', op: 'any_of', values: ['draft', 'active'] }),
    all({ field: 'attribute', attribute_id: 'color', op: 'is_empty' }),
    all(color, { ...color, values: ['blue'] }),
    all({ field: 'text', text: 'jacket' }, { field: 'text', text: 'winter' }),
    all({ field: 'identifier', op: 'is_not_empty', system: 'gtin' }),
    all({ field: 'completeness', channel: 'web', locale: 'sv', max: 50 }),
    all({ field: 'completeness', channel: 'web', locale: 'sv', min: 0 }),
    all(
      { field: 'category', op: 'any_of', values: ['c'] },
      { field: 'uncategorized', tree: 'master' }
    )
  ];

  it('stays conditions, all of them, also in the URL', () => {
    for (const record_filter of beyond) {
      const search = searchOf({ record_filter, list_options: {} });
      expect(search).toEqual({ filter: record_filter });
      expect(validateCatalogSearch(search)).toEqual(search);
      expect(backToPanel(search)).toBeNull();
    }
  });

  it('is shown as conditions when an older link holds it', () => {
    const attributes = [
      { attribute_id: 'color', values: ['red'] },
      { attribute_id: 'color', values: ['blue'] }
    ];
    const shown = shownSearch({ attributes, locale: 'sv' });
    expect(shown.filter?.conditions).toHaveLength(2);
    expect(shown.locale).toBe('sv');
    expect(shownSearch({ q: 'jacket' })).toEqual({ q: 'jacket' });
  });
});

describe('conditions in the URL', () => {
  it('leave out the filters of the panel, and keep what the list shows', () => {
    const filter = all();
    expect(
      validateCatalogSearch({
        filter,
        q: 'jacket',
        channel: 'web',
        locale: 'sv',
        columns: ['a'],
        page: 2
      })
    ).toEqual({ filter, locale: 'sv', columns: ['a'], page: 2 });
  });

  it('keep the state of deletion while only archived records are asked for', () => {
    const archived = all({ field: 'status', op: 'any_of', values: ['archived'] });
    expect(validateCatalogSearch({ filter: archived, archive: 'pending' }).archive).toBe('pending');
    expect(validateCatalogSearch({ filter: all(), archive: 'pending' }).archive).toBeUndefined();
  });

  it('go back to a panel that shows what they are about', () => {
    const filter = all({ field: 'completeness', channel: 'web', locale: 'sv', max: 99 });
    expect(backToPanel({ filter, view: 'v', page: 3 })).toEqual({
      completenessChannel: 'web',
      completenessLocale: 'sv',
      incomplete: true,
      view: 'v'
    });
  });
});
