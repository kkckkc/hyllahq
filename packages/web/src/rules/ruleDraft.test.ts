import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Rule } from '@hyllahq/api-types/rulesContract';
import { describe, expect, it } from 'vitest';
import type { ConditionRow } from '../criteria/conditionRows';
import {
  type ActionDraft,
  draftOf,
  emptyDraft,
  fitsCatalogs,
  newDraft,
  withStart,
  type RuleDraft,
  ruleOf,
  testsOf,
  unfinishedOf,
  withAttribute,
  withChangedAction,
  withEmptyAction,
  withMovedAction,
  withoutText,
  withValuesToPair
} from './ruleDraft';

const newRow: ConditionRow = { key: 0, field: null, asked: {} };

const attribute = (id: string, extra: Partial<Attribute> = {}) =>
  ({
    id,
    code: id,
    type: 'text',
    config: {},
    localizable: false,
    scopable: false,
    ...extra
  }) as Attribute;

const attributes = [
  attribute('name', { localizable: true }),
  attribute('season'),
  attribute('price', { type: 'price' })
];

/** What is sent back for a rule that was read. */
const inputOf = ({
  id,
  code,
  entity_type_id,
  problem,
  actions,
  status,
  enabled,
  updated_at,
  updated_by,
  draft,
  check,
  ...rest
}: Rule) => ({
  ...rest,
  ...(check && { check }),
  actions: actions.map(({ problem: _, ...action }) => action)
});

/** The draft with a change to its first action. */
const withAction = (draft: RuleDraft, next: Partial<ActionDraft>): RuleDraft => ({
  ...draft,
  actions: withChangedAction(draft.actions, 0, next)
});

const starting = { locales: ['en', 'sv'], channels: ['web'] };

describe('tables and defaults for each language', () => {
  const text = (value: string) => ({ kind: 'text' as const, text: value });
  const table = withAction(
    { ...newDraft(starting), name: 'A' },
    {
      kind: 'map',
      attributeId: 'season',
      fromAttributeId: 'brand',
      pairs: [
        { key: 0, from: text('Acme'), to: text('Summer') },
        { key: 1, from: null, to: text('') }
      ]
    }
  );
  const known = [...attributes, attribute('brand')];
  const pairsOf = (draft: RuleDraft) => ruleOf(draft, known)?.actions;
  const withPair = (from: string, to: string) =>
    withAction(table, {
      pairs: [...table.actions[0]!.pairs, { key: 2, from: text(from), to: text(to) }]
    });

  it('leaves out blank rows, and waits for those that are half filled in or repeated', () => {
    const action = {
      kind: 'map',
      attribute_id: 'season',
      from: { attribute_id: 'brand', locale: '*', channel: '*' },
      pairs: [{ from: 'Acme', to: 'Summer' }]
    };
    expect(pairsOf(table)).toEqual([action]);
    expect(pairsOf(withPair('Zed', ''))).toBeUndefined();
    expect(pairsOf(withPair(' ACME', 'Winter'))).toBeUndefined();
    expect(pairsOf(withAction(table, { otherwise: text('') }))).toBeUndefined();
    expect(pairsOf(withAction(table, { otherwise: text('x') }))).toEqual([
      { ...action, otherwise: 'x' }
    ]);
  });

  it('keeps half a pair in a draft', () => {
    const unfinished = unfinishedOf(withPair('Zed', ''), known);
    expect(unfinished?.actions[0]?.pairs).toEqual([
      { from: 'Acme', to: 'Summer' },
      { from: 'Zed' }
    ]);
  });

  it('adds the values without a pair first, once each', () => {
    const [action] = withValuesToPair(table.actions, 'season', ['Zed', 'acme'], known);
    expect(action!.pairs.map(({ from }) => from)).toEqual([text('Zed'), text('Acme'), null]);
  });

  it('sends the texts of the languages the rule is for', () => {
    const draft = withAction(
      { ...newDraft(starting), name: 'A' },
      {
        attributeId: 'name',
        byLanguage: true,
        texts: { en: text('New'), sv: text(''), de: text('Neu') }
      }
    );
    const [action] = draft.actions;
    expect(ruleOf(draft, attributes)?.actions).toEqual([
      { kind: 'default', attribute_id: 'name', values: { en: 'New' } }
    ]);
    expect(withoutText(attributes[0]!, action!, draft.locales)).toEqual(['sv']);
    expect(unfinishedOf(draft, attributes)?.actions[0]?.values).toEqual({ en: 'New', de: 'Neu' });
  });
});

