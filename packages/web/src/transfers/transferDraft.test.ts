import { describe, expect, it } from 'vitest';
import {
  type ColumnDraft,
  describeProgress,
  draftsFromSource,
  guessColumn,
  guessSourceCode,
  guessSystem,
  guessValueMap,
  isXmlFile,
  mappingProblem,
  optionsOf,
  sameMapping,
  sampleCodes,
  sourceProblem,
  toColumnMappings,
  progressRatio,
  resumePoint,
  statusLabel,
  withAttribute,
  splitByPolicy
} from './transferDraft';

const text = { type: 'text', config: {} };
const name = {
  id: 'a1',
  code: 'name',
  label: 'Name',
  localizable: true,
  scopable: false,
  ...text
};
const weight = {
  id: 'a2',
  code: 'weight',
  label: 'Net weight',
  localizable: false,
  scopable: false,
  type: 'number',
  config: {}
};
const title = {
  id: 'a3',
  code: 'title',
  label: 'Title',
  localizable: true,
  scopable: true,
  ...text
};
const colour = {
  id: 'a4',
  code: 'colour',
  label: 'Colour',
  localizable: false,
  scopable: false,
  type: 'select',
  config: {
    options: [
      { code: 'red', label: 'Red' },
      { code: 'blue', label: 'Blue' },
      { code: 'old', label: 'Old', retired: true }
    ]
  }
};
const attributes = [name, weight, title];

describe('guessColumn', () => {
  it('reads the headers an export writes', () => {
    expect(guessColumn('name@en', attributes)).toEqual({
      column: 'name@en',
      attribute_id: 'a1',
      locale: 'en',
      catalog: '*',
      channel: '*'
    });
    expect(guessColumn('title@sv-SE#web', attributes)).toMatchObject({
      attribute_id: 'a3',
      locale: 'sv-SE',
      catalog: '*',
      channel: 'web'
    });
  });

  it('matches codes and labels in any case, and leaves a locale to pick', () => {
    expect(guessColumn('WEIGHT', attributes)).toMatchObject({
      attribute_id: 'a2',
      locale: '*'
    });
    expect(guessColumn('Net weight', attributes)).toMatchObject({
      attribute_id: 'a2'
    });
    expect(guessColumn('Name', attributes)).toMatchObject({
      attribute_id: 'a1',
      locale: ''
    });
    expect(guessColumn('Season', attributes)).toMatchObject({
      attribute_id: null
    });
  });
});

describe('withAttribute', () => {
  it('keeps the locale only when the attribute is localizable', () => {
    const draft: ColumnDraft = {
      column: 'x',
      attribute_id: 'a1',
      locale: 'en',
      catalog: '*',
      channel: '*'
    };
    expect(withAttribute(draft, weight)).toMatchObject({
      locale: '*',
      catalog: '*',
      channel: '*'
    });
    expect(withAttribute(draft, title)).toMatchObject({
      locale: 'en',
      catalog: '*',
      channel: ''
    });
    expect(withAttribute(draft, null)).toMatchObject({ attribute_id: null });
  });

  it('keeps a catalog, which takes the place of a channel', () => {
    const draft: ColumnDraft = {
      column: 'x',
      attribute_id: 'a3',
      locale: 'en',
      catalog: 'se',
      channel: '*'
    };
    expect(withAttribute(draft, title)).toMatchObject({ catalog: 'se', channel: '*' });
    expect(withAttribute(draft, weight)).toMatchObject({ catalog: '*', channel: '*' });
  });

  it('keeps a value map only for the same attribute', () => {
    const draft: ColumnDraft = {
      column: 'x',
      attribute_id: 'a4',
      locale: '*',
      catalog: '*',
      channel: '*',
      value_map: { RD: 'red' }
    };
    expect(withAttribute(draft, colour).value_map).toEqual({ RD: 'red' });
    expect(withAttribute(draft, weight).value_map).toBeUndefined();
  });
});

describe('guessSystem', () => {
  it('takes a defined system from the column name', () => {
    expect(guessSystem('ERP', ['erp'])).toBe('erp');
    expect(guessSystem('Supplier SKU', ['erp'])).toBe('');
    expect(guessSystem('sku', ['erp'])).toBe('');
  });
});

