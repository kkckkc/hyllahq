import { describe, expect, it } from 'vitest';
import { describeLevel, eligibleTrees, nextTreeLink, parseSyndicationLevel } from './channelDraft';

describe('parseSyndicationLevel', () => {
  it('reads blank as the root', () => {
    expect(parseSyndicationLevel('  ')).toEqual({ level: null, problem: null });
  });

  it('reads a whole number', () => {
    expect(parseSyndicationLevel('0')).toEqual({ level: 0, problem: null });
    expect(parseSyndicationLevel(' 2 ')).toEqual({ level: 2, problem: null });
  });

  it('explains anything else', () => {
    for (const text of ['-1', '1.5', 'two']) {
      expect(parseSyndicationLevel(text).problem).toMatch(/whole number/);
    }
  });
});

describe('describeLevel', () => {
  it('names the root and the levels', () => {
    expect(describeLevel(null)).toBe('Root');
    expect(describeLevel(2)).toBe('Level 2');
  });
});

describe('eligibleTrees', () => {
  const trees = [
    { code: 'shared', catalog_code: null },
    { code: 'swedish', catalog_code: 'sweden' },
    { code: 'norwegian', catalog_code: 'norway' }
  ];

  it('offers the workspace trees and those of the catalog', () => {
    expect(eligibleTrees(trees, 'sweden').map(tree => tree.code)).toEqual(['shared', 'swedish']);
  });

  it('offers only the workspace trees to a channel outside the catalogs', () => {
    expect(eligibleTrees(trees, null).map(tree => tree.code)).toEqual(['shared']);
  });
});

describe('nextTreeLink', () => {
  it('suggests an unused tree and role', () => {
    expect(nextTreeLink([], ['shop'])).toEqual({
      tree_code: 'shop',
      role: 'navigation'
    });
    expect(nextTreeLink([{ tree_code: 'shop', role: 'navigation' }], ['shop'])).toEqual({
      tree_code: 'shop',
      role: 'classification'
    });
  });

  it('gives nothing when every tree and role is taken or there are no trees', () => {
    expect(nextTreeLink([], [])).toBeNull();
    expect(
      nextTreeLink(
        [
          { tree_code: 'shop', role: 'navigation' },
          { tree_code: 'shop', role: 'classification' }
        ],
        ['shop']
      )
    ).toBeNull();
  });
});