describe('ruleOf', () => {
  it('limits the text of a template, unless the length is blank', () => {
    const draft = withAction(
      { ...newDraft(starting), name: 'A' },
      { kind: 'derive', attributeId: 'season', template: '{name}' }
    );
    const limited = (max: string) =>
      ruleOf(withAction(draft, { limit: { max, unit: 'bytes' } }), attributes);
    expect(limited('250')?.actions).toEqual([
      {
        kind: 'derive',
        attribute_id: 'season',
        template: '{name}',
        limit: { max: 250, unit: 'bytes' }
      }
    ]);
    expect(limited('')?.actions[0]).not.toHaveProperty('limit');
    expect(limited('0')).toBeNull();
  });

  it('starts a new rule with every language and channel, and writes those the target has', () => {
    const value = { kind: 'text', text: 'x' } as const;
    const draft = withAction({ ...newDraft(starting), name: 'A' }, { value });
    expect(ruleOf(withAction(draft, { attributeId: 'name' }), attributes)).toMatchObject({
      actions: [{ attribute_id: 'name' }],
      locales: ['en', 'sv'],
      channels: ['*']
    });
    const rule = ruleOf(withAction(draft, { attributeId: 'season' }), attributes);
    expect(rule).toMatchObject({ locales: ['*'], channels: ['*'] });
  });

  it('copies each language from itself unless one is chosen', () => {
    const all = [...attributes, attribute('summary', { localizable: true })];
    const rule: Rule = {
      id: '1',
      code: 'summary',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Summary',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: { match: 'all', conditions: [] },
      locales: ['en', 'sv'],
      channels: ['*'],
      catalogs: [],
      mode: 'fill_empty',
      actions: [
        {
          kind: 'copy',
          attribute_id: 'summary',
          from: { attribute_id: 'name', channel: '*' },
          problem: null
        }
      ],
      problem: null
    };
    const input = inputOf(rule);
    const draft = draftOf(rule, all, starting);
    expect(draft.actions[0]?.fromLocale).toBeNull();
    expect(ruleOf(draft, all)).toStrictEqual(input);
    expect(ruleOf(withAction(draft, { fromLocale: 'en' }), all)?.actions[0]).toMatchObject({
      from: { attribute_id: 'name', locale: 'en', channel: '*' }
    });
    // Without languages of its own, the target has none to copy from
    const single = withAction(draft, { attributeId: 'season' });
    expect(ruleOf(single, all)).toBeNull();
    expect(ruleOf(withAction(single, { fromLocale: 'en' }), all)).not.toBeNull();
  });

  it('gives a rule back as it was read', () => {
    const rule: Rule = {
      id: '1',
      code: 'swedish',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Swedish name',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: { match: 'all', conditions: [] },
      locales: ['sv'],
      channels: ['*'],
      catalogs: [],
      mode: 'fill_empty',
      actions: [
        {
          kind: 'copy',
          attribute_id: 'name',
          from: { attribute_id: 'name', locale: 'en', channel: '*' },
          problem: null
        }
      ],
      problem: null
    };
    const input = inputOf(rule);
    expect(ruleOf(draftOf(rule, attributes, starting), attributes)).toEqual(input);
    const proposing = draftOf({ ...rule, output: 'propose' }, attributes, starting);
    expect(ruleOf(proposing, attributes)?.output).toBe('propose');
  });

  it('needs a locale for a localized target and a value for a default', () => {
    const draft = withAction({ ...emptyDraft, name: 'A' }, { attributeId: 'name' });
    expect(ruleOf(draft, attributes)).toBeNull();
    const value = { kind: 'text', text: 'x' } as const;
    expect(ruleOf(withAction(draft, { value }), attributes)).toBeNull();
    expect(ruleOf({ ...withAction(draft, { value }), locales: ['en'] }, attributes)).toMatchObject({
      locales: ['en'],
      channels: ['*'],
      actions: [{ kind: 'default', value: 'x' }]
    });
  });

  it('gives a calculation back as it was read, and needs a formula', () => {
    const rule: Rule = {
      id: '1',
      code: 'sales_price',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Sales price',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: { match: 'all', conditions: [] },
      locales: ['*'],
      channels: ['*'],
      catalogs: [],
      mode: 'keep_in_sync',
      actions: [
        {
          kind: 'calculate',
          attribute_id: 'season',
          formula: 'round({cost:EUR} * 1.25, 2)',
          problem: null
        }
      ],
      problem: null
    };
    const input = inputOf(rule);
    const draft = draftOf(rule, attributes, starting);
    expect(ruleOf(draft, attributes)).toEqual(input);
    expect(ruleOf(withAction(draft, { formula: '  ' }), attributes)).toBeNull();
    // Only a price is written in a currency
    expect(ruleOf(withAction(draft, { currency: 'EUR' }), attributes)).toEqual(input);
  });

  it('gives a calculated price back as it was read, and needs a currency', () => {
    const rule: Rule = {
      id: '1',
      code: 'sales_price',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Sales price',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: { match: 'all', conditions: [] },
      locales: ['*'],
      channels: ['*'],
      catalogs: [],
      mode: 'keep_in_sync',
      actions: [
        {
          kind: 'calculate',
          attribute_id: 'price',
          formula: '{cost:EUR} * 1.25',
          currency: 'EUR',
          problem: null
        }
      ],
      problem: null
    };
    const input = inputOf(rule);
    const draft = draftOf(rule, attributes, starting);
    expect(ruleOf(draft, attributes)).toEqual(input);
    expect(ruleOf(withAction(draft, { currency: '' }), attributes)).toBeNull();
    expect(ruleOf(withAction(draft, { currency: 'EU' }), attributes)).toBeNull();
  });

  it('gives conditions back as they were read', () => {
    const rule: Rule = {
      id: '1',
      code: 'summer',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Summer',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: {
        match: 'any',
        conditions: [
          { field: 'family', op: 'none_of', values: ['shoes'] },
          { field: 'attribute', attribute_id: 'season', op: 'equals', value: 'summer' },
          { field: 'attribute', attribute_id: 'name', op: 'is_empty' },
          { field: 'attribute', attribute_id: 'cost', op: 'is_not_empty' },
          { field: 'attribute', attribute_id: 'weight', op: 'range', min: '2' },
          { field: 'attribute', attribute_id: 'colour', op: 'any_of', values: ['red'] },
          { field: 'attribute', attribute_id: 'image', op: 'not_equals', value: 'asset' }
        ]
      },
      locales: ['*'],
      channels: ['*'],
      catalogs: [],
      mode: 'fill_empty',
      actions: [{ kind: 'default', attribute_id: 'season', value: 'x', problem: null }],
      problem: null
    };
    const all = [
      ...attributes,
      ...Object.entries({
        cost: 'price',
        weight: 'number',
        colour: 'select',
        image: 'asset_reference'
      }).map(([id, type]) => attribute(id, { type } as Partial<Attribute>))
    ];
    expect(ruleOf(draftOf(rule, all, starting), all)?.record_filter).toEqual(rule.record_filter);
  });

  it('needs an attribute and a value for each condition', () => {
    const season = attributes[1]!;
    const draft = withAction(
      { ...emptyDraft, name: 'A' },
      { attributeId: 'season', value: { kind: 'text', text: 'x' } }
    );
    const empty = newRow;
    expect(ruleOf({ ...draft, conditions: [empty] }, attributes)).toBeNull();
    const chosen = withAttribute(empty, season);
    expect(ruleOf({ ...draft, conditions: [chosen] }, attributes)).toBeNull();
    expect(
      ruleOf({ ...draft, conditions: [{ ...chosen, test: 'is_empty' }] }, attributes)
    ).toMatchObject({
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: 'season', op: 'is_empty' }]
      }
    });
  });

  it('only offers tests of being empty for a price', () => {
    const price = attribute('cost', { type: 'price' } as Partial<Attribute>);
    expect(testsOf(price)).toEqual(['is_empty', 'is_not_empty']);
    expect(withAttribute(newRow, price).test).toBe('is_empty');
    // A search cannot look an asset up, but a rule can compare it
    const image = attribute('image', { type: 'asset_reference' } as Partial<Attribute>);
    expect(testsOf(image)).toEqual(['equals', 'not_equals', 'is_empty', 'is_not_empty']);
  });

  it('keeps the test for another attribute that has it, but not the value', () => {
    const season = withAttribute(newRow, attributes[1]!);
    const typed = { ...season, value: { kind: 'text', text: 'summer' } as const };
    const name = withAttribute({ ...typed, test: 'is_not_empty' }, attributes[0]!);
    expect(name).toMatchObject({ attributeId: 'name', test: 'is_not_empty' });
    expect(withAttribute(typed, attributes[0]!).value).toBeUndefined();
    expect(withAttribute(typed, attributes[2]!).test).toBe('is_empty');
  });

  it('is no rule while a condition is on an attribute that is gone', () => {
    const rule: Rule = {
      id: '1',
      code: 'gone',
      entity_type_id: 'product',
      check: null,
      output: 'write',
      runs: 'on_change',
      name: 'Gone',
      enabled: true,
      status: 'active',
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: 'deleted', op: 'equals', value: 'x' }]
      },
      locales: ['*'],
      channels: ['*'],
      catalogs: [],
      mode: 'fill_empty',
      actions: [{ kind: 'default', attribute_id: 'season', value: 'x', problem: null }],
      problem: null
    };
    const draft = draftOf(rule, attributes, starting);
    expect(draft.conditions).toMatchObject([{ attributeId: 'deleted', kept: 'x' }]);
    expect(ruleOf(draft, attributes)).toBeNull();
    expect(ruleOf({ ...draft, conditions: [] }, attributes)).not.toBeNull();
  });
});

