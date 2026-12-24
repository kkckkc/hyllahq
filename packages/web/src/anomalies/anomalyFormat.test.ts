import type { Anomaly } from '@hyllahq/api-types/anomaliesContract';
import { describe, expect, it } from 'vitest';
import { anomalyReason, flaggedValue, proposedValue } from './anomalyFormat';

const anomaly = (extra: Partial<Anomaly>): Anomaly => ({
  id: 'a',
  kind: 'outlier',
  entity_id: 'e',
  entity_type_id: 't',
  title: null,
  attribute_id: 'b',
  locale: '',
  catalog: '',
  channel: '',
  currency: '',
  value: 1000,
  related_attribute_id: null,
  detail: {},
  detected_at: '2026-01-01T00:00:00.000Z',
  ...extra
});

describe('anomaly texts', () => {
  it('shows the flagged price only', () => {
    const value = [
      { amount: '10', currency: 'EUR' },
      { amount: '900', currency: 'SEK' }
    ];
    expect(flaggedValue(anomaly({ value, currency: 'SEK' }), undefined)).toBe('900 SEK');
  });

  it('words what the value was compared with and the likely mistake', () => {
    expect(
      anomalyReason(
        anomaly({ detail: { expected: 100, peers: 8, unit_hint: { factor: 0.1 } } }),
        undefined
      )
    ).toBe('Similar records are usually around 100 (8 compared). About 10 times too small?');
  });

  it('shows what a fix changes, and the words of the model', () => {
    const prices = (amount: string) => [
      { amount: '10', currency: 'EUR' },
      { amount, currency: 'SEK' }
    ];
    const outlier = anomaly({
      value: prices('900'),
      currency: 'SEK',
      detail: { fix: { value: prices('90') } }
    });
    expect(proposedValue(outlier, undefined)).toBe('90 SEK');
    expect(proposedValue(anomaly({}), undefined)).toBeNull();
    const found = (detail: Anomaly['detail']) =>
      anomalyReason(anomaly({ kind: 'semantic_mismatch', detail }), undefined);
    expect(found({ reason: 'The text says cotton.' })).toBe('The text says cotton.');
    expect(found({})).toBe('Contradicts another value of the record.');
  });

  it('does without what the user may not see, and names options', () => {
    expect(anomalyReason(anomaly({ kind: 'sibling_mismatch' }), undefined)).toBe(
      'Differs from the other variants.'
    );
    expect(
      anomalyReason(anomaly({ kind: 'sibling_mismatch', detail: { expected: 'co' } }), {
        type: 'select',
        config: { options: [{ code: 'co', label: 'Cotton' }] }
      })
    ).toBe('The other variants have Cotton.');
  });
});
