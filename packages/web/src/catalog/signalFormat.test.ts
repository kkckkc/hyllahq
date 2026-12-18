import { describe, expect, it } from 'vitest';
import { signalChange } from './signalFormat';

describe('signalChange', () => {
  it('has no change for a first report or a listing status', () => {
    expect(signalChange('rating', 4, null)).toBeNull();
    expect(signalChange('listing_status', 'live', 'inactive')).toBeNull();
  });

  it('counts a higher rating as better and a higher return rate as worse', () => {
    expect(signalChange('rating', 4.5, 4)).toEqual({ delta: 0.5, better: true });
    expect(signalChange('return_rate', 0.1, 0.05)).toMatchObject({ better: false });
  });

  it('counts a lower search rank as better', () => {
    expect(signalChange('search_rank', 3, 9)).toEqual({ delta: -6, better: true });
  });

  it('is neither better nor worse when nothing moved', () => {
    expect(signalChange('rating', 4, 4)).toEqual({ delta: 0, better: null });
  });
});
