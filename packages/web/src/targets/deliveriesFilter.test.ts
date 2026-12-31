import { describe, expect, it } from 'vitest';
import {
  countGroups,
  type DeliveriesFilter,
  filterTargets,
  GLOBAL,
  type ListedTarget,
  NO_FILTER
} from './deliveriesFilter';

const listed = (
  name: string,
  target: Partial<ListedTarget['target']> = {},
  channel: Partial<ListedTarget['channel']> = {}
) =>
  ({
    channel: { label: 'Web shop', catalog_code: 'retail', paused: null, ...channel },
    target: {
      name,
      enabled: true,
      live: null,
      follows: 'live',
      last_run: null,
      missing_sources: [],
      ...target
    }
  }) as ListedTarget;

const run = (last: object) => ({ last_run: last as ListedTarget['target']['last_run'] });

const targets = [
  listed('Prices'),
  listed('Refused', run({ status: 'succeeded', rejected_records: 3 })),
  listed('Broken', run({ status: 'failed', rejected_records: null })),
  listed('Undecided', { follows: null }),
  listed('Unfinished', { missing_sources: ['price'] }),
  listed('Feed', { follows: 'releases', enabled: false }),
  listed('Print', {}, { label: 'Catalogue', catalog_code: null, paused: { at: '', by: null } })
];

const shown = (filter: Partial<DeliveriesFilter>) =>
  filterTargets(targets, { ...NO_FILTER, ...filter }).map(({ target }) => target.name);

describe('the list of deliveries', () => {
  it('counts what needs attention, waits for releases or is paused', () => {
    expect(countGroups(targets)).toEqual([
      { group: 'all', count: 7 },
      { group: 'attention', count: 4 },
      { group: 'releases', count: 1 },
      { group: 'paused', count: 2 }
    ]);
    expect(shown({ group: 'attention' })).toEqual(['Refused', 'Broken', 'Undecided', 'Unfinished']);
    expect(shown({ group: 'paused' })).toEqual(['Feed', 'Print']);
  });

  it('finds a target by its name or that of its channel', () => {
    expect(shown({ text: ' price' })).toEqual(['Prices']);
    expect(shown({ text: 'CATALOGUE' })).toEqual(['Print']);
  });

  it('narrows to a catalog and a way of updating together', () => {
    expect(shown({ catalog: GLOBAL })).toEqual(['Print']);
    expect(shown({ catalog: 'retail', updates: 'manual' })).toEqual([
      'Prices',
      'Refused',
      'Broken',
      'Unfinished'
    ]);
  });
});
