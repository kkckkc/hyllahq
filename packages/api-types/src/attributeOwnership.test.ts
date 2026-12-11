import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCES,
  isUiEditable,
  mayWrite,
  ownerOf,
  sourceRank,
  sourcesSchema
} from './attributeOwnership';

describe('sourceRank', () => {
  it('ranks hand edits, then rules, then anything else under the default policy', () => {
    expect(sourceRank(DEFAULT_SOURCES, 'ui')).toBe(0);
    expect(sourceRank(DEFAULT_SOURCES, 'rule:abc')).toBe(1);
    expect(sourceRank(DEFAULT_SOURCES, 'import:erp')).toBe(2);
    expect(sourceRank(DEFAULT_SOURCES, 'import')).toBe(2);
  });

  it('takes the first entry a source matches', () => {
    const sources = ['import:erp', 'ui', 'import:*'];
    expect(sourceRank(sources, 'import:erp')).toBe(0);
    expect(sourceRank(sources, 'ui')).toBe(1);
    expect(sourceRank(sources, 'import:pim')).toBe(2);
  });

  it('gives null to a source the policy does not list', () => {
    expect(sourceRank(['ui'], 'import:erp')).toBeNull();
    expect(mayWrite(['import:*'], 'import')).toBe(false);
    expect(mayWrite(['import:*'], 'ui')).toBe(false);
  });
});

describe('ownership', () => {
  it('is owned by the first source', () => {
    expect(ownerOf(['import:erp', 'ui'])).toBe('import:erp');
    expect(isUiEditable(['import:erp', 'ui'])).toBe(false);
    expect(isUiEditable(DEFAULT_SOURCES)).toBe(true);
  });
});

describe('sourcesSchema', () => {
  it('accepts sources, prefixes and the wildcard', () => {
    expect(sourcesSchema.safeParse(['ui', 'import:erp', 'rule:*', 'import', '*']).success).toBe(
      true
    );
  });

  it('refuses an empty list, duplicates and malformed entries', () => {
    expect(sourcesSchema.safeParse([]).success).toBe(false);
    expect(sourcesSchema.safeParse(['ui', 'ui']).success).toBe(false);
    expect(sourcesSchema.safeParse(['UI']).success).toBe(false);
    expect(sourcesSchema.safeParse(['import:']).success).toBe(false);
    expect(sourcesSchema.safeParse(['*:erp']).success).toBe(false);
  });
});
