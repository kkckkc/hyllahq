import { describe, expect, it } from 'vitest';
import {
  fromOldRuleActions,
  hasWholeActions,
  type RuleActions,
  ruleActionsAgree,
  ruleActionsOf,
  toOldRuleActions
} from './ruleActionConversion';
import { ruleModes } from './rulesContract';

const scopes = { locales: ['en'], channels: ['*'] };
const derived: RuleActions = {
  ...scopes,
  mode: 'keep_in_sync',
  actions: [{ kind: 'derive', attribute_id: 'a', template: '{b}' }]
};
const oldDerived = {
  target: { attribute_id: 'a', ...scopes },
  action: { kind: 'derive' as const, template: '{b}', mode: 'keep_in_sync' as const }
};
const preset = { kind: 'default' as const, attribute_id: 'a', value: 1 };

describe('the actions of a rule', () => {
  it('are converted both ways', () => {
    expect(fromOldRuleActions(oldDerived)).toEqual(derived);
    expect(toOldRuleActions(derived)).toEqual(oldDerived);
  });

  it('keep every mode', () => {
    for (const mode of ruleModes) {
      const rule = { ...derived, mode };
      expect(fromOldRuleActions(toOldRuleActions(rule)!)).toEqual(rule);
    }
  });

  it('have no old form when there are several', () => {
    expect(toOldRuleActions({ ...derived, actions: [...derived.actions, preset] })).toBeNull();
  });

  it('have one mode when all are defaults, which the old form does not name', () => {
    const rule: RuleActions = { ...scopes, mode: 'keep_in_sync', actions: [preset] };
    const old = toOldRuleActions(rule)!;
    expect(old.action).toEqual({ kind: 'default', value: 1 });
    expect(ruleActionsAgree({ ...rule, ...old })).toBe(true);
    expect(ruleActionsOf(rule).mode).toBe('fill_empty');
    const both = { ...rule, actions: [preset, ...derived.actions] };
    expect(ruleActionsOf(both).mode).toBe('keep_in_sync');
  });

  it('may be given in both forms when they do the same', () => {
    expect(ruleActionsAgree({ ...derived, ...oldDerived })).toBe(true);
    const other = { ...oldDerived, action: { ...oldDerived.action, template: '{c}' } };
    expect(ruleActionsAgree({ ...derived, ...other })).toBe(false);
  });

  it('need all of a form', () => {
    expect(hasWholeActions(derived)).toBe(true);
    expect(hasWholeActions(oldDerived)).toBe(true);
    expect(hasWholeActions({ ...oldDerived, locales: ['en'] })).toBe(false);
    expect(hasWholeActions({ target: oldDerived.target })).toBe(false);
    expect(hasWholeActions({})).toBe(false);
  });
});
