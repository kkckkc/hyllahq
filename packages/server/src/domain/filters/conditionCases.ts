import type { AttributeCondition } from '@hyllahq/api-types/recordFilter';

type Distribute<T> = T extends unknown
  ? Omit<T, 'field' | 'attribute_id' | 'locale' | 'channel'>
  : never;

/** A test of an attribute, whichever it is. */
export type CaseTest = Distribute<AttributeCondition>;

export type ConditionCase = {
  type: string;
  config?: Record<string, unknown>;
  /** What the record holds */
  value: unknown;
  holds: CaseTest[];
  fails: CaseTest[];
};

/** The records that references in the cases point at. */
export const REFERENCED = ['ref-a', 'ref-b'];

const options = { options: ['red', 'blue', 'green'].map(code => ({ code, label: code })) };
const anyOf = (...values: string[]): CaseTest => ({ op: 'any_of', values });
const noneOf = (...values: string[]): CaseTest => ({ op: 'none_of', values });
const equals = (value: unknown): CaseTest => ({ op: 'equals', value });
const notEquals = (value: unknown): CaseTest => ({ op: 'not_equals', value });
const range = (min?: string, max?: string): CaseTest => ({ op: 'range', min, max });
const contains = (text: string): CaseTest => ({ op: 'contains', text });
const notContains = (text: string): CaseTest => ({ op: 'not_contains', text });
const atLeast = (count: number): CaseTest => ({ op: 'at_least', count });
const atMost = (count: number): CaseTest => ({ op: 'at_most', count });
const isEmpty: CaseTest = { op: 'is_empty' };
const isNotEmpty: CaseTest = { op: 'is_not_empty' };

/** The positive test that holds exactly when a negative one does not. */
export const oppositeOf = (test: CaseTest): CaseTest => {
  switch (test.op) {
    case 'none_of':
      return anyOf(...test.values);
    case 'not_equals':
      return equals(test.value);
    case 'not_contains':
      return contains(test.text);
    case 'at_most':
      return atLeast(test.count + 1);
    case 'is_empty':
      return isNotEmpty;
    default:
      throw new Error(`${test.op} is not a negative test`);
  }
};

