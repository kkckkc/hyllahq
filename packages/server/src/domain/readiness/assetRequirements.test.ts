import { describe, expect, it } from 'vitest';
import type { AssetRequirementDb } from '../requirements/db/requirementsDatabase';
import { type AssetEntry, assetEntriesOf, assetStatus, requiredAssets } from './assetRequirements';

let count = 0;
const entry = (overrides: Partial<AssetEntry> = {}): AssetEntry => ({
  asset_id: `asset-${count++}`,
  role_code: 'certificate',
  kind: 'document',
  expires_at: null,
  expired: false,
  held_back: false,
  ...overrides
});

const today = '2026-06-01';
const statusOf = (entries: AssetEntry[], min_count = 1) =>
  assetStatus(entries, { role_code: 'certificate', kind: 'document', min_count }, today);

describe('assetStatus', () => {
  it('is missing without an asset of the kind in the role', () => {
    expect(statusOf([])).toEqual({ status: 'missing', expires: null, found: 0 });
    expect(statusOf([entry({ role_code: 'test_report' })]).status).toBe('missing');
    expect(statusOf([entry({ kind: 'image' })]).status).toBe('missing');
  });

  it('is missing when the asset is held back for another reason', () => {
    expect(statusOf([entry({ held_back: true })]).status).toBe('missing');
  });

  it('is expired when every asset is past its last day', () => {
    const expired = [
      entry({ expired: true, expires_at: '2026-01-01' }),
      entry({ expired: true, expires_at: '2026-03-01' })
    ];
    expect(statusOf(expired)).toEqual({ status: 'expired', expires: '2026-03-01', found: 0 });
  });

  it('is satisfied by a valid asset next to an expired one', () => {
    expect(statusOf([entry({ expired: true, expires_at: '2026-01-01' }), entry()]).status).toBe(
      'ok'
    );
  });

  it('expires soon when every valid asset ends within 30 days', () => {
    expect(statusOf([entry({ expires_at: '2026-06-30' })])).toEqual({
      status: 'expiring',
      expires: '2026-06-30',
      found: 1
    });
    expect(
      statusOf([entry({ expires_at: '2026-06-10' }), entry({ expires_at: '2026-07-20' })]).status
    ).toBe('ok');
    expect(statusOf([entry({ expires_at: '2026-07-02' })]).status).toBe('ok');
  });

  it('counts different assets towards the minimum', () => {
    expect(statusOf([entry({ asset_id: 'a' }), entry({ asset_id: 'a' })], 2)).toEqual({
      status: 'missing',
      expires: null,
      found: 1
    });
    expect(statusOf([entry(), entry()], 2).status).toBe('ok');
  });

  it('is expired only when the expired ones would have been enough', () => {
    const one = entry({ expired: true, expires_at: '2026-05-01' });
    expect(statusOf([entry(), one], 2)).toEqual({
      status: 'expired',
      expires: '2026-05-01',
      found: 1
    });
    expect(statusOf([entry(), one], 3)).toEqual({ status: 'missing', expires: null, found: 1 });
  });

  it('expires on the first day that leaves too few', () => {
    const entries = [
      entry(),
      entry({ expires_at: '2026-06-10' }),
      entry({ expires_at: '2026-06-20' })
    ];
    expect(statusOf(entries, 2)).toMatchObject({ status: 'expiring', expires: '2026-06-20' });
    expect(statusOf(entries, 3)).toMatchObject({ status: 'expiring', expires: '2026-06-10' });
    expect(statusOf(entries, 1).status).toBe('ok');
  });
});

describe('assetEntriesOf', () => {
  it('counts an image that only waits for its renditions', () => {
    const delivered = (reason: string | null) =>
      ({
        asset: { id: 'a', kind: 'image', expires_at: null },
        link: { role_code: 'gallery' },
        reason
      }) as Parameters<typeof assetEntriesOf>[0][number];
    expect(
      assetEntriesOf([null, 'rendition_pending', 'hidden', 'rights_expired'].map(delivered)).map(
        ({ expired, held_back }) => ({ expired, held_back })
      )
    ).toEqual([
      { expired: false, held_back: false },
      { expired: false, held_back: false },
      { expired: false, held_back: true },
      { expired: true, held_back: false }
    ]);
  });
});

describe('requiredAssets', () => {
  const row = (
    owner_kind: AssetRequirementDb['owner_kind'],
    owner_id: string,
    channel: string,
    role_code: string
  ): AssetRequirementDb => ({
    workspace_id: 'w',
    owner_kind,
    owner_id,
    channel,
    role_code,
    kind: 'document',
    min_count: 1,
    blocking: true
  });
  const rows = [
    row('entity_type', 't', 'web', 'certificate'),
    row('family', 'f', 'web', 'test_report'),
    row('family', 'f', 'shop', 'safety'),
    row('family', 'other', 'web', 'x')
  ];

  it('combines the type and the family for one channel', () => {
    expect(
      requiredAssets(rows, { entity_type_id: 't', family_id: 'f' }, 'web').map(r => r.role_code)
    ).toEqual(['certificate', 'test_report']);
  });
});
