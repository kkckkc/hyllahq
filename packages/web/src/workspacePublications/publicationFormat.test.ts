import type { PublicationVersion } from '@hyllahq/api-types/workspacePublicationsContract';
import { describe, expect, it } from 'vitest';
import { canAddTo, mappingsToSave, versionToApply, withSelection } from './publicationFormat';

const version = (
  number: number,
  status: PublicationVersion['status'],
  apply: Partial<PublicationVersion['apply']> = {}
): PublicationVersion => ({
  number,
  created_at: '2026-01-01T00:00:00.000Z',
  status,
  error: null,
  selected_records: 1,
  referenced_records: 0,
  asset_count: 0,
  notes: [],
  apply: {
    status: null,
    applied_at: null,
    error: null,
    failed_records: 0,
    run_id: null,
    ...apply
  }
});

describe('versionToApply', () => {
  it('is the newest ready version', () => {
    const versions = [version(3, 'capturing'), version(2, 'ready'), version(1, 'ready')];
    expect(versionToApply(versions)?.number).toBe(2);
    expect(versionToApply([version(1, 'failed')])).toBeUndefined();
  });

  it('is offered again after errors, but not while it is applied or done', () => {
    expect(versionToApply([version(1, 'ready', { status: 'running' })])).toBeUndefined();
    expect(versionToApply([version(1, 'ready', { status: 'done' })])).toBeUndefined();
    expect(
      versionToApply([version(1, 'ready', { status: 'done', failed_records: 2 })])?.number
    ).toBe(1);
    expect(versionToApply([version(1, 'ready', { status: 'failed' })])?.number).toBe(1);
  });
});

describe('withSelection', () => {
  const products = { entity_type_id: 'product', ids: ['a', 'b'] };
  const brands = { entity_type_id: 'brand', ids: ['x'] };
  const chosen = { entity_type_id: 'product', ids: ['b', 'c'] };

  it('adds to or replaces the records of the type only', () => {
    expect(withSelection([products, brands], chosen, 'add')).toEqual([
      brands,
      { entity_type_id: 'product', ids: ['a', 'b', 'c'] }
    ]);
    expect(withSelection([products, brands], chosen, 'replace')).toEqual([brands, chosen]);
  });

  it('cannot add to or with a filter', () => {
    const filtered = { entity_type_id: 'product', filter: {} };
    expect(canAddTo([products], chosen)).toBe(true);
    expect(canAddTo([brands], filtered)).toBe(true);
    expect(canAddTo([filtered], chosen)).toBe(false);
    expect(canAddTo([products], filtered)).toBe(false);
    const followed = { entity_type_id: 'product', view_id: 'v' };
    expect(canAddTo([products], followed)).toBe(false);
    expect(canAddTo([followed], chosen)).toBe(false);
    expect(withSelection([products, brands], followed, 'replace')).toEqual([brands, followed]);
  });
});

describe('mappingsToSave', () => {
  const codes = (...list: string[]) => list.map(code => ({ code }));

  it('keeps earlier choices for what is not offered now, while their target is free', () => {
    const chosen = new Map([
      ['old', 'a'],
      ['kept', 'c'],
      ['web', 'a'],
      ['app', ''],
      ['gone', 'deleted']
    ]);
    expect(mappingsToSave(codes('web', 'app'), chosen, codes('a', 'b', 'c'))).toEqual([
      { source: 'web', target: 'a' },
      { source: 'kept', target: 'c' }
    ]);
  });
});
