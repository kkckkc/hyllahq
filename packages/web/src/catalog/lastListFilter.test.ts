import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastListFilterKey, readListFilter, rememberListFilter } from './lastListFilter';

const stubStorage = (stored: Record<string, string> = {}) =>
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value;
    }
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the filter of the last record list', () => {
  it('is remembered per workspace, the latest one', () => {
    const record_filter: RecordFilter = {
      match: 'any',
      conditions: [{ field: 'text', text: 'jacket' }]
    };
    stubStorage();
    expect(readListFilter('a')).toBeNull();
    rememberListFilter('a', {
      entityTypeId: 'product',
      record_filter: { match: 'all', conditions: [] }
    });
    rememberListFilter('a', { entityTypeId: 'brand', record_filter });
    expect(readListFilter('a')).toEqual({ entityTypeId: 'brand', record_filter });
    expect(readListFilter('b')).toBeNull();
  });

  it('is read as conditions when it was stored before there were any', () => {
    stubStorage({
      [lastListFilterKey('a')]: '{"entityTypeId":"product","filter":{"status":"active"}}'
    });
    expect(readListFilter('a')).toEqual({
      entityTypeId: 'product',
      record_filter: {
        match: 'all',
        conditions: [{ field: 'status', op: 'any_of', values: ['active'] }]
      }
    });
  });

  it('is none when something broken is stored', () => {
    for (const broken of [
      '{',
      '1',
      '{"entityTypeId":"product"}',
      '{"entityTypeId":1,"filter":{}}',
      '{"entityTypeId":"product","filter":{"status":"gone"}}'
    ]) {
      stubStorage({ [lastListFilterKey('a')]: broken });
      expect(readListFilter('a')).toBeNull();
    }
  });

  it('is none when the storage is off limits', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse });
    rememberListFilter('a', {
      entityTypeId: 'product',
      record_filter: { match: 'all', conditions: [] }
    });
    expect(readListFilter('a')).toBeNull();
  });
});
