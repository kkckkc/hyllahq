import { describe, expect, it } from 'vitest';
import { profileColumns } from './sampleProfile';

const profile = (...cells: string[]) =>
  profileColumns(
    ['a'],
    cells.map(cell => [cell])
  )[0]!;

describe('profileColumns', () => {
  it('tells what every value of a column can be read as', () => {
    expect(profile('1', '2,50', '-3')).toMatchObject({ kind: 'number', decimals: 2 });
    expect(profile('2026-01-31', '2025-12-01').kind).toBe('date');
    expect(profile('yes', 'No').kind).toBe('boolean');
    expect(profile('1', 'two').kind).toBe('text');
    expect(profile('', ' ')).toMatchObject({ kind: 'empty', filled: 0, values: [] });
  });

  it('keeps codes with leading zeros as text', () => {
    expect(profile('00123', '456').kind).toBe('text');
    expect(profile('0.5', '0').kind).toBe('number');
  });

  it('counts filled and distinct values, also in rows that end early', () => {
    expect(profileColumns(['a', 'b'], [['x', 'y'], ['x'], ['z', '']])).toMatchObject([
      { column: 'a', filled: 1, distinct: 2, values: ['x', 'z'] },
      { column: 'b', filled: 1 / 3, distinct: 1 }
    ]);
  });

  it('limits samples and lists of values', () => {
    const many = profile(...Array.from({ length: 201 }, (_, n) => `value ${n}`), 'x'.repeat(500));
    expect(many.samples).toHaveLength(20);
    expect(many.values).toBeNull();
    expect(many.longest).toBe(500);
    expect(profile('x'.repeat(500)).samples[0]).toHaveLength(80);
  });
});
