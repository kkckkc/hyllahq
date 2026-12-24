import { describe, expect, it } from 'vitest';
import { canBeTitleAttribute, compareForTitle } from './titleAttribute';

describe('canBeTitleAttribute', () => {
  it('takes only text attributes that are not archived', () => {
    expect(canBeTitleAttribute({ type: 'text', archived: false })).toBe(true);
    expect(canBeTitleAttribute({ type: 'text', archived: true })).toBe(false);
    expect(canBeTitleAttribute({ type: 'rich_text', archived: false })).toBe(false);
  });
});

describe('compareForTitle', () => {
  const attributes = [
    { id: 'plain', key_attribute: false },
    { id: 'key', key_attribute: true },
    { id: 'chosen', key_attribute: false },
    { id: 'key2', key_attribute: true }
  ];
  const order = (chosen: string | null) =>
    [...attributes].sort(compareForTitle(chosen)).map(({ id }) => id);

  it('puts key attributes first when none is chosen', () => {
    expect(order(null)).toEqual(['key', 'key2', 'plain', 'chosen']);
  });

  it('puts the chosen attribute before key attributes', () => {
    expect(order('chosen')).toEqual(['chosen', 'key', 'key2', 'plain']);
    expect(order('key2')).toEqual(['key2', 'key', 'plain', 'chosen']);
  });
});
