import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../variants/flattenExport';
import { planChanges, productsToCompare } from './changesPlan';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

const target = (more: Partial<DeliveryTargetDb> = {}) =>
  ({ format: 'json', output_template: null, fast_path: null, ...more }) as DeliveryTargetDb;

const row = (entity_id: string, values: Record<string, unknown> = {}): ExportedEntity => ({
  entity_id,
  level: 0,
  values
});

/** `a-1` is a variant of the product `a`. */
const rootOf = (id: string) => id.split('-')[0]!;

const plan = (
  held: ExportedEntity[],
  exported: ExportedEntity[],
  more: Partial<Parameters<typeof planChanges>[1]> = {},
  at = target()
) => {
  const { upserts, removals } = planChanges(at, {
    held: held.map(one => ({
      entity_id: one.entity_id,
      root_id: rootOf(one.entity_id),
      row: one,
      layout: null
    })),
    exported,
    accepted: exported,
    leaving: [],
    unconfirmed: new Set(),
    rootOf,
    ...more
  });
  return { upserts: upserts.map(one => one.entity_id), removals };
};

describe('productsToCompare', () => {
  const asked = { changed: ['a'], matched: undefined, matchedBefore: null, uncertain: ['b'] };

  it('looks at what changed and what may not have arrived', () => {
    expect(productsToCompare(asked)).toEqual(['a', 'b']);
    expect(productsToCompare({ ...asked, changed: undefined })).toBeUndefined();
  });

  it('keeps to what matches, with what did not match before', () => {
    const matched = ['a', 'c', 'd'];
    expect(productsToCompare({ ...asked, matched, matchedBefore: ['a', 'c'] })).toEqual(['a', 'd']);
    expect(productsToCompare({ ...asked, changed: undefined, matched })).toEqual(matched);
  });
});

describe('planChanges', () => {
  it('sends what is new or different to the receiver, and nothing else', () => {
    const held = [row('a', { x: 1, y: 2 }), row('b', { x: 1 })];
    expect(plan(held, [row('a', { y: 2, x: 1 }), row('b', { x: 2 }), row('c')])).toEqual({
      upserts: ['b', 'c'],
      removals: []
    });
    const layout = target({
      output_template: [{ name: 'X', source: { type: 'field', field: 'x' } }]
    });
    expect(plan(held, [row('a', { x: 1, y: 3 })], {}, layout).upserts).toEqual([]);
    expect(plan(held, [{ ...row('b', { x: 1 }), images: ['/new.jpg'] }]).upserts).toEqual([]);
  });

  it('sends what may not have arrived again', () => {
    expect(plan([row('a')], [row('a')], { unconfirmed: new Set(['a']) }).upserts).toEqual(['a']);
  });

  it('takes off variants that are gone, but not products that are not exported', () => {
    expect(plan([row('a-1'), row('a-2'), row('b')], [row('a-2')])).toEqual({
      upserts: [],
      removals: ['a-1']
    });
  });

  it('never sends and takes off the same record', () => {
    expect(plan([], [row('a')], { leaving: ['a', 'a'] })).toEqual({
      upserts: [],
      removals: ['a']
    });
  });

  it('keeps a record that is held back', () => {
    expect(plan([row('a', { x: 1 })], [row('a')], { accepted: [] })).toEqual({
      upserts: [],
      removals: []
    });
  });
});
