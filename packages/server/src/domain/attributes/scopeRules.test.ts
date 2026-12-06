import { describe, expect, it } from 'vitest';
import {
  checkDemotion,
  checkPromotion,
  checkScopeUse,
  isLocal,
  toScope,
  toScopeDb
} from './scopeRules';

const user = { entity_type_id: 't1', family_id: 'f1' };

describe('scope conversion', () => {
  it('round trips every kind', () => {
    for (const scope of [
      { kind: 'global' as const },
      { kind: 'entity_type' as const, id: 'a' },
      { kind: 'family' as const, id: 'b' },
      { kind: 'plugin' as const, id: 'dpp' }
    ]) {
      expect(toScope(toScopeDb(scope))).toEqual(scope);
    }
  });

  it('treats global and plugin items as not local', () => {
    expect(isLocal({ kind: 'global' })).toBe(false);
    expect(isLocal({ kind: 'plugin', id: 'dpp' })).toBe(false);
    expect(isLocal({ kind: 'family', id: 'f' })).toBe(true);
  });
});

describe('checkScopeUse', () => {
  it('allows global and plugin items everywhere', () => {
    expect(checkScopeUse({ kind: 'global' }, user, 'x')).toEqual({});
    expect(checkScopeUse({ kind: 'plugin', id: 'dpp' }, user, 'x')).toEqual({});
  });

  it('refuses another entity type', () => {
    expect(checkScopeUse({ kind: 'entity_type', id: 't2' }, user, 'x').error).toBeDefined();
    expect(checkScopeUse({ kind: 'entity_type', id: 't1' }, user, 'x')).toEqual({});
  });

  it('warns about another family, and about use at type level', () => {
    expect(checkScopeUse({ kind: 'family', id: 'f2' }, user, 'x').warning).toBeDefined();
    expect(
      checkScopeUse({ kind: 'family', id: 'f1' }, { ...user, family_id: null }, 'x').warning
    ).toBeDefined();
    expect(checkScopeUse({ kind: 'family', id: 'f1' }, user, 'x')).toEqual({});
  });
});

describe('checkPromotion', () => {
  it('widens in one step', () => {
    expect(
      checkPromotion({ kind: 'family', id: 'f1' }, { kind: 'entity_type', id: 't1' }, 't1')
    ).toBeNull();
    expect(checkPromotion({ kind: 'family', id: 'f1' }, { kind: 'global' }, 't1')).toBeNull();
    expect(checkPromotion({ kind: 'entity_type', id: 't1' }, { kind: 'global' }, null)).toBeNull();
  });

  it('refuses narrowing, the same breadth and the wrong type', () => {
    expect(
      checkPromotion({ kind: 'global' }, { kind: 'entity_type', id: 't1' }, null)
    ).not.toBeNull();
    expect(
      checkPromotion({ kind: 'family', id: 'f1' }, { kind: 'family', id: 'f2' }, 't1')
    ).not.toBeNull();
    expect(
      checkPromotion({ kind: 'family', id: 'f1' }, { kind: 'entity_type', id: 't2' }, 't1')
    ).not.toBeNull();
  });

  it('leaves plugin items to the plugin', () => {
    expect(checkPromotion({ kind: 'plugin', id: 'dpp' }, { kind: 'global' }, null)).not.toBeNull();
  });
});

describe('checkDemotion', () => {
  it('needs nothing outside the target scope to use the item', () => {
    const to = { kind: 'entity_type' as const, id: 't1' };
    expect(checkDemotion({ kind: 'global' }, to, [user], null)).toBeNull();
    expect(
      checkDemotion({ kind: 'global' }, to, [user, { entity_type_id: 't2', family_id: null }], null)
    ).not.toBeNull();
  });

  it('counts type level use as outside a family', () => {
    const to = { kind: 'family' as const, id: 'f1' };
    expect(checkDemotion({ kind: 'global' }, to, [user], 't1')).toBeNull();
    expect(
      checkDemotion({ kind: 'global' }, to, [{ entity_type_id: 't1', family_id: null }], 't1')
    ).not.toBeNull();
  });

  it('refuses a family of another entity type', () => {
    expect(
      checkDemotion({ kind: 'entity_type', id: 't1' }, { kind: 'family', id: 'f9' }, [], 't2')
    ).not.toBeNull();
  });
});
