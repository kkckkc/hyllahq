import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { describe, expect, it } from 'vitest';
import { recordFilterFromCodes, recordFilterToCodes } from './filterCodes';

describe('filters by code', () => {
  it('gives back every condition a smart category can have', async () => {
    const filter: RecordFilter = {
      match: 'any',
      conditions: [
        { field: 'attribute', attribute_id: 'id:colour', op: 'any_of', values: ['red'] },
        { field: 'attribute', attribute_id: 'id:size', op: 'equals', value: 4, locale: 'en' },
        { field: 'attribute', attribute_id: 'id:size', op: 'range', min: '1', channel: 'web' },
        { field: 'attribute', attribute_id: 'id:size', op: 'is_empty' },
        { field: 'attribute', attribute_id: 'id:care', op: 'not_contains', text: 'TBD' },
        { field: 'attribute', attribute_id: 'id:colour', op: 'at_least', count: 3 },
        { field: 'family', op: 'none_of', values: ['id:shirt', 'id:sock'] },
        { field: 'status', op: 'any_of', values: ['active'] },
        { field: 'catalog', op: 'none_of', values: ['retail'] },
        { field: 'channel', channel: 'web' },
        { field: 'identifier', op: 'is_empty', system: 'gtin' },
        { field: 'text', text: 'sale' },
        { field: 'outdated', locale: 'sv' },
        { field: 'completeness', channel: 'web', locale: 'sv', max: 99 },
        { field: 'signal', channel: 'web', kind: 'listing_status', statuses: ['live'] }
      ]
    };
    const code = (id: string) => id.replace('id:', '');
    const id = async (code: string) => `id:${code}`;
    const coded = recordFilterToCodes(filter, { attribute: code, family: code });
    expect(JSON.stringify(coded)).not.toContain('id:');
    expect(coded.conditions[0]).toMatchObject({ attribute: 'colour' });
    expect(await recordFilterFromCodes(coded, { attribute: id, family: id })).toEqual(filter);
  });
});
