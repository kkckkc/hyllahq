import { describe, expect, it } from 'vitest';
import type { CategoryDb, TaxonomyUpdateDb } from '../db/categoriesDatabase';
import { matchChangeList, readChangeList } from './changeList';
import { diffTaxonomy } from './diffTaxonomy';

/** Imports versions of `id:parent:label` rows, as `importTaxonomy` keeps them. */
const history = (...versions: string[][]) => {
  const categories = new Map<string, CategoryDb>();
  const updates: TaxonomyUpdateDb[] = [];
  const indexed = () =>
    [...categories.values()]
      .filter(category => category.retired_at === null)
      .map(({ id, external_id, parent_id, label }) => ({
        id,
        externalId: external_id!,
        parentId: parent_id,
        label
      }));
  versions.forEach((rows, number) => {
    const now = new Date(Date.UTC(2026, 0, number + 1));
    const before = indexed();
    const kept = new Set<string>();
    for (const row of rows) {
      const [external, parent, label] = row.split(':') as [string, string, string];
      const id = `c${external}`;
      kept.add(id);
      categories.set(id, {
        workspace_id: 'w',
        id,
        tree_code: 'google',
        parent_id: parent === '' ? null : `c${parent}`,
        code: id,
        label,
        sort_order: 0,
        external_id: external,
        retired_at: null,
        rule: null,
        created_at: categories.get(id)?.created_at ?? now
      });
    }
    for (const category of categories.values()) {
      if (!kept.has(category.id)) category.retired_at ??= now;
    }
    if (number === 0) return;
    updates.push({
      workspace_id: 'w',
      id: `u${number}`,
      tree_code: 'google',
      from_version: String(number),
      to_version: String(number + 1),
      changes: diffTaxonomy(before, indexed()),
      change_list: null,
      kept: [],
      created_at: now
    });
  });
  return { updates, categories: [...categories.values()] };
};

const match = (list: string[], versions: string[][], at = 0) => {
  const { updates, categories } = history(...versions);
  const rows = readChangeList([
    ['old_id', 'new_id'],
    ...list.map(row => row.split('>').map(cell => cell.trim()))
  ]);
  const { changes, problems } = matchChangeList(rows, updates[at]!, updates, categories);
  return {
    changes: changes.map(change => [
      `${change.exact ? 'exact' : 'likely'} ${change.kind}`,
      change.before.map(ref => ref.external_id).join(),
      change.after.map(ref => ref.external_id).join()
    ]),
    problems: problems.map(({ row, old_id, new_id, reason }) => [row, old_id, new_id, reason])
  };
};

describe('readChangeList', () => {
  it('finds the columns, several ids in a cell and the rows of the file', () => {
    expect(
      readChangeList([
        ['Name', 'NEW_ID', ' old_id '],
        ['x', '2 | 3;4,5', '1'],
        ['', '', ''],
        ['y', '', '6']
      ])
    ).toEqual([
      { row: 2, oldId: '1', newIds: ['2', '3', '4', '5'] },
      { row: 4, oldId: '6', newIds: [] }
    ]);
  });

  it('refuses a file without the columns', () => {
    expect(() => readChangeList([['old_id', 'to']])).toThrow(/no column 'new_id'/);
    expect(() => readChangeList([])).toThrow(/'old_id', 'new_id'/);
  });
});

describe('matchChangeList', () => {
  const v1 = ['1::Alpha', '2::Beta', '3::Gamma', '4::Delta'];

  it('states splits, merges and replacements', () => {
    const v2 = ['4::Delta', '5::Epsilon', '6::Zeta', '7::Eta'];
    expect(match(['1 > 5', '1 > 6', '2 > 7', '3 > 7'], [v1, v2])).toEqual({
      changes: [
        ['exact split', '1', '5,6'],
        ['exact merged', '2,3', '7']
      ],
      problems: []
    });
    expect(match(['1 > 5', '2 > 4'], [v1, v2]).changes).toEqual([
      ['exact replaced', '1', '5'],
      ['exact merged', '2', '4'],
      ['likely removed', '3', ''],
      ['likely added', '', '6'],
      ['likely added', '', '7']
    ]);
  });

  it('keeps every old category in one change when splits and merges overlap', () => {
    expect(
      match(['1 > 5|6', '2 > 5', '3 > 5'], [v1, ['4::Delta', '5::E', '6::Z']]).changes
    ).toEqual([
      ['exact split', '1', '5,6'],
      ['exact merged', '2,3', '5']
    ]);
  });

  const jackets = [
    ['1::Outerwear', '2:1:Coats & Jackets'],
    ['1::Outerwear', '2:1:Coats & Jackets', '3:1:Rain Jackets', '4:1:Insulated Jackets']
  ];

  it('drops an inferred split of a category that is listed as itself', () => {
    expect(match([], jackets).changes).toEqual([['likely split', '2', '2,3,4']]);
    expect(match(['2 > 2'], jackets).changes).toEqual([
      ['likely added', '', '3'],
      ['likely added', '', '4']
    ]);
    expect(match(['2 > 2|3'], jackets).changes).toEqual([
      ['exact split', '2', '2,3'],
      ['likely added', '', '4']
    ]);
  });

  it('drops an inferred merge that is left with one category', () => {
    const lamps = [
      ['1::Tools', '2:1:Headlamps', '3:1:Flashlight Headlamps'],
      ['1::Tools', '4:1:Flashlights & Headlamps', '5:1:Torches']
    ];
    expect(match([], lamps).changes[0]).toEqual(['likely merged', '2,3', '4']);
    expect(match(['2 > 5'], lamps).changes).toEqual([
      ['exact replaced', '2', '5'],
      ['likely removed', '3', ''],
      ['likely added', '', '4']
    ]);
  });

  it('reports rows that do not match, and leaves their category as inferred', () => {
    const v2 = ['4::Delta', '5::Epsilon', '6::Zeta'];
    expect(match(['1 > 5', '1 > 99', '5 > 6', '2 >', '> 6', '3 > 6'], [v1, v2])).toEqual({
      changes: [
        ['exact replaced', '3', '6'],
        ['likely removed', '1', ''],
        ['likely removed', '2', ''],
        ['likely added', '', '5']
      ],
      problems: [
        [3, '1', '99', 'unknown_new_id'],
        [4, '5', '6', 'unknown_old_id'],
        [5, '2', '', 'missing_id'],
        [6, '', '6', 'missing_id']
      ]
    });
  });

  it('matches an update by its own versions when newer ones have come', () => {
    const versions = [
      ['1::Alpha', '9::Omega'],
      ['5::Epsilon', '9::Omega'],
      ['7::Eta', '9::Omega'],
      ['8::Theta', '9::Omega']
    ];
    expect(match(['1 > 5', '5 > 7', '1 > 8'], versions, 0).problems).toEqual([
      [3, '5', '7', 'unknown_old_id'],
      [4, '1', '8', 'unknown_new_id']
    ]);
    expect(match(['5 > 7', '1 > 7'], versions, 1)).toEqual({
      changes: [['exact replaced', '5', '7']],
      problems: [[3, '1', '7', 'unknown_old_id']]
    });
  });
});
