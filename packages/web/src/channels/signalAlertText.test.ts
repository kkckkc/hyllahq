import { describe, expect, it } from 'vitest';
import { describeCondition } from './signalAlertText';

describe('describeCondition', () => {
  it('words an absolute threshold and listing statuses', () => {
    expect(describeCondition('rating', { type: 'threshold', value: 4 })).toBe('Below 4.0');
    expect(describeCondition('return_rate', { type: 'threshold', value: 0.1 })).toBe('Above 10%');
    expect(
      describeCondition('listing_status', { type: 'statuses', statuses: ['suppressed'] })
    ).toBe('Listing is Suppressed');
  });

  it('words a percentage by what is worse for the signal', () => {
    const condition = { type: 'drop_percent' as const, percent: 20 };
    expect(describeCondition('rating', condition)).toBe('Drops by 20%');
    expect(describeCondition('return_rate', condition)).toBe('Rises by 20%');
    expect(describeCondition('search_rank', condition)).toBe('Worsens by 20%');
  });

  it('words a fall in places', () => {
    expect(describeCondition('search_rank', { type: 'drop_places', places: 1 })).toBe(
      'Falls 1 place'
    );
    expect(describeCondition('search_rank', { type: 'drop_places', places: 5 })).toBe(
      'Falls 5 places'
    );
  });
});