describe('mappingProblem', () => {
  const mapped: ColumnDraft = {
    column: 'Name',
    attribute_id: 'a1',
    locale: 'en',
    catalog: '*',
    channel: '*'
  };
  const match = { column: 'ERP', system: 'erp' };

  it('asks for an identifier column, a system and a complete mapping', () => {
    expect(mappingProblem([mapped], { column: '', system: 'erp' })).toMatch(/identifies/);
    expect(mappingProblem([mapped], { column: 'ERP', system: 'E R P' })).toMatch(/system/);
    expect(mappingProblem([{ ...mapped, attribute_id: null }], match)).toMatch(/at least one/);
    expect(mappingProblem([{ ...mapped, locale: '' }], match)).toMatch(/locale/);
    expect(mappingProblem([mapped], match)).toBeNull();
  });

  it('asks for an option for every code of a value map and a valid reference system', () => {
    const coded = {
      ...mapped,
      attribute_id: 'a4',
      locale: '*',
      value_map: { RD: '' }
    };
    expect(mappingProblem([coded], match)).toMatch(/value map of Name/);
    expect(mappingProblem([{ ...coded, value_map: { RD: 'red' } }], match)).toBeNull();
    expect(mappingProblem([{ ...mapped, reference_system: 'E R P' }], match)).toMatch(/system/);
  });
});

describe('saved sources', () => {
  const source = {
    match: { column: 'ERP', system: 'erp' },
    columns: [
      { column: 'Name', attribute_id: 'a1', locale: 'en', catalog: '*', channel: '*' },
      {
        column: 'Colour',
        attribute_id: 'a4',
        locale: '*',
        catalog: '*',
        channel: '*',
        value_map: { RD: 'red' }
      },
      { column: 'Gone', attribute_id: 'a2', locale: '*', catalog: '*', channel: '*' }
    ]
  };

  it('maps the columns of a file as the source does, and finds those it lacks', () => {
    const { drafts, match, missing } = draftsFromSource(['ERP', 'Name', 'Colour', 'Extra'], source);
    expect(match).toEqual(source.match);
    expect(drafts).toEqual([
      { column: 'ERP', attribute_id: null, locale: '*', catalog: '*', channel: '*' },
      { column: 'Name', attribute_id: 'a1', locale: 'en', catalog: '*', channel: '*' },
      {
        column: 'Colour',
        attribute_id: 'a4',
        locale: '*',
        catalog: '*',
        channel: '*',
        value_map: { RD: 'red' }
      },
      { column: 'Extra', attribute_id: null, locale: '*', catalog: '*', channel: '*' }
    ]);
    expect(missing).toEqual(['Gone']);
  });

  it('tells a changed mapping from the saved one', () => {
    const { drafts } = draftsFromSource(['ERP', 'Gone', 'Colour', 'Name'], source);
    expect(sameMapping(source, source.match, drafts)).toBe(true);
    expect(sameMapping(source, { column: 'ERP', system: 'plm' }, drafts)).toBe(false);
    const edited = drafts.map(draft =>
      draft.column === 'Colour' ? { ...draft, value_map: { RD: 'blue' } } : draft
    );
    expect(sameMapping(source, source.match, edited)).toBe(false);
    expect(toColumnMappings(edited)).toHaveLength(3);
  });

  it('names a new source', () => {
    expect(guessSourceCode(' Acme PLM ')).toBe('acme-plm');
    expect(sourceProblem({ name: '', code: 'erp' })).toMatch(/Name/);
    expect(sourceProblem({ name: 'ERP', code: 'E R P' })).toMatch(/code/);
    expect(sourceProblem({ name: 'ERP', code: 'erp' })).toBeNull();
  });
});

describe('value maps', () => {
  it('offers the options in use and the codes of a sample', () => {
    expect(optionsOf(colour).map(option => option.code)).toEqual(['red', 'blue']);
    expect(optionsOf(weight)).toEqual([]);
    expect(sampleCodes(['RD|BL', ' RD ', ''], true)).toEqual(['RD', 'BL']);
    expect(sampleCodes(['RD|BL'], false)).toEqual(['RD|BL']);
  });

  it('guesses options by code and label, keeping what is mapped', () => {
    expect(guessValueMap(['RED', 'Blue', 'XX'], optionsOf(colour), { XX: 'blue' })).toEqual({
      RED: 'red',
      Blue: 'blue',
      XX: 'blue'
    });
  });
});

