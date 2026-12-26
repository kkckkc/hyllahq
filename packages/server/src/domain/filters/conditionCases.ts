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
const isEmpty: CaseTest = { op: 'is_empty' };
const isNotEmpty: CaseTest = { op: 'is_not_empty' };

/** What each test says of a value, for every type; whatever judges conditions has to agree. */
export const conditionCases: ConditionCase[] = [
  {
    type: 'text',
    value: 'Oak',
    holds: [equals('Oak'), notEquals('oak'), notEquals('Oak chair'), isNotEmpty],
    fails: [notEquals('Oak'), equals('Oa'), isEmpty]
  },
  { type: 'text', value: '', holds: [isEmpty, notEquals('Oak')], fails: [isNotEmpty] },
  { type: 'rich_text', value: '<p>Oak</p>', holds: [isNotEmpty], fails: [isEmpty] },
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
      isNotEmpty
    ],
    fails: [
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
    holds: [isEmpty, noneOf('red'), notEquals(['red'])],
    fails: [isNotEmpty, anyOf('red'), equals(['red'])]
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
    holds: [equals(['ref-b', 'ref-a']), notEquals(['ref-a']), anyOf('ref-b')],
    fails: [notEquals(['ref-b', 'ref-a']), equals(['ref-a'])]
  }
];
