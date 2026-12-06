import { describe, expect, it } from 'vitest';
import {
  type AttributeDefinition,
  AttributeValueError,
  parseAttributeValue
} from './attributeValues';

const parse = (attribute: AttributeDefinition, raw: unknown, previous?: unknown) =>
  parseAttributeValue(attribute, raw, { previous });

const invalid = (attribute: AttributeDefinition, raw: unknown, previous?: unknown) =>
  expect(() => parse(attribute, raw, previous)).toThrow(AttributeValueError);

const options = [
  { code: 'red', label: 'Red', retired: false },
  { code: 'blue', label: 'Blue', retired: false },
  { code: 'green', label: 'Green', retired: true }
];

describe('parseAttributeValue', () => {
  it('checks text length', () => {
    const attribute: AttributeDefinition = { type: 'text', config: { max_length: 3 } };
    expect(parse(attribute, 'abc').value).toBe('abc');
    invalid(attribute, 'abcd');
    invalid(attribute, 5);
    expect(parse({ type: 'rich_text', config: {} }, '**bold**').value).toBe('**bold**');
  });

  it('checks number precision and range', () => {
    const attribute: AttributeDefinition = {
      type: 'number',
      config: { decimals: 2, min: 0, max: 10 }
    };
    expect(parse(attribute, 1.25)).toEqual({ value: 1.25, number: 1.25 });
    invalid(attribute, 1.255);
    invalid(attribute, -1);
    invalid(attribute, 11);
    invalid(attribute, '1');
    invalid(attribute, Number.NaN);
    invalid({ type: 'number', config: { decimals: 0 } }, 1.5);
  });

  it('normalises measurements', () => {
    const attribute: AttributeDefinition = {
      type: 'measurement',
      config: { family: 'length', default_unit: 'cm' }
    };
    expect(parse(attribute, { amount: 250, unit: 'cm' })).toEqual({
      value: { amount: 250, unit: 'cm' },
      number: 2.5
    });
    expect(parse(attribute, { amount: 1, unit: 'm' }).number).toBe(1);
    invalid(attribute, { amount: 1, unit: 'kg' });
    invalid(attribute, { amount: '1', unit: 'm' });
    invalid(attribute, 5);
  });

  it('accepts only active options, unless already set', () => {
    const select: AttributeDefinition = { type: 'select', config: { options } };
    expect(parse(select, 'red').value).toBe('red');
    invalid(select, 'purple');
    invalid(select, 'green');
    expect(parse(select, 'green', 'green').value).toBe('green');
    invalid(select, ['red']);

    const multi: AttributeDefinition = { type: 'multi_select', config: { options } };
    expect(parse(multi, ['red', 'blue']).value).toEqual(['red', 'blue']);
    expect(parse(multi, ['red', 'green'], ['green']).value).toEqual(['red', 'green']);
    invalid(multi, ['red', 'green']);
    invalid(multi, ['red', 'red']);
    invalid(multi, 'red');
  });

  it('checks booleans and dates', () => {
    expect(parse({ type: 'boolean', config: {} }, false).value).toBe(false);
    invalid({ type: 'boolean', config: {} }, 'true');

    const date: AttributeDefinition = { type: 'date', config: {} };
    expect(parse(date, '2024-02-29').value).toBe('2024-02-29');
    invalid(date, '2023-02-29');
    invalid(date, '2024-2-9');
    invalid(date, 20240229);
  });

  it('checks prices per currency', () => {
    const attribute: AttributeDefinition = {
      type: 'price',
      config: { currencies: ['EUR', 'JPY'] }
    };
    expect(
      parse(attribute, [
        { amount: '19.90', currency: 'EUR' },
        { amount: '2000', currency: 'JPY' }
      ]).value
    ).toHaveLength(2);
    invalid(attribute, [{ amount: '19.90', currency: 'USD' }]);
    invalid(attribute, [{ amount: '19.999', currency: 'EUR' }]);
    invalid(attribute, [{ amount: '20.5', currency: 'JPY' }]);
    invalid(attribute, [{ amount: 19.9, currency: 'EUR' }]);
    invalid(attribute, [
      { amount: '1', currency: 'EUR' },
      { amount: '2', currency: 'EUR' }
    ]);
    invalid({ type: 'price', config: {} }, [{ amount: '1', currency: 'ZZZ1' }]);
  });

  it('requires an asset id', () => {
    const attribute: AttributeDefinition = { type: 'asset_reference', config: {} };
    expect(parse(attribute, 'asset-1').value).toBe('asset-1');
    invalid(attribute, '');
    invalid(attribute, 1);
  });

  describe('table', () => {
    const attribute: AttributeDefinition = {
      type: 'table',
      config: {
        columns: [
          { code: 'nutrient', label: 'Nutrient', kind: 'text', required: true },
          { code: 'amount', label: 'Amount', kind: 'decimal', required: false },
          { code: 'servings', label: 'Servings', kind: 'integer', required: false },
          { code: 'size', label: 'Size', kind: 'select', required: false, options }
        ]
      }
    };

    it('accepts rows of typed cells', () => {
      const rows = [
        { nutrient: 'Fat', amount: '3.5', servings: 2, size: 'red' },
        { nutrient: 'Salt' }
      ];
      expect(parse(attribute, rows)).toEqual({ value: rows, number: null });
      expect(parse(attribute, []).value).toEqual([]);
    });

    it('drops empty cells', () => {
      expect(parse(attribute, [{ nutrient: 'Fat', amount: null }]).value).toEqual([
        { nutrient: 'Fat' }
      ]);
    });

    it('refuses what does not fit the columns', () => {
      invalid(attribute, { nutrient: 'Fat' });
      invalid(attribute, ['Fat']);
      invalid(attribute, [{ nutrient: 'Fat', unknown: 1 }]);
      invalid(attribute, [{ amount: '1.0' }]);
      invalid(attribute, [{ nutrient: 'Fat', amount: 1.5 }]);
      invalid(attribute, [{ nutrient: 'Fat', servings: 1.5 }]);
      invalid(attribute, [{ nutrient: 'Fat', size: 'purple' }]);
      invalid(attribute, [{ nutrient: 'Fat', size: 'green' }]);
    });

    it('keeps a retired option that is already set', () => {
      const rows = [{ nutrient: 'Fat', size: 'green' }];
      expect(parse(attribute, rows, rows).value).toEqual(rows);
    });
  });

  describe('entity_reference', () => {
    const single: AttributeDefinition = {
      type: 'entity_reference',
      config: { entity_types: ['brand'], multiple: false }
    };
    const several: AttributeDefinition = {
      type: 'entity_reference',
      config: { entity_types: ['material'], multiple: true }
    };

    it('takes one id, or a list when several are allowed', () => {
      expect(parse(single, 'e1').value).toBe('e1');
      expect(parse(several, ['e1', 'e2']).value).toEqual(['e1', 'e2']);
    });

    it('refuses the wrong shape and repeats', () => {
      invalid(single, ['e1']);
      invalid(single, '');
      invalid(several, 'e1');
      invalid(several, ['e1', 'e1']);
      invalid(several, [1]);
    });
  });
});
