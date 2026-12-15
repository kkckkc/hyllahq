import type { ChangeEvent } from '@hyllahq/api-types/eventsContract';
import { describe, expect, it } from 'vitest';
import { groupActivity } from './homeActivity';

const event = (
  sequence: number,
  overrides: Partial<ChangeEvent> & { record?: string } = {}
): ChangeEvent => {
  const { record = `r${sequence}`, ...rest } = overrides;
  return {
    id: `${sequence}.0`,
    sequence,
    topic: 'records',
    type: 'record.created',
    occurred_at: new Date(Date.UTC(2026, 0, 1, 0, sequence)).toISOString(),
    actor: 'anna',
    token: null,
    job: null,
    source: 'ui',
    message: null,
    subject: { kind: 'record', id: record, label: null },
    changes: [],
    ...rest
  };
};

describe('groupActivity', () => {
  it('makes one item of each change set, newest first', () => {
    const items = groupActivity([event(1), event(2)], new Map(), 10);
    expect(items.map(item => [item.id, item.kind, item.records])).toEqual([
      ['set:2', 'record', ['r2']],
      ['set:1', 'record', ['r1']]
    ]);
  });

  it('makes one item of everything a job changed, dated by its latest change', () => {
    const items = groupActivity(
      [
        event(1, { job: 'j1', record: 'a' }),
        event(2),
        event(3, { job: 'j1', record: 'b' }),
        event(4, { job: 'j1', record: 'a' }),
        event(5, { job: 'j2' })
      ],
      new Map([['j1', 'import' as const]]),
      10
    );
    expect(items.map(item => [item.id, item.kind, item.records, item.occurred_at])).toEqual([
      ['job:j2', 'job', ['r5'], event(5).occurred_at],
      ['job:j1', 'import', ['a', 'b'], event(4).occurred_at],
      ['set:2', 'record', ['r2'], event(2).occurred_at]
    ]);
  });

  it('tells configuration from records, and lists a mixed change set by its first record', () => {
    const attribute = { kind: 'attribute', id: 'colour', label: 'Colour' };
    const items = groupActivity(
      [
        event(1, { topic: 'configuration', type: 'attribute.created', subject: attribute }),
        event(2, { topic: 'configuration', type: 'attribute.updated', subject: attribute }),
        event(2, { type: 'record.values_changed', record: 'x' })
      ],
      new Map(),
      10
    );
    expect(items.map(item => [item.kind, item.type, item.subject.id, item.records])).toEqual([
      ['record', 'record.values_changed', 'x', ['x']],
      ['configuration', 'attribute.created', 'colour', []]
    ]);
  });

  it('keeps the newest items up to the limit', () => {
    expect(groupActivity([event(1), event(2), event(3)], new Map(), 2).map(i => i.id)).toEqual([
      'set:3',
      'set:2'
    ]);
  });
});
