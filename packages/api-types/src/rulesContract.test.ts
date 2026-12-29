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

  it('is for channels or for catalogs, which only take defaults', () => {
    const forCatalogs = { ...writes, catalogs: ['germany'] };
    expect(accepts(forCatalogs)).toBe(true);
    expect(accepts({ ...writes, catalogs: [] })).toBe(true);
    expect(accepts({ ...forCatalogs, channels: ['web'] })).toBe(false);
    const actions = [{ kind: 'derive', attribute_id: 'a', template: '{b}' }];
    expect(accepts({ ...writes, actions })).toBe(true);
    expect(accepts({ ...forCatalogs, actions })).toBe(false);
    expect(accepts({ ...judged, catalogs: ['germany'] })).toBe(false);
  });

  it('has a table with at least one pair, or a default for each language', () => {
    const table = (pairs: object[]) => ({
      ...writes,
      actions: [{ kind: 'map', attribute_id: 'a', from: { attribute_id: 'b' }, pairs }]
    });
    expect(accepts(table([{ from: 'x', to: 'y' }]))).toBe(true);
    expect(accepts(table([]))).toBe(false);
    expect(accepts(table(Array.from({ length: 501 }, (_, from) => ({ from, to: 'y' }))))).toBe(
      false
    );
    const values = [{ kind: 'default', attribute_id: 'a', values: { en: 'x' } }];
    expect(accepts({ ...writes, actions: values })).toBe(true);
  });

  it('says when it runs, but not for a check, which is always up to date', () => {
    expect(accepts({ ...writes, runs: 'nightly' })).toBe(true);
    expect(accepts({ ...writes, runs: 'manual' })).toBe(true);
    expect(accepts({ ...writes, runs: 'weekly' })).toBe(false);
    expect(accepts({ ...judged, runs: 'on_change' })).toBe(true);
    expect(accepts({ ...judged, runs: 'nightly' })).toBe(false);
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
