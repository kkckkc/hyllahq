import { describe, expect, it } from 'vitest';
import { canPromote, isLocalScope, scopeLabel } from './scopeLabel';

describe('scopeLabel', () => {
  it('names each kind and falls back to the id', () => {
    expect(scopeLabel({ kind: 'global' })).toBe('Global');
    expect(scopeLabel({ kind: 'plugin', id: 'dpp' })).toBe('Plugin dpp');
    expect(scopeLabel({ kind: 'family', id: 'f1' }, new Map([['f1', 'Apparel']]))).toBe(
      'Family Apparel'
    );
    expect(scopeLabel({ kind: 'entity_type', id: 't1' })).toBe('Type t1');
  });

  it('treats only entity type and family scope as local and promotable', () => {
    expect(isLocalScope({ kind: 'global' })).toBe(false);
    expect(isLocalScope({ kind: 'plugin', id: 'x' })).toBe(false);
    expect(canPromote({ kind: 'family', id: 'f' })).toBe(true);
    expect(canPromote({ kind: 'plugin', id: 'x' })).toBe(false);
  });
});
