import { describe, expect, it } from 'vitest';
import { addDays, rightsStatus } from './assetRights';

const today = '2026-12-12';

describe('rightsStatus', () => {
  it('is ok without an expiry for an owned or licensed asset', () => {
    expect(rightsStatus({ expires_at: null, licence: 'owned' }, today)).toBe('ok');
    expect(rightsStatus({ expires_at: null, licence: 'licensed' }, today)).toBe('ok');
  });

  it('is unknown when the licence is unknown and there is no expiry soon', () => {
    expect(rightsStatus({ expires_at: null, licence: 'unknown' }, today)).toBe('unknown');
    expect(rightsStatus({ expires_at: '2030-01-01', licence: 'unknown' }, today)).toBe('unknown');
  });

  it('is still usable on the day of expiry and expired the day after', () => {
    expect(rightsStatus({ expires_at: today, licence: 'owned' }, today)).toBe('expiring');
    expect(rightsStatus({ expires_at: '2026-12-11', licence: 'owned' }, today)).toBe('expired');
  });

  it('is expiring within 30 days and ok after', () => {
    expect(rightsStatus({ expires_at: '2027-01-11', licence: 'owned' }, today)).toBe('expiring');
    expect(rightsStatus({ expires_at: '2027-01-12', licence: 'owned' }, today)).toBe('ok');
  });

  it('lets an expiry take precedence over an unknown licence', () => {
    expect(rightsStatus({ expires_at: '2026-12-01', licence: 'unknown' }, today)).toBe('expired');
    expect(rightsStatus({ expires_at: '2026-12-20', licence: 'unknown' }, today)).toBe('expiring');
  });
});

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-12', 30)).toBe('2027-01-11');
  });
});