describe('the actions of a draft', () => {
  const value = { kind: 'text', text: 'x' } as const;
  const text = (attributeId: string) => ({ attributeId, value });

  it('are a rule only when all are filled in, for the languages any of them has', () => {
    const first = withAction({ ...newDraft(starting), name: 'A' }, text('season'));
    const added = { ...first, actions: withEmptyAction(first.actions) };
    expect(added.actions.map(({ key }) => key)).toEqual([0, 1]);
    expect(ruleOf(added, attributes)).toBeNull();
    const both = { ...added, actions: withChangedAction(added.actions, 1, text('name')) };
    expect(ruleOf(both, attributes)).toMatchObject({
      locales: ['en', 'sv'],
      channels: ['*'],
      actions: [{ attribute_id: 'season' }, { attribute_id: 'name' }]
    });
  });

  it('move one place, and not past either end', () => {
    const actions = withEmptyAction(withEmptyAction(emptyDraft.actions));
    const keys = (moved: ActionDraft[]) => moved.map(({ key }) => key);
    expect(keys(withMovedAction(actions, 2, 'up'))).toEqual([0, 2, 1]);
    expect(keys(withMovedAction(actions, 0, 'down'))).toEqual([1, 0, 2]);
    expect(keys(withMovedAction(actions, 0, 'up'))).toEqual([0, 1, 2]);
    expect(keys(withMovedAction(actions, 2, 'down'))).toEqual([0, 1, 2]);
  });

  it('drop what was wrong with one when it is changed', () => {
    const actions = emptyDraft.actions.map(action => ({ ...action, problem: 'Gone' }));
    expect(withChangedAction(actions, 0, { template: 'x' })[0]?.problem).toBeNull();
  });
});