/** What each test says of a value, for every type; whatever judges conditions has to agree. */
export const conditionCases: ConditionCase[] = [
  {
    type: 'text',
    value: 'Oak',
    holds: [equals('Oak'), notEquals('oak'), notEquals('Oak chair'), isNotEmpty],
    fails: [notEquals('Oak'), equals('Oa'), isEmpty]
  },
  {
    type: 'text',
    value: '',
    holds: [isEmpty, notEquals('Oak'), notContains('Oak')],
    fails: [isNotEmpty, contains('Oak')]
  },
  {
    type: 'text',
    value: '80% Merino "extra fine" från ÅSA_MÖLLA',
    holds: [
      contains('merino'),
      contains('MERINO "EXTRA'),
      contains('80%'),
      contains('åsa_möl'),
      contains('80% Merino "extra fine" från ÅSA_MÖLLA'),
      notContains('cotton'),
      notContains('80_'),
      notContains('mer%no'),
      notContains('merino OR fine')
    ],
    fails: [notContains('Merino'), notContains('ÅSA'), contains('asa_'), contains('merino  ')]
  },
  {
    // Longer than what can be equalled in a search
    type: 'text',
    value: `${'long '.repeat(100)}TBD`,
    holds: [contains('tbd')],
    fails: [notContains('g TBD'), contains('TBD ')]
  },
  {
    type: 'rich_text',
    value: '<p class="lead">Oak</p>',
    holds: [isNotEmpty, contains('oak'), notContains('lead'), notContains('<p ')],
    fails: [isEmpty, notContains('Oak')]
  },
  {
    type: 'rich_text',
    value: '<p>Care: T<strong>B</strong>D &amp; more</p>',
    holds: [contains('tbd'), contains('TBD & more'), notContains('strong'), notContains('&amp;')],
    fails: [notContains('TBD')]
  },
  { type: 'rich_text', value: '<p></p>', holds: [isNotEmpty, notContains('Oak')], fails: [] },
  {
    type: 'number',
    config: { decimals: 1 },
    value: 4.5,
    holds: [equals(4.5), notEquals(4), range('4.5'), range('4', '5'), isNotEmpty],
    fails: [equals(45), notEquals(4.5), range('5'), range(undefined, '4'), isEmpty]
  },
  {
    type: 'number',
    config: { decimals: 0 },
    value: 0,
    holds: [equals(0), isNotEmpty, range('0', '0')],
    fails: [isEmpty, notEquals(0)]
  },
  {
    type: 'measurement',
    config: { family: 'weight', units: ['g', 'kg'], default_unit: 'kg' },
    value: { amount: 2, unit: 'kg' },
    holds: [
      equals({ amount: 2, unit: 'kg' }),
      equals({ amount: 2000, unit: 'g' }),
      notEquals({ amount: 2, unit: 'g' }),
      isNotEmpty
    ],
    fails: [equals({ amount: 2, unit: 'g' }), notEquals({ amount: 2000, unit: 'g' }), isEmpty]
  },
  {
    type: 'boolean',
    value: false,
    holds: [equals(false), notEquals(true), anyOf('false'), noneOf('true'), isNotEmpty],
    fails: [equals(true), notEquals(false), anyOf('true'), noneOf('false'), isEmpty]
  },
  {
    type: 'date',
    value: '2026-03-01',
    holds: [
      equals('2026-03-01'),
      notEquals('2026-03-02'),
      range('2026-01-01', '2026-03-01'),
      isNotEmpty
    ],
    fails: [equals('2026-03-02'), notEquals('2026-03-01'), range('2026-03-02'), isEmpty]
  },
  {
    type: 'select',
    config: options,
    value: 'red',
    holds: [anyOf('red', 'blue'), noneOf('blue'), equals('red'), notEquals('blue'), isNotEmpty],
    fails: [
      anyOf(),
      anyOf('blue'),
      noneOf('red', 'blue'),
      equals('blue'),
      notEquals('red'),
      isEmpty
    ]
  },
  {
    type: 'multi_select',
    config: options,
    value: ['red', 'blue'],
    holds: [
      anyOf('blue', 'green'),
      noneOf('green'),
      equals(['blue', 'red']),
      notEquals(['red']),
      notEquals(['red', 'blue', 'green']),
      atLeast(1),
      atLeast(2),
      atMost(2),
      atMost(3),
      isNotEmpty
    ],
    fails: [
      atLeast(3),
      atMost(1),
      atMost(0),
      anyOf('green'),
      noneOf('red'),
      equals(['red']),
      equals(['red', 'green']),
      equals(['red', 'blue', 'green']),
      notEquals(['blue', 'red']),
      isEmpty
    ]
  },
  {
    type: 'multi_select',
    config: options,
    value: [],
    holds: [isEmpty, noneOf('red'), notEquals(['red']), atMost(0), atMost(2)],
    fails: [isNotEmpty, atLeast(1), anyOf('red'), equals(['red'])]
  },
  {
    type: 'price',
    value: [{ amount: '19.90', currency: 'EUR' }],
    holds: [isNotEmpty],
    fails: [isEmpty]
  },
  { type: 'price', value: [], holds: [isEmpty], fails: [isNotEmpty] },
  {
    type: 'entity_reference',
    config: { multiple: true },
    value: ['ref-a'],
    holds: [anyOf('ref-a', 'ref-b'), noneOf('ref-b'), equals(['ref-a']), notEquals(['ref-b'])],
    fails: [anyOf('ref-b'), noneOf('ref-a'), equals(['ref-a', 'ref-b']), isEmpty]
  },
  {
    type: 'entity_reference',
    config: { multiple: true },
    value: ['ref-a', 'ref-b'],
    holds: [equals(['ref-b', 'ref-a']), notEquals(['ref-a']), anyOf('ref-b'), atLeast(2)],
    fails: [atMost(1), notEquals(['ref-b', 'ref-a']), equals(['ref-a'])]
  }
];
