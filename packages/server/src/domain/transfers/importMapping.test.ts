import { describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { MappingError, mapCell, mappingHash, rowHash } from './importMapping';

const identifiers: Record<string, string> = { 'erp|E-1': 'id-1', 'erp|E-2': 'id-2' };
const db = {
  externalIdentifiers: {
    findEntityId: async (_: string, system: string, id: string) =>
      identifiers[`${system}|${id}`] ?? null
  }
} as unknown as DatabaseAdapter;

const select = { code: 'colour', type: 'select', config: {} } as const;
const multi = { code: 'tags', type: 'multi_select', config: {} } as const;
const reference = { code: 'parts', type: 'entity_reference', config: { multiple: true } } as const;
const single = { code: 'brand', type: 'entity_reference', config: {} } as const;

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof MappingError ? error.code : error;
  }
  return null;
};

describe('mapCell', () => {
  const map = { value_map: { RD: 'red', BL: 'blue' } };

  it('translates upstream codes to options', async () => {
    expect(await mapCell(db, 'ws', select, map, ' RD ')).toBe('red');
    expect(await mapCell(db, 'ws', multi, map, 'RD| BL')).toEqual(['red', 'blue']);
    expect(await codeOf(mapCell(db, 'ws', select, map, 'GR'))).toBe('unmapped_value');
    expect(await codeOf(mapCell(db, 'ws', multi, map, 'RD|GR'))).toBe('unmapped_value');
  });

  it('looks references up by their identifier in a system', async () => {
    const column = { reference_system: 'erp' };
    expect(await mapCell(db, 'ws', reference, column, 'E-1|E-2')).toEqual(['id-1', 'id-2']);
    expect(await mapCell(db, 'ws', single, column, 'E-2')).toBe('id-2');
    expect(await codeOf(mapCell(db, 'ws', single, column, 'E-9'))).toBe('unknown_reference');
  });

  it('reads other cells as they are', async () => {
    expect(await mapCell(db, 'ws', select, {}, ' red ')).toBe('red');
    expect(await mapCell(db, 'ws', { code: 'n', type: 'number', config: {} }, {}, '4,5')).toBe(4.5);
  });
});

describe('hashes', () => {
  const mapping = {
    match: { column: 'ERP', system: 'erp' },
    columns: [{ column: 'Colour', attribute_id: 'a', value_map: { RD: 'red', BL: 'blue' } }]
  };

  it('identify a mapping by what it does', () => {
    const same = {
      ...mapping,
      columns: [
        {
          column: 'Colour',
          attribute_id: 'a',
          locale: '*',
          channel: '*',
          value_map: { BL: 'blue', RD: 'red' }
        }
      ]
    };
    expect(mappingHash(same)).toBe(mappingHash(mapping));
    expect(
      mappingHash({ ...mapping, columns: [{ ...mapping.columns[0]!, value_map: { RD: 'blue' } }] })
    ).not.toBe(mappingHash(mapping));
    expect(mappingHash({ ...mapping, create: null })).toBe(mappingHash(mapping));
  });

  it('identify a row by its key and cells', () => {
    expect(rowHash('m', 'E-1', ['a', 'b'])).toBe(rowHash('m', 'E-1', ['a', 'b']));
    expect(rowHash('m', 'E-1', ['a', 'b'])).not.toBe(rowHash('m', 'E-1', ['a,b']));
    expect(rowHash('m', 'E-1', ['a'])).not.toBe(rowHash('n', 'E-1', ['a']));
  });
});
