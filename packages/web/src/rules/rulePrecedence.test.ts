import { DEFAULT_SOURCES } from '@hyllahq/api-types/attributeOwnership';
import { describe, expect, it } from 'vitest';
import { precedenceNotes } from './rulePrecedence';

const written = (sources: readonly string[], isDefault = false) => [
  { attribute: { id: 'a', sources: [...sources] }, isDefault }
];
const kinds = (...args: Parameters<typeof precedenceNotes>) =>
  precedenceNotes(...args).map(({ kind, sources }) => [kind, ...sources]);

describe('what precedence keeps a rule from', () => {
  it('is everything when the attribute does not list it', () => {
    for (const mode of ['fill_once', 'fill_empty', 'overwrite', 'keep_in_sync'] as const) {
      expect(kinds('r', mode, written(['ui', 'rule:other']))).toEqual([['not_allowed']]);
    }
    expect(kinds('r', 'fill_empty', written(['ui'], true))).toEqual([['not_allowed']]);
  });

  it('names the sources above the rule where they matter', () => {
    expect(kinds('r', 'keep_in_sync', written(DEFAULT_SOURCES))).toEqual([['outranked', 'ui']]);
    expect(kinds('r', 'overwrite', written(['ui', 'import:*', 'rule:r']))).toEqual([
      ['until_next_run', 'ui', 'import:*']
    ]);
  });

  it('is nothing for a rule that gives way or ranks first', () => {
    expect(kinds('r', 'fill_empty', written(DEFAULT_SOURCES))).toEqual([]);
    expect(kinds('r', 'fill_once', written(DEFAULT_SOURCES))).toEqual([]);
    expect(kinds('r', 'overwrite', written(DEFAULT_SOURCES, true))).toEqual([]);
    expect(kinds('r', 'overwrite', written(['rule:*', '*']))).toEqual([]);
  });
});
