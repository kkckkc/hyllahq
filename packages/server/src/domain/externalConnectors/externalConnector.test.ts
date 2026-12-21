import { describe, expect, it } from 'vitest';
import type { ConnectorRecord } from '../../plugins/connectors';
import { outcomeProblem } from '../../plugins/pushOutcome';
import { splitForPush } from './externalConnector';

const record = (id: string, size = 0): ConnectorRecord => ({
  id,
  status: 'active',
  identifiers: [],
  values: size === 0 ? [] : [{ attribute: 'a', value: 'x'.repeat(size) }]
});

describe('splitForPush', () => {
  it('keeps to the batch size', () => {
    const batches = splitForPush([record('1'), record('2'), record('3')], 2, 100_000);
    expect(batches.map(b => b.records.map(r => r.id))).toEqual([['1', '2'], ['3']]);
  });

  it('keeps each batch under the payload limit', () => {
    const batches = splitForPush(
      [record('1', 400), record('2', 400), record('3', 400)],
      100,
      1_000
    );
    expect(batches.map(b => b.records.length)).toEqual([1, 1, 1]);
    expect(batches.every(b => !b.tooLarge)).toBe(true);
  });

  it('sets aside a record that is too large alone', () => {
    const batches = splitForPush([record('1'), record('2', 5_000), record('3')], 100, 1_000);
    expect(batches.map(b => [b.records.map(r => r.id), b.tooLarge])).toEqual([
      [['1'], false],
      [['2'], true],
      [['3'], false]
    ]);
  });
});

describe('outcomeProblem', () => {
  const sent = [record('1'), record('2')];

  it('accepts one result for each record', () => {
    const results = [
      { id: '2', status: 'ok' as const },
      { id: '1', status: 'error' as const }
    ];
    expect(outcomeProblem(sent, { results })).toBeNull();
  });

  it('names a missing, an unknown and a repeated result', () => {
    expect(outcomeProblem(sent, { results: [{ id: '1', status: 'ok' }] })).toContain("'2'");
    expect(
      outcomeProblem(sent, {
        results: [
          { id: '1', status: 'ok' },
          { id: '9', status: 'ok' }
        ]
      })
    ).toContain('not sent');
    expect(
      outcomeProblem(sent, {
        results: [
          { id: '1', status: 'ok' },
          { id: '1', status: 'ok' }
        ]
      })
    ).toContain('more than one');
  });
});
