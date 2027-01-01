import { describe, expect, it } from 'vitest';
import { fieldProblem, referenceMessage, referenceProblem } from './templateInputs';

const table = { type: 'table', config: { columns: [{ code: 'name' }] } };
const problem = (
  attribute: { type: string; config?: unknown },
  ref: { index?: number | '*'; column?: string } = {},
  joined = false
) => referenceProblem({ code: 'a', ...ref }, attribute, joined);

describe('referenceProblem', () => {
  it('lets whole values, items and cells be read', () => {
    expect(problem({ type: 'text' })).toBeNull();
    expect(problem({ type: 'multi_select' })).toBeNull();
    expect(problem({ type: 'multi_select' }, { index: 0 })).toBeNull();
    expect(problem({ type: 'multi_select' }, { index: '*' }, true)).toBeNull();
    expect(problem(table, { index: 0, column: 'name' })).toBeNull();
    expect(problem(table, { index: '*', column: 'name' }, true)).toBeNull();
  });

  it('refuses what the attribute does not have', () => {
    expect(problem({ type: 'asset_reference' })).toBe('no_text');
    expect(problem({ type: 'entity_reference' }, { index: 0 })).toBe('no_text');
    expect(problem({ type: 'text' }, { index: 0 })).toBe('no_items');
    expect(problem({ type: 'multi_select' }, { index: 0, column: 'name' })).toBe('no_columns');
    expect(problem(table)).toBe('needs_cell');
    expect(problem(table, { index: 0 })).toBe('needs_cell');
    expect(problem(table, {}, true)).toBe('needs_column');
    expect(problem(table, { index: 0, column: 'nope' })).toBe('unknown_column');
  });

  it('names the attribute and column', () => {
    expect(referenceMessage('unknown_column', { code: 'a', index: 0, column: 'b' })).toBe(
      "Attribute 'a' has no column 'b'"
    );
  });
});

describe('fieldProblem', () => {
  it('lets links be read, which attributes do not', () => {
    const link = { type: 'entity_reference' };
    expect(fieldProblem({ code: 'a' }, link, false)).toBeNull();
    expect(fieldProblem({ code: 'a', index: 0 }, link, false)).toBeNull();
    expect(fieldProblem({ code: 'a', index: 0, column: 'id' }, link, false)).toBe('no_columns');
    expect(fieldProblem({ code: 'a' }, table, false)).toBe('needs_cell');
  });
});
