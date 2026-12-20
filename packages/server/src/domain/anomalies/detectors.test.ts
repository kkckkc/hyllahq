import { describe, expect, it } from 'vitest';
import {
  type DetectorAttribute,
  type DetectorRecord,
  findAnomalies,
  type Observation
} from './detectors';

const attribute = (
  id: string,
  type: string,
  config: Record<string, unknown> = {}
): DetectorAttribute => ({ id, type, config });

/** One record per value, all of the same kind unless told otherwise. */
const find = (
  type: DetectorAttribute,
  values: unknown[],
  {
    record = () => ({}),
    axes = new Map<string, Set<string>>()
  }: {
    record?: (index: number) => Partial<DetectorRecord>;
    axes?: Map<string, Set<string>>;
  } = {}
) => {
  const records = values.map(
    (_, index): DetectorRecord => ({
      id: `r${index}`,
      entity_type_id: 'product',
      family_id: 'shirts',
      parent_id: null,
      ...record(index)
    })
  );
  const observations = values.map(
    (value, index): Observation => ({
      entity_id: `r${index}`,
      attribute_id: type.id,
      locale: '',
      catalog: '',
      channel: '',
      value
    })
  );
  return findAnomalies({
    records: new Map(records.map(r => [r.id, r])),
    attributes: new Map([[type.id, type]]),
    axes,
    observations
  }).map(finding => ({
    entity: finding.observation.entity_id,
    kind: finding.kind,
    currency: finding.currency,
    detail: finding.detail
  }));
};

const weight = attribute('weight', 'measurement', { family: 'weight' });
const number = attribute('count', 'number');
const colour = attribute('colour', 'text');

describe('outliers', () => {
  it('leaves a skewed but ordinary spread alone', () => {
    expect(find(number, [10, 12, 15, 18, 22, 27, 33, 41, 50, 62])).toEqual([]);
  });

  it('leaves a second level and the end of an even spread alone', () => {
    const cheap = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27];
    expect(find(number, [...cheap, 98, 99, 100, 101, 102])).toEqual([]);
    const even = [80, 120, 160, 200, 240, 280, 320, 360, 400, 440, 480, 520, 560, 600, 640];
    expect(find(number, [...even, 480, 520, 560, 600, 640])).toEqual([]);
  });

  it('flags a value far from the others', () => {
    const found = find(number, [10, 11, 12, 10, 11, 12, 10, 11, 57]);
    expect(found).toMatchObject([{ entity: 'r8', kind: 'outlier', detail: { peers: 8 } }]);
    expect(found[0]?.detail.unit_hint).toBeUndefined();
  });

  it('needs enough values to say what is usual', () => {
    expect(find(number, [10, 10, 10, 10, 10, 10, 5000])).toEqual([]);
  });

  it('copes with most values being the same', () => {
    expect(find(number, [...Array(9).fill(10), 100])).toMatchObject([
      { entity: 'r9', detail: { expected: 10, unit_hint: { factor: 10 } } }
    ]);
    expect(find(number, Array(10).fill(10))).toEqual([]);
  });

  it('compares measurements across units and suggests the one that was meant', () => {
    const grams = (amount: number) => ({ amount, unit: 'g' });
    const values = [200, 210, 190, 205, 195, 215, 198, 202].map(grams);
    expect(find(weight, [...values, { amount: 0.2, unit: 'kg' }])).toEqual([]);
    expect(find(weight, [...values, { amount: 200, unit: 'kg' }])).toMatchObject([
      {
        entity: 'r8',
        detail: { expected: { amount: 0.202, unit: 'kg' }, unit_hint: { unit: 'g' } }
      }
    ]);
  });

  it('compares temperatures in degrees', () => {
    const temperature = attribute('wash', 'measurement', { family: 'temperature' });
    const celsius = (amount: number) => ({ amount, unit: 'C' });
    const values = [30, 40, 30, 40, 30, 40, 30, 40].map(celsius);
    expect(find(temperature, [...values, celsius(400)])).toMatchObject([
      { entity: 'r8', detail: { expected: { amount: 40, unit: 'C' } } }
    ]);
  });

  it('compares prices per currency', () => {
    const price = attribute('price', 'price');
    const values = Array.from({ length: 8 }, (_, index) => [
      { amount: `${100 + index}`, currency: 'SEK' },
      { amount: `${10 + index / 10}`, currency: 'EUR' }
    ]);
    const found = find(price, [...values, [{ amount: '1050', currency: 'SEK' }]]);
    expect(found).toMatchObject([
      { entity: 'r8', currency: 'SEK', detail: { unit_hint: { factor: 10 } } }
    ]);
  });

  it('compares only records of the same family', () => {
    expect(
      find(number, [10, 10, 10, 10, 10, 10, 10, 10, 900], {
        record: index => (index === 8 ? { family_id: 'pallets' } : {})
      })
    ).toEqual([]);
  });
});

describe('spelling variants', () => {
  it('flags the less used ways of writing the same text', () => {
    expect(find(colour, ['Navy Blue', 'Navy Blue', 'navy-blue', 'NavyBlue ', 'Red'])).toMatchObject(
      [
        { entity: 'r3', kind: 'spelling_variant', detail: { expected: 'Navy Blue', peers: 2 } },
        { entity: 'r2', kind: 'spelling_variant' }
      ]
    );
  });

  it('keeps letters with and without accents apart', () => {
    expect(find(colour, ['Bla', 'Blå'])).toEqual([]);
  });
});

describe('sibling mismatches', () => {
  const material = attribute('material', 'select');
  const variants = { record: () => ({ parent_id: 'shirt' }) };

  it('flags the one variant that differs', () => {
    expect(find(material, ['cotton', 'cotton', 'wool', 'cotton'], variants)).toMatchObject([
      { entity: 'r2', kind: 'sibling_mismatch', detail: { expected: 'cotton', peers: 3 } }
    ]);
  });

  it('says nothing when the siblings do not agree, or are few', () => {
    expect(find(material, ['cotton', 'wool', 'wool', 'cotton'], variants)).toEqual([]);
    expect(find(material, ['cotton', 'wool'], variants)).toEqual([]);
    expect(find(material, ['cotton', 'cotton', 'wool'])).toEqual([]);
  });

  it('leaves out what tells variants apart', () => {
    const axes = new Map([['shirts', new Set(['material'])]]);
    expect(find(material, ['cotton', 'cotton', 'wool'], { ...variants, axes })).toEqual([]);
  });

  it('counts the same length in different units as agreement', () => {
    const length = attribute('length', 'measurement', { family: 'length' });
    const metre = { amount: 1, unit: 'm' };
    expect(find(length, [metre, metre, { amount: 100, unit: 'cm' }], variants)).toEqual([]);
  });

  it('gives way to a finding that says why', () => {
    expect(find(colour, ['Red', 'Red', 'red'], variants)).toMatchObject([
      { entity: 'r2', kind: 'spelling_variant' }
    ]);
  });
});
