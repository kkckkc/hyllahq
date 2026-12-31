import { describe, expect, it } from 'vitest';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { layoutOf } from '../deliveries/fastPathPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import { goneVariants, type HeldRow, mergeHeld, planRemoval, planTarget } from './targetPlan';

const target = (more: Partial<DeliveryTargetDb> = {}) =>
  ({
    id: 'target',
    method: 'file',
    format: 'json',
    locale: '',
    config: {},
    validation_rules: [],
    output_template: null,
    amazon: null,
    fast_path: null,
    ...more
  }) as DeliveryTargetDb;

const row = (entity_id: string, values: Record<string, unknown> = {}): ExportedEntity => ({
  entity_id,
  level: 1,
  values
});

/** `a-1` is a variant of the product `a`. */
const rootOf = (id: string) => id.split('-')[0]!;

const held = (at: DeliveryTargetDb, ...rows: ExportedEntity[]) => ({
  run: 'run',
  held: rows.map(
    (one): HeldRow => ({
      entity_id: one.entity_id,
      root_id: rootOf(one.entity_id),
      row: one,
      layout: layoutOf(at)
    })
  )
});
const changes = { send: 'changes' } as const;

describe('planTarget', () => {
  it('tells what each record gets, apart from what updates of their own send', () => {
    const at = target({ fast_path: { fields: ['price'], key_fields: [] } });
    const state = held(
      at,
      row('a-1', { name: 'Chair', price: 1 }),
      row('a-2', { name: 'Chair', size: 'S' }),
      row('a-3'),
      row('b', { price: 1 })
    );
    const rows = [
      row('a-1', { name: 'Stool', price: 2 }),
      row('a-2', { name: 'Chair', color: 'red' }),
      row('b', { price: 2 }),
      row('c')
    ];
    const { changes: made } = planTarget(at, state, rows, rootOf, { send: 'everything' });
    const about = { target_id: 'target', product_id: 'a' };
    expect(made).toEqual([
      {
        ...about,
        entity_id: 'a-1',
        kind: 'changed',
        fields: [{ field: 'name', before: 'Chair', after: 'Stool' }]
      },
      {
        ...about,
        entity_id: 'a-2',
        kind: 'changed',
        fields: [
          { field: 'color', before: null, after: 'red' },
          { field: 'size', before: 'S', after: null }
        ]
      },
      { target_id: 'target', product_id: 'c', entity_id: 'c', kind: 'added', fields: [] },
      { ...about, entity_id: 'a-3', kind: 'removed', fields: [] }
    ]);
  });

  it('finds the values of what is held under the names their fields had', () => {
    const at = target({
      format: 'csv',
      output_template: [{ name: 'Name', source: { type: 'field', field: 'title' } }],
      renamed_fields: { name: 'title' }
    });
    const state = held(at, row('a', { name: 'Chair' }), row('b', { name: 'Table' }));
    const same = planTarget(at, state, [row('a', { title: 'Chair' })], rootOf, changes);
    expect(same.changes).toEqual([]);
    // A target of the whole export is sent the names too
    const whole = target({ renamed_fields: { name: 'title' } });
    const renamed = planTarget(
      whole,
      held(whole, row('a', { name: 'Chair' })),
      [row('a', { title: 'Chair' })],
      rootOf,
      changes
    );
    expect(renamed.changes).toMatchObject([{ kind: 'changed' }]);
    const merged = mergeHeld(at, state.held, [row('a', { title: 'Stool' })], rootOf, true);
    expect(merged.rows.map(({ values }) => values)).toEqual([
      { title: 'Stool' },
      { title: 'Table' }
    ]);
  });

  it('takes a field that gets the name of a column without a source for a change', () => {
    const at = target({
      format: 'google_xml',
      output_template: [{ name: 'title', source: { type: 'automatic' } }],
      renamed_fields: { name: 'title' }
    });
    const state = held(at, row('a', { name: 'Chair' }));
    const plan = planTarget(at, state, [row('a', { title: 'Chair' })], rootOf, changes);
    expect(plan.changes).toMatchObject([{ kind: 'changed' }]);
  });

  it('tells of a record that is only sent in another form', () => {
    const state = held(target(), row('a', { name: 'Chair' }));
    const at = target({
      output_template: [{ name: 'Name', source: { type: 'field', field: 'name' } }]
    });
    const { changes: made } = planTarget(at, state, [row('a', { name: 'Chair' })], rootOf, changes);
    expect(made).toMatchObject([{ entity_id: 'a', kind: 'changed', fields: [] }]);
  });

  it('sends whole products of which something differs', () => {
    const at = target();
    const state = held(at, row('a-1', { n: 1 }), row('a-2', { n: 1 }), row('b', { n: 1 }));
    const rows = [row('a-1', { n: 1 }), row('a-2', { n: 2 }), row('b', { n: 1 }), row('c')];
    expect(planTarget(at, state, rows, rootOf, changes)).toMatchObject({
      entity_ids: ['a-1', 'a-2', 'c'],
      held_run: 'run',
      unchanged: 1,
      removed: 0,
      held_after: 4,
      first: false
    });
    expect(planTarget(at, state, rows, rootOf, { send: 'everything' })).toMatchObject({
      entity_ids: ['a-1', 'a-2', 'b', 'c'],
      unchanged: 1
    });
  });

  it('only counts what the target receives', () => {
    const at = target({
      output_template: [{ name: 'Name', source: { type: 'field', field: 'name' } }]
    });
    const state = held(at, row('a', { name: 'Chair', note: 'old' }));
    const plan = (values: Record<string, unknown>) =>
      planTarget(at, state, [row('a', values)], rootOf, changes).entity_ids;
    expect(plan({ name: 'Chair', note: 'new' })).toEqual([]);
    expect(plan({ name: 'Stool', note: 'old' })).toEqual(['a']);
  });

  it('leaves price and stock to their own updates', () => {
    const at = target({ fast_path: { fields: ['price'], key_fields: [] } });
    const state = held(at, row('a', { name: 'Chair', price: 1 }));
    const rows = [row('a', { name: 'Chair', price: 2 })];
    expect(planTarget(at, state, rows, rootOf, changes).entity_ids).toEqual([]);
  });

  it('sends a product again without a variant that is gone', () => {
    const at = target();
    const state = held(at, row('a-1'), row('a-2'));
    expect(planTarget(at, state, [row('a-1')], rootOf, changes)).toMatchObject({
      entity_ids: ['a-1'],
      removed: 1,
      held_after: 1
    });
    expect(goneVariants(state.held, [row('a-1')], rootOf)).toEqual(['a-2']);
  });

  it('sends everything when the layout changed or is not known', () => {
    const at = target({ format: 'csv' });
    const rows = [row('a')];
    expect(planTarget(at, held(target(), row('a')), rows, rootOf, changes).entity_ids).toEqual([
      'a'
    ]);
    const unknown = held(at, row('a')).held.map(listing => ({ ...listing, layout: null }));
    expect(planTarget(at, { run: null, held: unknown }, rows, rootOf, changes).entity_ids).toEqual([
      'a'
    ]);
  });
});

