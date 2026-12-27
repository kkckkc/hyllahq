import { describe, expect, it } from 'vitest';
import { limitDraft, limitOf } from './templateLimitDraft';

describe('limitOf', () => {
  it('reads back what is saved, and nothing for a blank', () => {
    expect(limitOf(limitDraft({ max: 250, unit: 'bytes' }))).toEqual({
      limit: { max: 250, unit: 'bytes' }
    });
    expect(limitOf(limitDraft(undefined))).toEqual({});
  });

  it('refuses what is not a length', () => {
    for (const max of ['0', '-1', '2.5', 'x', '100001']) {
      expect(limitOf({ max, unit: 'characters' })).toBeNull();
    }
  });
});
