import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { describe, expect, it } from 'vitest';
import {
  columnRow,
  columnRowsOf,
  exportFieldsOf,
  templateOf,
  withAllFields
} from './deliveryTemplateDraft';

const channel = {
  attribute_mappings: [{ attribute_id: '1', target_field: 'title' }],
  templates: [{ target_field: 'headline' }]
} as Channel;
const attributes = [
  { id: '1', code: 'name', label: 'Name', archived: false },
  { id: '2', code: 'shop.color', label: 'Color', archived: false },
  { id: '3', code: 'old', label: 'Old', archived: true }
] as Attribute[];

describe('delivery template draft', () => {
  it('lists the fields under the keys of the export', () => {
    expect(exportFieldsOf(channel, attributes).map(({ key, name }) => [key, name])).toEqual([
      ['headline', 'headline'],
      ['title', 'title'],
      ['2', 'shop_color']
    ]);
  });

  it('adds only the fields that have no column', () => {
    const rows = [columnRow({ name: 'Titel', field: 'title' })];
    expect(withAllFields(rows, exportFieldsOf(channel, attributes)).map(row => row.name)).toEqual([
      'Titel',
      'headline',
      'shop_color'
    ]);
  });

  it('keeps every kind of source through a round trip', () => {
    const template = [
      { name: 'a', source: { type: 'field' as const, field: 'title' } },
      { name: 'b', source: { type: 'text' as const, value: 'x' } },
      { name: 'c', source: { type: 'entity_id' as const } },
      { name: 'd', source: { type: 'level' as const } }
    ];
    expect(templateOf(columnRowsOf(template))).toEqual(template);
  });
});
