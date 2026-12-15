import { describe, expect, it } from 'vitest';
import { appliesToLocale, issueOf, mergeIssues, statusOf } from './readinessIssues';

describe('mergeIssues', () => {
  it('lists the records that share an issue once, blocking issues first', () => {
    const merged = mergeIssues([
      issueOf({ severity: 'warning', code: 'alt_text', entity_id: 'a', locale: 'en' }),
      issueOf({ severity: 'blocking', code: 'required', entity_id: 'a', attribute_id: 'gtin' }),
      issueOf({ severity: 'blocking', code: 'required', entity_id: 'b', attribute_id: 'gtin' }),
      issueOf({ severity: 'blocking', code: 'required', entity_id: 'b', attribute_id: 'gtin' })
    ]);
    expect(merged.map(issue => [issue.code, issue.entity_ids])).toEqual([
      ['required', ['a', 'b']],
      ['alt_text', ['a']]
    ]);
  });

  it('keeps issues apart that differ in locale or are separate rejections', () => {
    const rejection = (id: string) => ({
      id,
      channel: 'web',
      entity_id: 'a',
      locale: '',
      field: null,
      code: null,
      reason: 'No',
      created_at: '2026-01-01T00:00:00.000Z'
    });
    const merged = mergeIssues([
      issueOf({ severity: 'warning', code: 'fallback', entity_id: 'a', locale: 'en' }),
      issueOf({ severity: 'warning', code: 'fallback', entity_id: 'a', locale: 'sv' }),
      issueOf({
        severity: 'blocking',
        code: 'rejected',
        entity_id: 'a',
        rejection: rejection('1')
      }),
      issueOf({ severity: 'blocking', code: 'rejected', entity_id: 'a', rejection: rejection('2') })
    ]);
    expect(merged).toHaveLength(4);
  });
});

describe('statusOf', () => {
  it('is the worst of the issues', () => {
    expect(statusOf([])).toBe('ready');
    expect(statusOf([{ severity: 'warning' }])).toBe('warning');
    expect(statusOf([{ severity: 'warning' }, { severity: 'blocking' }])).toBe('blocked');
  });
});

describe('appliesToLocale', () => {
  it('counts an issue without a locale for every locale', () => {
    expect(appliesToLocale({ locale: null }, 'en')).toBe(true);
    expect(appliesToLocale({ locale: 'en' }, 'en')).toBe(true);
    expect(appliesToLocale({ locale: 'sv' }, 'en')).toBe(false);
    expect(appliesToLocale({ locale: 'sv' }, '')).toBe(true);
  });
});
