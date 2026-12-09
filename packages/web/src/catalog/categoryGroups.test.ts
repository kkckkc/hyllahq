import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { describe, expect, it } from 'vitest';
import { assignableCategories, categoryPath, groupCategories } from './categoryGroups';

const category = (id: string, tree_code: string, parent_id: string | null, label = id): Category =>
  ({ id, tree_code, parent_id, code: id, label, sort_order: 0 }) as Category;
const tree = (code: string, label = code): CategoryTree =>
  ({ code, label, kind: 'master', catalog_code: null }) as CategoryTree;

const apparel = category('apparel', 'master', null, 'Apparel');
const shirts = category('shirts', 'master', 'apparel', 'Shirts');
const sale = category('sale', 'web', null, 'Sale');
const all = [apparel, shirts, sale];
const trees = [tree('master', 'Master'), tree('web', 'Web')];

describe('categoryPath', () => {
  it('joins the labels from the root', () => {
    expect(categoryPath(shirts, all)).toBe('Apparel › Shirts');
    expect(categoryPath(apparel, all)).toBe('Apparel');
  });

  it('stops at a missing parent and survives a cycle', () => {
    expect(categoryPath(category('x', 'master', 'gone', 'X'), all)).toBe('X');
    const a = category('a', 'master', 'b', 'A');
    const b = category('b', 'master', 'a', 'B');
    expect(categoryPath(a, [a, b])).toBe('B › A');
  });
});

describe('groupCategories', () => {
  it('groups by tree in tree order and omits empty trees', () => {
    const groups = groupCategories([sale, shirts], trees, all);
    expect(groups.map(group => group.tree.code)).toEqual(['master', 'web']);
    expect(groups[0]?.categories[0]?.path).toBe('Apparel › Shirts');
    expect(groupCategories([sale], trees, all).map(group => group.tree.code)).toEqual(['web']);
  });

  it('splits each path into a prefix and the category itself', () => {
    const [group] = groupCategories([shirts, apparel], trees, all);
    expect(group?.categories.map(item => [item.prefix, item.leaf])).toEqual([
      ['', 'Apparel'],
      ['Apparel › ', 'Shirts']
    ]);
  });

  it('gives each tree its own colour by its place in the list', () => {
    const [master, web] = groupCategories([shirts, sale], trees, all);
    expect(master?.colour).not.toBe(web?.colour);
  });
});

describe('assignableCategories', () => {
  it('leaves out the assigned ones and orders by tree, then path', () => {
    expect(
      assignableCategories([shirts], trees, all).map(option => [
        option.id,
        option.tree,
        option.path
      ])
    ).toEqual([
      ['apparel', 'Master', 'Apparel'],
      ['sale', 'Web', 'Sale']
    ]);
  });
});