describe('a check', () => {
  const resistance = attribute('resistance', { type: 'number' });
  const all = [...attributes, resistance];
  const enough = { ...withAttribute(newRow, resistance), asked: { min: '10000' } };
  const draft: RuleDraft = {
    ...newDraft(starting),
    name: 'Water resistance',
    entityTypeId: 'product',
    checks: true,
    requirement: { match: 'any', conditions: [{ ...enough, test: 'range' }] },
    severity: 'blocking',
    message: ' Too little '
  };

  it('writes nothing, and is judged once unless something it reads has languages', () => {
    expect(ruleOf(draft, all)).toEqual({
      name: 'Water resistance',
      record_filter: { match: 'all', conditions: [] },
      locales: ['*'],
      channels: ['web'],
      mode: 'fill_empty',
      output: 'write',
      runs: 'on_change',
      actions: [],
      check: {
        requirement: {
          match: 'any',
          conditions: [
            { field: 'attribute', attribute_id: 'resistance', op: 'range', min: '10000' }
          ]
        },
        severity: 'blocking',
        message: 'Too little'
      }
    });
    const named = { ...withAttribute(newRow, attributes[0]!), test: 'is_not_empty' as const };
    const localized = { ...draft, conditions: [named] };
    expect(ruleOf(localized, all)?.locales).toEqual(['en', 'sv']);
    expect(ruleOf({ ...localized, locales: [] }, all)).toBeNull();
  });

  it('needs a channel, a condition and a message', () => {
    expect(ruleOf({ ...draft, channels: [] }, all)).toBeNull();
    expect(ruleOf({ ...draft, message: ' ' }, all)).toBeNull();
    const nothing = { match: 'all' as const, conditions: [] };
    expect(ruleOf({ ...draft, requirement: nothing }, all)).toBeNull();
    const open = { match: 'all' as const, conditions: [newRow] };
    expect(ruleOf({ ...draft, requirement: open }, all)).toBeNull();
  });

  it('is the same after it is opened again, finished or not', () => {
    const { name, record_filter, ...input } = ruleOf(draft, all)!;
    const saved: Rule = {
      id: '1',
      code: 'water',
      entity_type_id: 'product',
      name,
      record_filter,
      ...input,
      actions: [],
      catalogs: [],
      check: input.check!,
      status: 'active',
      enabled: true,
      updated_at: '2026-01-01T12:00:00.000Z',
      updated_by: null,
      draft: null,
      problem: null
    };
    expect(ruleOf(draftOf(saved, all, starting), all)).toEqual(ruleOf(draft, all));

    const unfinished = unfinishedOf({ ...draft, message: '' }, all)!;
    expect(unfinished).toMatchObject({ actions: [], check: { message: '' } });
    const again = draftOf(
      { ...saved, check: null, status: 'draft', draft: JSON.parse(JSON.stringify(unfinished)) },
      all,
      starting
    );
    expect(again).toMatchObject({ checks: true, severity: 'blocking', message: '' });
    expect(ruleOf({ ...again, message: 'Too little' }, all)).toEqual(ruleOf(draft, all));
  });

  it('is saved as one that writes when that is chosen instead', () => {
    expect(unfinishedOf({ ...draft, checks: false }, all)).not.toHaveProperty('check');
  });
});

