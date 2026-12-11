import { describe, expect, it } from 'vitest';
import { changedFields, formatValue } from './auditDiff';

describe('changedFields', () => {
  it('lists only what differs', () => {
    expect(changedFields({ label: 'A', code: 'x' }, { label: 'B', code: 'x' })).toEqual([
      { field: 'label', before: 'A', after: 'B' }
    ]);
  });

  it('lists every field of a created or deleted target', () => {
    expect(changedFields(null, { code: 'x', n: 1 })).toEqual([
      { field: 'code', before: undefined, after: 'x' },
      { field: 'n', before: undefined, after: 1 }
    ]);
    expect(changedFields({ code: 'x' }, null)).toEqual([
      { field: 'code', before: 'x', after: undefined }
    ]);
  });

  it('compares nested values by content', () => {
    expect(changedFields({ ids: ['a', 'b'] }, { ids: ['a', 'b'] })).toEqual([]);
    expect(changedFields({ ids: ['a'] }, { ids: ['a', 'b'] })).toHaveLength(1);
  });

  it('shows a plain value as a value field', () => {
    expect(changedFields('a', 'b')).toEqual([{ field: 'value', before: 'a', after: 'b' }]);
  });
});

describe('formatValue', () => {
  it('shows strings as they are and shortens long JSON', () => {
    expect(formatValue('red')).toBe('red');
    expect(formatValue(undefined)).toBe('');
    expect(formatValue({ a: 1 })).toBe('{"a":1}');
    expect(formatValue('x'.repeat(10))).toHaveLength(10);
    expect(formatValue(['x'.repeat(200)]).length).toBe(120);
  });
});

describe('formatValue for the roles of a member', () => {
  it('shows what each role is limited to', () => {
    expect(
      formatValue([
        { role: 'viewer', catalogs: [], locales: [] },
        {
          role: 'editor',
          catalogs: ['sweden'],
          locales: ['sv-SE'],
          attribute_groups: ['copy']
        }
      ])
    ).toBe('viewer, editor (sweden; sv-SE; copy)');
  });
});
