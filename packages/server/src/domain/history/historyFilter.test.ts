import { describe, expect, it } from 'vitest';
import type { LoggedChangeDb } from './db/historyDatabase';
import { createMatcher, sourceOf, toVersions } from './historyFilter';

const by = (source: string, token: string | null = null, actor: string | null = 'u1') => ({
  source,
  token,
  actor
});
const value = (source: string, state: string | null = 'active') => ({
  kind: 'value' as const,
  target_key: `a1||||${source}`,
  new_value: state === null ? null : { state, value: 'x' }
});

describe('sourceOf', () => {
  it('goes by the version for changes made in it directly', () => {
    expect(sourceOf(value('ui'), by('ui'))).toBe('person');
    expect(sourceOf(value('import:erp'), by('import:erp'))).toBe('import');
    expect(sourceOf(value('supplier:acme'), by('supplier:acme'))).toBe('import');
    expect(sourceOf(value('ui'), by('api-token', 't1'))).toBe('import');
    expect(sourceOf(value('rule:name'), by('rule:name'))).toBe('rule');
    expect(sourceOf(value('ui'), by('ui', null, null))).toBeNull();
    const category = { kind: 'category' as const, target_key: 'c1', new_value: {} };
    expect(sourceOf(category, by('ai:openai'))).toBe('ai');
  });

  it('tells what a rule derived from the edit that set it off', () => {
    expect(sourceOf(value('rule:name'), by('ui'))).toBe('rule');
    expect(sourceOf(value('rule:name', null), by('import:erp'))).toBe('rule');
  });

  it('counts accepted AI values as AI, also through a token or from before that was kept', () => {
    expect(sourceOf(value('ai:openai'), by('ui'))).toBe('ai');
    expect(sourceOf(value('ai:openai'), by('api-token', 't1'))).toBe('ai');
    expect(sourceOf(value('translation:deepl'), by('ui'))).toBe('ai');
  });

  it('counts setting a value aside and deciding a conflict as done by the person', () => {
    expect(sourceOf(value('ai:openai', 'rejected'), by('ui'))).toBe('person');
    expect(sourceOf(value('rule:name', 'rejected'), by('ui'))).toBe('person');
    const conflict = { ...value('import:erp'), kind: 'conflict' as const };
    expect(sourceOf(conflict, by('ui'))).toBe('person');
  });
});

describe('createMatcher', () => {
  const label = (id: string) => (id === 'a1' ? 'Brand name' : undefined);
  const matches = (field: string, change: object, kinds?: string) =>
    createMatcher({ field, field_kinds: kinds }, label)!(
      { new_value: null, ...change } as Parameters<typeof sourceOf>[0],
      by('ui')
    );

  it('is null when nothing is filtered', () => {
    expect(createMatcher({}, label)).toBeNull();
    expect(createMatcher({ field: '  ', field_kinds: 'asset' }, label)).toBeNull();
  });

  it('matches attributes by label or id, and other changes by what they are about', () => {
    expect(matches(' bRAND ', value('ui'))).toBe(true);
    expect(matches('a1', value('ui'))).toBe(true);
    expect(matches('title', value('ui'))).toBe(false);
    expect(matches('ui', value('ui'))).toBe(false);
    expect(matches('entity type', { kind: 'field', target_key: 'entity_type_id' })).toBe(true);
    expect(matches('summer', { kind: 'catalog', target_key: 'summer' })).toBe(true);
    expect(matches('gtin', { kind: 'identifier', target_key: 'gtin|42' })).toBe(true);
    expect(matches('42', { kind: 'identifier', target_key: 'gtin|42' })).toBe(false);
  });

  it('matches the kinds and record fields the caller names', () => {
    const status = { kind: 'field', target_key: 'status' };
    expect(matches('Läge', status, 'relation,field:status')).toBe(true);
    expect(matches('Läge', { kind: 'field', target_key: 'family_id' }, 'field:status')).toBe(false);
    expect(matches('Relation', { kind: 'relation', target_key: 'r1' }, 'relation')).toBe(true);
  });
});

describe('toVersions', () => {
  it('leaves out what a version of the record changed on a merged one', () => {
    const change = (sequence: number, entity_id: string) =>
      ({ ...by('ui'), sequence, entity_id }) as LoggedChangeDb;
    const versions = toVersions([change(3, 'e1'), change(3, 'e2'), change(1, 'e2')], 'e1');
    expect(
      versions.map(({ version, changes }) => [
        version.sequence,
        version.merged_record,
        changes.length
      ])
    ).toEqual([
      [3, null, 1],
      [1, 'e2', 1]
    ]);
  });
});