describe('unfinishedOf', () => {
  const attributes = [attribute('brand'), attribute('name', { localizable: true })];
  /** The form after the draft was saved and opened again */
  const reopened = (draft: RuleDraft) =>
    draftOf(
      {
        id: '1',
        code: 'later',
        entity_type_id: draft.entityTypeId,
        check: null,
        name: draft.name,
        status: 'draft',
        enabled: false,
        updated_at: '2026-01-01T12:00:00.000Z',
        updated_by: null,
        draft: JSON.parse(JSON.stringify(unfinishedOf(draft, attributes))),
        record_filter: { match: 'all', conditions: [] },
        locales: [],
        channels: [],
        catalogs: [],
        mode: draft.mode,
        output: draft.output,
        runs: draft.runs,
        actions: [],
        problem: null
      },
      attributes,
      starting
    );

  it('keeps what is filled in, and what is still to be chosen', () => {
    const draft: RuleDraft = {
      ...emptyDraft,
      name: 'Later',
      entityTypeId: 'product',
      match: 'any',
      locales: ['sv'],
      mode: 'fill_once',
      output: 'propose',
      runs: 'nightly',
      conditions: [
        newRow,
        { ...withAttribute(newRow, attributes[0]!), key: 1, test: 'is_empty' },
        { key: 2, field: 'family', test: 'none_of', asked: { values: ['shoes'] } },
        // Still too short to look for
        {
          ...withAttribute(newRow, attributes[0]!),
          key: 3,
          test: 'contains',
          asked: { text: 'TB' }
        },
        { ...withAttribute(newRow, attributes[0]!), key: 4, test: 'at_most', asked: { count: 2 } }
      ],
      actions: [
        { ...emptyDraft.actions[0]!, attributeId: 'brand', value: { kind: 'text', text: 'Acme' } },
        { ...emptyDraft.actions[0]!, key: 1, kind: 'copy', attributeId: 'brand', fromLocale: '' },
        {
          ...emptyDraft.actions[0]!,
          key: 2,
          kind: 'derive',
          template: '{brand',
          limit: { max: '20', unit: 'bytes' }
        },
        { ...emptyDraft.actions[0]!, key: 3, kind: 'calculate', formula: '1 +', currency: 'E' }
      ]
    };
    expect(ruleOf(draft, attributes)).toBeNull();
    const again = reopened(draft);
    expect(again).toMatchObject({
      name: 'Later',
      entityTypeId: 'product',
      match: 'any',
      locales: ['sv'],
      channels: [],
      catalogs: [],
      mode: 'fill_once',
      output: 'propose',
      runs: 'nightly',
      conditions: [
        { field: null },
        { field: 'attribute', attributeId: 'brand', test: 'is_empty' },
        { field: 'family', test: 'none_of', asked: { values: ['shoes'] } },
        { field: 'attribute', test: 'contains', asked: { text: 'TB' } },
        { field: 'attribute', test: 'at_most', asked: { count: 2 } }
      ]
    });
    expect(again.actions).toEqual(draft.actions);
  });

  it('keeps the value of a condition, and starts with an action to fill in', () => {
    const typed = { ...withAttribute(newRow, attributes[0]!), test: 'equals' as const };
    const draft: RuleDraft = {
      ...emptyDraft,
      name: 'Later',
      conditions: [{ ...typed, value: { kind: 'text', text: 'Acme' } }],
      actions: []
    };
    const again = reopened(draft);
    expect(again.conditions).toMatchObject([{ kept: 'Acme' }]);
    expect(again.actions).toHaveLength(1);
  });

  it('is nothing without a name, or with a length that cannot be read', () => {
    expect(unfinishedOf(emptyDraft, attributes)).toBeNull();
    const named = { ...emptyDraft, name: 'Later' };
    expect(unfinishedOf(named, attributes)).not.toBeNull();
    const limited = withAction(named, { kind: 'derive', limit: { max: 'x', unit: 'bytes' } });
    expect(unfinishedOf(limited, attributes)).toBeNull();
  });
});

