import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { describe, expect, it } from 'vitest';
import { attentionCards, channelTone, validShare } from './homeFormat';

const channel = (overrides: Partial<HomeChannel> = {}): HomeChannel => ({
  channel: 'web',
  records: 10,
  valid: 10,
  rejected: 0,
  last_delivery: null,
  ...overrides
});

describe('attentionCards', () => {
  it('adds change requests and AI proposals into one review card and leaves out empty ones', () => {
    expect(
      attentionCards({
        change_requests: 2,
        ai_proposals: 3,
        ai_classifications: 1,
        ai_tags: 0,
        conflicts: 0,
        rejected_records: 4,
        licences_expiring: 0
      })
    ).toEqual([
      { key: 'reviews', count: 6, tone: 'review' },
      { key: 'rejections', count: 4, tone: 'warn' }
    ]);
  });
});

describe('validShare', () => {
  it('rounds down, so that nearly all is never shown as all', () => {
    expect(validShare(channel({ records: 1000, valid: 999 }))).toBe(99);
    expect(validShare(channel())).toBe(100);
    expect(validShare(channel({ records: 0, valid: 0 }))).toBeNull();
  });
});

describe('channelTone', () => {
  it('is good only when every record is valid and the latest delivery did not fail', () => {
    expect(channelTone(channel())).toBe('good');
    expect(channelTone(channel({ valid: 9 }))).toBe('warn');
    const failed = { target: 'Shop', status: 'failed' as const, records: 0, finished_at: '' };
    expect(channelTone(channel({ last_delivery: failed }))).toBe('warn');
    expect(channelTone(channel({ records: 0, valid: 0 }))).toBe('idle');
  });
});
