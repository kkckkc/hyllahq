import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import { describe, expect, it } from 'vitest';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import {
  heldInCurrentNames,
  inCurrentNames,
  renamedFields,
  withRenamedFields
} from './fieldRenames';

const fields = (mapped: Record<string, string>, templates: string[] = []) => ({
  attribute_mappings: Object.entries(mapped).map(([attribute_id, target_field]) => ({
    ...NO_MAPPING_SETTINGS,
    attribute_id,
    target_field
  })),
  templates: templates.map(target_field => ({
    target_field,
    template: '{name}',
    locale_templates: {}
  }))
});

const target = (more: Partial<DeliveryTargetDb> = {}) =>
  ({
    validation_rules: [],
    output_template: null,
    amazon: null,
    fast_path: null,
    renamed_fields: null,
    ...more
  }) as DeliveryTargetDb;

const column = (field: string) => ({ name: 'Title', source: { type: 'field' as const, field } });

describe('renamedFields', () => {
  it('follows an attribute from its id to its name in the channel, and back', () => {
    expect([...renamedFields(fields({}), fields({ a1: 'title' }))]).toEqual([['a1', 'title']]);
    expect([...renamedFields(fields({ a1: 'title' }), fields({ a1: 'name' }))]).toEqual([
      ['title', 'name']
    ]);
    expect([...renamedFields(fields({ a1: 'title' }), fields({}))]).toEqual([['title', 'a1']]);
  });

  it('takes a template to be renamed only when it is the one that is different', () => {
    const before = fields({}, ['headline', 'slogan']);
    expect([...renamedFields(before, fields({}, ['headline', 'tagline']))]).toEqual([
      ['slogan', 'tagline']
    ]);
    expect(renamedFields(before, fields({}, ['headline'])).size).toBe(0);
    expect(renamedFields(before, fields({}, ['slogan', 'headline'])).size).toBe(0);
    expect(renamedFields(before, fields({}, ['one', 'two'])).size).toBe(0);
  });
});

describe('withRenamedFields', () => {
  it('renames all that a target says of the field', () => {
    const after = fields({ a1: 'cost' });
    const updated = withRenamedFields(
      target({
        output_template: [column('price'), { name: 'x', source: { type: 'text', value: 'price' } }],
        validation_rules: [{ field: 'price', required: true }],
        fast_path: { fields: ['price'], key_fields: ['sku'] }
      }),
      new Map([['price', 'cost']]),
      after
    );
    expect(updated).toMatchObject({
      output_template: [column('cost'), { source: { value: 'price' } }],
      validation_rules: [{ field: 'cost' }],
      fast_path: { fields: ['cost'], key_fields: ['sku'] },
      renamed_fields: { price: 'cost' }
    });
  });

  it('keeps sending a field that a column found by its name', () => {
    const automatic = (name: string) => ({ name, source: { type: 'automatic' as const } });
    const updated = withRenamedFields(
      target({ output_template: [automatic('title'), automatic('brand')] }),
      new Map([
        ['title', 'headline'],
        ['a2', 'brand']
      ]),
      fields({ a1: 'headline', a2: 'brand' })
    );
    expect(updated.output_template).toEqual([
      { name: 'title', source: { type: 'field', field: 'headline' } },
      automatic('brand')
    ]);
  });

  it('keeps every earlier name, until a field takes it again', () => {
    const once = withRenamedFields(target(), new Map([['a1', 'title']]), fields({ a1: 'title' }));
    const twice = withRenamedFields(once, new Map([['title', 'name']]), fields({ a1: 'name' }));
    expect(twice.renamed_fields).toEqual({ a1: 'name', title: 'name' });
    const taken = withRenamedFields(
      twice,
      new Map([['a2', 'title']]),
      fields({ a1: 'name', a2: 'title' })
    );
    expect(taken.renamed_fields).toEqual({ a1: 'name', a2: 'title' });
    const back = withRenamedFields(once, new Map([['title', 'a1']]), fields({}));
    expect(back.renamed_fields).toEqual({ title: 'a1' });
  });
});

describe('inCurrentNames', () => {
  const current = inCurrentNames({ renamed_fields: { title: 'name' } });
  const row = (values: Record<string, unknown>) => ({ entity_id: 'e', level: 0, values });

  it('finds what was stored under the name of its time', () => {
    expect(current(row({ title: 'Chair', size: 1 })).values).toEqual({ name: 'Chair', size: 1 });
    expect(
      heldInCurrentNames({ renamed_fields: { title: 'name' } }, [{ row: row({ title: 'A' }) }])
    ).toEqual([{ row: row({ name: 'A' }) }]);
  });

  it('leaves a row that has the current name as it is', () => {
    expect(current(row({ title: 'Old', name: 'New' })).values).toEqual({
      title: 'Old',
      name: 'New'
    });
  });
});