describe('a default for catalogs', () => {
  const attributes = [attribute('terms', { scopable: true }), attribute('brand')];
  const start = { catalog: 'germany', attribute: 'terms', type: 'product' };
  const asked = withStart({ ...newDraft(starting), name: 'Returns' }, start);
  const value = { kind: 'text', text: '30 days' } as const;

  it('starts with what was asked for', () => {
    expect(asked).toMatchObject({
      entityTypeId: 'product',
      forCatalogs: true,
      catalogs: ['germany'],
      actions: [{ kind: 'default', attributeId: 'terms' }]
    });
    expect(withStart(emptyDraft, {})).toBe(emptyDraft);
  });

  it('is for no channel, and for channels again when that is chosen', () => {
    const draft = withAction(asked, { value });
    expect(ruleOf(draft, attributes)).toMatchObject({ channels: ['*'], catalogs: ['germany'] });
    expect(ruleOf({ ...draft, forCatalogs: false }, attributes)).toMatchObject({
      channels: ['web'],
      catalogs: []
    });
  });

  it('needs a catalog, and only defaults that vary by it', () => {
    const draft = withAction(asked, { value });
    expect(ruleOf({ ...draft, catalogs: [] }, attributes)).toBeNull();
    expect(ruleOf(withAction(draft, { attributeId: 'brand' }), attributes)).toBeNull();
    expect(fitsCatalogs([{ kind: 'derive', attributeId: 'terms' }], attributes)).toBe(false);
    expect(fitsCatalogs([{ kind: 'default', attributeId: '' }], attributes)).toBe(true);
  });

  it('is kept while unfinished', () => {
    expect(unfinishedOf(asked, attributes)).toMatchObject({
      channels: ['*'],
      catalogs: ['germany']
    });
    expect(unfinishedOf({ ...asked, forCatalogs: false }, attributes)).not.toHaveProperty(
      'catalogs'
    );
  });
});
