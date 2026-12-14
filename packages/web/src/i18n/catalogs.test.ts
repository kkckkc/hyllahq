import { describe, expect, it } from 'vitest';
import { en } from './en/messages';
import { sv } from './sv/messages';

/** Every message by its key, with the values and marked places it takes. */
const placeholders = (catalog: object, path = ''): [string, string[]][] =>
  Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [
          [
            `${path}${key}`,
            [...value.matchAll(/\{\{(\w+)|\[(\w+)\]/g)].map(match => match[0]).sort()
          ]
        ]
      : placeholders(value, `${path}${key}.`)
  );

describe('web messages', () => {
  it('take the same values in every language', () => {
    expect(Object.fromEntries(placeholders(sv))).toEqual(Object.fromEntries(placeholders(en)));
  });
});
