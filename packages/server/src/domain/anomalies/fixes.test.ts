import type { AnomalyDetail, AnomalyKind } from '@hyllahq/api-types/anomaliesContract';
import { describe, expect, it } from 'vitest';
import { obviousFix } from './fixes';

const fix = (
  kind: AnomalyKind,
  type: string,
  value: unknown,
  detail: AnomalyDetail,
  { config = {}, currency = '' }: { config?: Record<string, unknown>; currency?: string } = {}
) =>
  obviousFix(
    {
      kind,
      currency,
      detail,
      observation: {
        entity_id: 'e',
        attribute_id: 'a',
        locale: '',
        catalog: '',
        channel: '',
        value
      }
    },
    { id: 'a', type, config }
  );

describe('obvious fixes', () => {
  it('changes a mistaken unit', () => {
    const detail = { expected: { amount: 0.5, unit: 'kg' }, unit_hint: { unit: 'g' } };
    expect(
      fix('outlier', 'measurement', { amount: 500, unit: 'kg' }, detail, {
        config: { family: 'weight' }
      })
    ).toEqual({ value: { amount: 500, unit: 'g' } });
  });

  it('offers no unit when more than one would do', () => {
    const detail = { expected: { amount: 200, unit: 'cm' }, unit_hint: { unit: 'm' } };
    expect(
      fix('outlier', 'measurement', { amount: 2, unit: 'cm' }, detail, {
        config: { family: 'length' }
      })
    ).toBeUndefined();
  });

  it('moves the decimal point, of the flagged price only', () => {
    expect(fix('outlier', 'number', 3, { expected: 0.3, unit_hint: { factor: 10 } })).toEqual({
      value: 0.3
    });
    const prices = [
      { amount: '10', currency: 'EUR' },
      { amount: '1999', currency: 'SEK' }
    ];
    expect(
      fix('outlier', 'price', prices, { unit_hint: { factor: 100 } }, { currency: 'SEK' })
    ).toEqual({
      value: [
        { amount: '10', currency: 'EUR' },
        { amount: '19.99', currency: 'SEK' }
      ]
    });
  });

  it('takes the usual spelling, and leaves what is not obvious', () => {
    expect(fix('spelling_variant', 'text', 'navy', { expected: 'Navy' })).toEqual({
      value: 'Navy'
    });
    expect(fix('outlier', 'number', 900, { expected: 1 })).toBeUndefined();
    expect(fix('sibling_mismatch', 'text', 'a', { expected: 'b' })).toBeUndefined();
  });
});
