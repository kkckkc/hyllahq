import { describe, expect, it } from 'vitest';
import { ownValues } from './ownValues';

const candidate = (
  overrides: Partial<{
    entity_id: string;
    attribute_id: string;
    locale: string;
    channel: string;
    source: string;
    state: 'active' | 'proposed' | 'rejected';
    value: unknown;
  }>
) => ({
  entity_id: 'e1',
  attribute_id: 'name',
  locale: '',
  catalog: '',
  channel: '',
  source: 'ui',
  state: 'active' as const,
  value: 'Chair',
  ...overrides
});

const defaults = () => ['ui', 'import:*', '*'];

describe('ownValues', () => {
  it('keeps the value of the highest ranked source at each address', () => {
    const values = ownValues(
      [
        candidate({ source: 'import:erp', value: 'From ERP' }),
        candidate({ source: 'ui', value: 'By hand' }),
        candidate({ locale: 'sv-SE', source: 'import:erp', value: 'Stol' })
      ],
      defaults
    );

    expect(values.map(value => [value.locale, value.value])).toEqual([
      ['', 'By hand'],
      ['sv-SE', 'Stol']
    ]);
  });

  it('follows the policy of each attribute and leaves out sources it does not list', () => {
    const values = ownValues(
      [
        candidate({ attribute_id: 'price', source: 'ui', value: 10 }),
        candidate({ attribute_id: 'price', source: 'import:erp', value: 12 }),
        candidate({ attribute_id: 'ean', source: 'ui', value: '1' })
      ],
      attribute => (attribute === 'price' ? ['import:erp', 'ui'] : ['import:pim'])
    );

    expect(values.map(value => [value.attribute_id, value.value])).toEqual([['price', 12]]);
  });

  it('breaks a tie on rank by source name and skips values that are not active', () => {
    const values = ownValues(
      [
        candidate({ source: 'import:b', value: 'B' }),
        candidate({ source: 'import:a', value: 'A' }),
        candidate({ source: 'ui', state: 'rejected', value: 'Rejected' })
      ],
      defaults
    );

    expect(values.map(value => value.value)).toEqual(['A']);
  });

  it('keeps entities apart and sorts by entity, attribute, locale and channel', () => {
    const values = ownValues(
      [
        candidate({ entity_id: 'e2', value: 'Second' }),
        candidate({ entity_id: 'e1', channel: 'web', value: 'Web' }),
        candidate({ entity_id: 'e1', value: 'First' })
      ],
      defaults
    );

    expect(values.map(value => value.value)).toEqual(['First', 'Web', 'Second']);
  });
});
