import { describe, expect, it } from 'vitest';
import { ruleInputSchema } from './rulesContract';

const filled = {
  match: 'all',
  conditions: [{ field: 'attribute', attribute_id: 'a', op: 'is_not_empty' }]
};
const check = { requirement: filled, severity: 'warning', message: ' Fill it in ' };
const base = { name: 'Rule', status: 'active', record_filter: { match: 'all', conditions: [] } };
const judged = { ...base, locales: ['*'], channels: ['web'], check };
const writes = {
  ...base,
  locales: ['*'],
  channels: ['*'],
  mode: 'fill_empty',
  actions: [{ kind: 'default', attribute_id: 'a', value: 'x' }]
};

const accepts = (rule: object) => ruleInputSchema.safeParse(rule).success;

describe('the input of a rule', () => {
  it('is either actions or a check', () => {
    expect(accepts(writes)).toBe(true);
    expect(accepts({ ...writes, check: null })).toBe(true);
    expect(accepts(judged)).toBe(true);
    expect(accepts({ ...judged, mode: 'fill_empty', actions: [] })).toBe(true);
    expect(accepts({ ...writes, channels: ['web'], check })).toBe(false);
    expect(accepts({ ...writes, actions: [] })).toBe(false);
    expect(accepts(base)).toBe(false);
  });

  it('says where a check is judged, and for which channels', () => {
    const { locales, channels, ...rest } = judged;
    expect(accepts({ ...rest, channels })).toBe(false);
    expect(accepts({ ...rest, locales })).toBe(false);
    expect(accepts({ ...judged, channels: ['*'] })).toBe(false);
  });

  it('has something a check requires, and something it says', () => {
    const nothing = { match: 'all', conditions: [] };
    expect(accepts({ ...judged, check: { ...check, requirement: nothing } })).toBe(false);
    expect(accepts({ ...judged, check: { ...check, message: ' ' } })).toBe(false);
    expect(accepts({ ...judged, check: { ...check, message: 'x'.repeat(501) } })).toBe(false);
    expect(ruleInputSchema.parse(judged).check?.message).toBe('Fill it in');
  });
});
