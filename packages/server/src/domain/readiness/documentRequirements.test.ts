import { describe, expect, it } from 'vitest';
import { type DocumentEntry, documentStatus, requiredDocumentRoles } from './documentRequirements';

const entry = (overrides: Partial<DocumentEntry> = {}): DocumentEntry => ({
  role_code: 'certificate',
  kind: 'document',
  expires_at: null,
  expired: false,
  held_back: false,
  ...overrides
});

const today = '2026-06-01';

describe('documentStatus', () => {
  it('is missing without a document in the role', () => {
    expect(documentStatus([], 'certificate', today)).toEqual({ status: 'missing', expires: null });
    expect(documentStatus([entry({ role_code: 'test_report' })], 'certificate', today).status).toBe(
      'missing'
    );
    expect(documentStatus([entry({ kind: 'image' })], 'certificate', today).status).toBe('missing');
  });

  it('is missing when the document is held back for another reason', () => {
    expect(documentStatus([entry({ held_back: true })], 'certificate', today).status).toBe(
      'missing'
    );
  });

  it('is expired when every document is past its last day', () => {
    const expired = [
      entry({ expired: true, expires_at: '2026-01-01' }),
      entry({ expired: true, expires_at: '2026-03-01' })
    ];
    expect(documentStatus(expired, 'certificate', today)).toEqual({
      status: 'expired',
      expires: '2026-03-01'
    });
  });

  it('is satisfied by a valid document next to an expired one', () => {
    const entries = [entry({ expired: true, expires_at: '2026-01-01' }), entry()];
    expect(documentStatus(entries, 'certificate', today).status).toBe('ok');
  });

  it('expires soon when every valid document ends within 30 days', () => {
    expect(documentStatus([entry({ expires_at: '2026-06-30' })], 'certificate', today)).toEqual({
      status: 'expiring',
      expires: '2026-06-30'
    });
    expect(
      documentStatus(
        [entry({ expires_at: '2026-06-10' }), entry({ expires_at: '2026-07-20' })],
        'certificate',
        today
      ).status
    ).toBe('ok');
    expect(documentStatus([entry({ expires_at: '2026-07-02' })], 'certificate', today).status).toBe(
      'ok'
    );
  });
});

describe('requiredDocumentRoles', () => {
  const rows = [
    {
      workspace_id: 'w',
      owner_kind: 'entity_type' as const,
      owner_id: 't',
      channel: 'web',
      role_code: 'certificate'
    },
    {
      workspace_id: 'w',
      owner_kind: 'family' as const,
      owner_id: 'f',
      channel: 'web',
      role_code: 'test_report'
    },
    {
      workspace_id: 'w',
      owner_kind: 'family' as const,
      owner_id: 'f',
      channel: 'shop',
      role_code: 'safety'
    },
    {
      workspace_id: 'w',
      owner_kind: 'family' as const,
      owner_id: 'other',
      channel: 'web',
      role_code: 'x'
    }
  ];

  it('combines the type and the family for one channel', () => {
    expect(requiredDocumentRoles(rows, { entity_type_id: 't', family_id: 'f' }, 'web')).toEqual([
      'certificate',
      'test_report'
    ]);
  });
});
