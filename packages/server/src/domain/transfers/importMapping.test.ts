import { describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import {
  isEmptyJsonValue,
  MappingError,
  mapCell,
  mapJsonValue,
  mappingHash,
  rowHash
} from './importMapping';

const identifiers: Record<string, string> = {
  'erp|E-1': 'id-1',
  'erp|E-2': 'id-2'
};
const db = {
  externalIdentifiers: {
    findEntityId: async (_: string, system: string, id: string) =>
      identifiers[`${system}|${id}`] ?? null
  }
} as unknown as DatabaseAdapter;

const select = { code: 'colour', type: 'select', config: {} } as const;
const multi = { code: 'tags', type: 'multi_select', config: {} } as const;
const reference = {
  code: 'parts',
  type: 'entity_reference',
  config: { multiple: true }
} as const;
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

describe('mapJsonValue', () => {
  const map = { value_map: { RD: 'red', BL: 'blue' } };
  const number = { code: 'n', type: 'number', config: {} } as const;

  it('reads a string as a CSV cell', async () => {
    expect(await mapJsonValue(db, 'ws', number, {}, '4,5')).toBe(4.5);
    expect(await mapJsonValue(db, 'ws', select, map, 'BL')).toBe('blue');
    expect(await mapJsonValue(db, 'ws', multi, map, 'RD|BL')).toEqual(['red', 'blue']);
  });

  it('takes other values as the value API does', async () => {
    expect(await mapJsonValue(db, 'ws', number, {}, 4.5)).toBe(4.5);
    const weight = { amount: 2, unit: 'kg' };
    expect(await mapJsonValue(db, 'ws', number, {}, weight)).toBe(weight);
  });

  it('translates and looks up lists item by item', async () => {
    expect(await mapJsonValue(db, 'ws', multi, map, ['RD', ' BL'])).toEqual(['red', 'blue']);
    expect(await codeOf(mapJsonValue(db, 'ws', multi, map, ['RD', 'GR']))).toBe('unmapped_value');
    const column = { reference_system: 'erp' };
    expect(await mapJsonValue(db, 'ws', reference, column, ['E-1', 'E-2'])).toEqual([
      'id-1',
      'id-2'
    ]);
    expect(await codeOf(mapJsonValue(db, 'ws', reference, column, ['E-9']))).toBe(
      'unknown_reference'
    );
  });

  it('reports a value a mapped column cannot read as codes', async () => {
    expect(await codeOf(mapJsonValue(db, 'ws', select, map, 4))).toBe('unmapped_value');
    expect(await codeOf(mapJsonValue(db, 'ws', single, { reference_system: 'erp' }, 4))).toBe(
      'unknown_reference'
    );
  });

  it('treats null, blank strings and empty lists as empty', () => {
    expect([null, ' ', [], 0, false, 'x'].map(isEmptyJsonValue)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false
    ]);
  });
});

describe('hashes', () => {
  const mapping = {
    match: { column: 'ERP', system: 'erp' },
    columns: [
      {
        column: 'Colour',
        attribute_id: 'a',
        value_map: { RD: 'red', BL: 'blue' }
      }
    ]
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
      mappingHash({
        ...mapping,
        columns: [{ ...mapping.columns[0]!, value_map: { RD: 'blue' } }]
      })
    ).not.toBe(mappingHash(mapping));
    expect(mappingHash({ ...mapping, create: null })).toBe(mappingHash(mapping));
  });

  it('identify a row by its key and cells', () => {
    expect(rowHash('m', 'E-1', ['a', 'b'])).toBe(rowHash('m', 'E-1', ['a', 'b']));
    expect(rowHash('m', 'E-1', ['a', 'b'])).not.toBe(rowHash('m', 'E-1', ['a,b']));
    expect(rowHash('m', 'E-1', ['a'])).not.toBe(rowHash('n', 'E-1', ['a']));
  });
});
