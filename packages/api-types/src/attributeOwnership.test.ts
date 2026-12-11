import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCES,
  effectivePolicy,
  isUiEditable,
  isUpstreamSource,
  matchedPattern,
  mayWrite,
  ownerOf,
  policyOverlap,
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

describe('effectivePolicy', () => {
  const erp = { id: 'g1', code: 'logistics', sources: ['import:erp', 'ui'] };
  const plain = { id: 'g2', code: 'marketing', sources: null };

  it('prefers the policy of the attribute', () => {
    expect(effectivePolicy(['ui'], [erp])).toEqual({
      sources: ['ui'],
      from: { kind: 'attribute' }
    });
  });

  it('inherits the policy of the group that sets one', () => {
    expect(effectivePolicy(null, [plain, erp])).toEqual({
      sources: ['import:erp', 'ui'],
      from: { kind: 'group', group_id: 'g1', code: 'logistics' }
    });
  });

  it('falls back to the default', () => {
    expect(effectivePolicy(null, [plain])).toEqual({
      sources: DEFAULT_SOURCES,
      from: { kind: 'default' }
    });
  });
});

describe('policyOverlap', () => {
  const a = { id: 'a', code: 'a', sources: ['ui'] };
  const b = { id: 'b', code: 'b', sources: ['import:*'] };
  const none = { id: 'c', code: 'c', sources: null };

  it('reports an inheriting attribute in two groups that set a policy', () => {
    expect(policyOverlap(null, [a, none, b])).toEqual([a, b]);
  });

  it('is fine with one such group, or a policy of its own', () => {
    expect(policyOverlap(null, [a, none])).toEqual([]);
    expect(policyOverlap(['ui'], [a, b])).toEqual([]);
  });
});

describe('matchedPattern', () => {
  it('names the entry that gives a source its rank', () => {
    expect(matchedPattern(['ui', 'import:*'], 'import:erp')).toBe('import:*');
    expect(matchedPattern(['ui'], 'import:erp')).toBeNull();
  });
});

describe('isUpstreamSource', () => {
  it('counts imports and other systems, but not hand edits or rules', () => {
    expect(isUpstreamSource('import')).toBe(true);
    expect(isUpstreamSource('import:erp')).toBe(true);
    expect(isUpstreamSource('ui')).toBe(false);
    expect(isUpstreamSource('rule:abc')).toBe(false);
  });
});