describe('a complete file', () => {
  const field = (name: string) => ({ name, source: { type: 'field' as const, field: name } });
  const feed = target({ format: 'google_xml', output_template: [field('id')] });

  it('keeps the rest and always goes out', () => {
    const state = held(feed, row('a', { id: 1 }), row('b', { id: 2 }));
    expect(planTarget(feed, state, [row('b', { id: 2 })], rootOf, changes)).toMatchObject({
      entity_ids: ['b'],
      complete: true,
      unchanged: 1,
      held_after: 2
    });
  });

  it('leaves out what is held under the id of a released record', () => {
    const { held: before } = held(feed, row('a', { id: 1 }), row('c', { id: 3 }));
    const merged = mergeHeld(feed, before, [row('b', { id: 1 })], rootOf, true);
    expect(merged.rows.map(one => one.entity_id)).toEqual(['b', 'c']);
    expect(merged.duplicates).toMatchObject([{ entity_id: 'a', reason: { code: 'duplicate' } }]);
  });

  it('drops variants that are gone only when the rows are whole products', () => {
    const { held: before } = held(feed, row('a-1', { id: 1 }), row('a-2', { id: 2 }));
    const ids = (whole: boolean) =>
      mergeHeld(feed, before, [row('a-1', { id: 1 })], rootOf, whole).rows.map(
        one => one.entity_id
      );
    expect(ids(true)).toEqual(['a-1']);
    expect(ids(false)).toEqual(['a-1', 'a-2']);
  });
});

describe('a target that lists records one by one', () => {
  const at = target({
    format: 'amazon_listings',
    fast_path: { fields: ['price'], key_fields: [] }
  });
  const planOf = (before: ExportedEntity, after: ExportedEntity, outdated?: Set<string>) =>
    planTarget(at, held(at, before), [after], rootOf, changes, outdated);
  const variant = (more: Partial<ExportedEntity> = {}): ExportedEntity => ({
    ...row('a-1', { price: 1 }),
    group_id: 'a',
    images: ['/1.jpg'],
    parent: { values: { name: 'Chair', price: 1 } },
    ...more
  });

  it('gets what has another image or another parent', () => {
    expect(planOf(variant(), variant()).entity_ids).toEqual([]);
    expect(planOf(variant(), variant({ images: ['/2.jpg'] })).changes).toMatchObject([
      { fields: [{ field: 'images' }] }
    ]);
    const renamed = variant({ parent: { values: { name: 'Stool', price: 1 } } });
    expect(planOf(variant(), renamed).changes).toMatchObject([{ fields: [{ field: 'parent' }] }]);
  });

  it('is not behind for a price of the parent that updates send', () => {
    const priced = variant({ parent: { values: { name: 'Chair', price: 2 } } });
    expect(planOf(variant(), priced).entity_ids).toEqual([]);
  });

  it('gets what its settings make something else of', () => {
    const planned = planOf(variant(), variant(), new Set(['a-1']));
    expect(planned).toMatchObject({
      entity_ids: ['a-1'],
      changes: [{ kind: 'changed', fields: [] }]
    });
  });

  it('leaves the parent out of what a file target gets', () => {
    const file = target();
    const renamed = variant({ parent: { values: { name: 'Stool' } } });
    expect(planTarget(file, held(file, variant()), [renamed], rootOf, changes).entity_ids).toEqual(
      []
    );
  });
});

it('takes off what is held of the products', () => {
  const at = target();
  const state = held(at, row('a-1'), row('a-2'), row('b'));
  expect(planRemoval(at, state, new Set(['a', 'z']))).toMatchObject({
    entity_ids: ['a-1', 'a-2'],
    removed: 2,
    held_after: 1
  });
});