describe('progress', () => {
  const run = {
    kind: 'import' as const,
    progress: { total: 4000, done: 1640, changed: 0, failed: 0, unchanged: 0, proposed: 0 }
  };

  it('describes how far a run has come', () => {
    expect(progressRatio(run.progress)).toBe(0.41);
    expect(progressRatio({ ...run.progress, total: null })).toBeNull();
    expect(progressRatio({ ...run.progress, total: 0, done: 0 })).toBe(1);
    expect(describeProgress(run)).toBe('1,640 / 4,000 rows');
    expect(
      describeProgress({
        kind: 'export',
        progress: { ...run.progress, total: null }
      })
    ).toBe('1,640 records');
    // The header is row 1
    expect(resumePoint(run)).toBe('row 1,642');
  });

  it('shows a running run asked to stop as stopping', () => {
    expect(statusLabel({ status: 'running', cancel_requested: true })).toBe('Stopping');
    expect(statusLabel({ status: 'succeeded', cancel_requested: false })).toBe('Completed');
  });
});

describe('link columns', () => {
  const match = { column: 'ERP', system: 'erp' };
  const link = (column: string, linked: NonNullable<ColumnDraft['link']>): ColumnDraft => ({
    column,
    attribute_id: null,
    locale: '*',
    catalog: '*',
    channel: '*',
    link: linked
  });

  it('maps them to the API and back', () => {
    const drafts = [
      link('Cats', { kind: 'category', tree_code: 'shop' }),
      link('Parent', { kind: 'parent', system: 'erp' })
    ];
    const columns = toColumnMappings(drafts);
    expect(columns).toEqual([
      { kind: 'category', column: 'Cats', tree_code: 'shop' },
      { kind: 'parent', column: 'Parent', system: 'erp' }
    ]);
    const source = { match, columns } as Parameters<typeof sameMapping>[0];
    expect(draftsFromSource(['ERP', 'Cats', 'Parent'], source).drafts.slice(1)).toMatchObject(
      drafts
    );
    expect(sameMapping(source, match, drafts)).toBe(true);
  });

  it('counts as a mapped column, and asks for what is missing', () => {
    expect(
      mappingProblem([link('Cats', { kind: 'category', tree_code: 'shop' })], match)
    ).toBeNull();
    expect(
      mappingProblem([link('Cats', { kind: 'category', tree_code: '' })], match)
    ).not.toBeNull();
    expect(
      mappingProblem(
        [
          link('R', {
            kind: 'relation',
            relation_type_code: 'kit',
            system: '',
            direction: 'outgoing'
          })
        ],
        match
      )
    ).not.toBeNull();
    expect(
      mappingProblem(
        [
          link('A', { kind: 'parent', system: 'erp' }),
          link('B', { kind: 'parent', system: 'erp' })
        ],
        match
      )
    ).not.toBeNull();
  });
});

describe('splitByPolicy', () => {
  const value = (column: string, attribute_id: string) => ({
    column,
    attribute_id,
    locale: '*',
    catalog: '*',
    channel: '*'
  });
  const columns = [
    value('Name', 'name'),
    value('Price', 'price'),
    { kind: 'category' as const, column: 'Category', tree_code: 'web' }
  ];
  const attributes = [
    { id: 'name', group_ids: ['general'] },
    { id: 'price', group_ids: ['pricing'] }
  ];

  it('proposes the values of covered groups and writes the rest', () => {
    expect(
      splitByPolicy(columns, attributes, { all: false, attributeGroups: ['pricing'] })
    ).toEqual({ written: ['Name', 'Category'], proposed: ['Price'], skipped: [] });
  });

  it('leaves out what is not a value for those who must propose everything', () => {
    expect(splitByPolicy(columns, attributes, { all: true, attributeGroups: [] })).toEqual({
      written: [],
      proposed: ['Name', 'Price'],
      skipped: ['Category']
    });
  });
});

describe('isXmlFile', () => {
  it('goes by the name or the type', () => {
    expect(isXmlFile({ name: 'Catalog.XML', type: '' })).toBe(true);
    expect(isXmlFile({ name: 'catalog', type: 'text/xml' })).toBe(true);
    expect(isXmlFile({ name: 'prices.csv', type: 'text/csv' })).toBe(false);
    expect(
      isXmlFile({
        name: 'prices.xlsx',
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      })
    ).toBe(false);
  });
});
