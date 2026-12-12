import { describe, expect, it } from 'vitest';
import {
  cleanMappings,
  describeLevel,
  eligibleTrees,
  mappingProblem,
  nextTreeLink,
  parseCurrencies,
  parseSyndicationLevel
} from './channelDraft';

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

describe('parseCurrencies', () => {
  it('reads blank as any currency', () => {
    expect(parseCurrencies('  ')).toEqual({ codes: [], problem: null });
  });

  it('upper cases, sorts and removes duplicates', () => {
    expect(parseCurrencies('sek, eur sek')).toEqual({ codes: ['EUR', 'SEK'], problem: null });
  });

  it('explains a bad code', () => {
    expect(parseCurrencies('SEK, euro').problem).toMatch(/EURO/);
  });
});

describe('mappings', () => {
  it('drops incomplete rows and trims field names', () => {
    expect(
      cleanMappings([
        { attribute_id: 'a', target_field: ' maker ' },
        { attribute_id: '', target_field: 'x' },
        { attribute_id: 'b', target_field: ' ' }
      ])
    ).toEqual([{ attribute_id: 'a', target_field: 'maker' }]);
  });

  it('finds an attribute or a field name used twice', () => {
    expect(mappingProblem([{ attribute_id: 'a', target_field: 'x' }])).toBeNull();
    expect(
      mappingProblem([
        { attribute_id: 'a', target_field: 'x' },
        { attribute_id: 'a', target_field: 'y' }
      ])
    ).toMatch(/only once/);
    expect(
      mappingProblem([
        { attribute_id: 'a', target_field: 'x' },
        { attribute_id: 'b', target_field: ' x' }
      ])
    ).toMatch(/x is used more than once/);
  });
});
