import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import { describe, expect, it } from 'vitest';
import { isInProblem } from './signalAlerts';

describe('isInProblem', () => {
  it('is a value below the threshold, except where higher is worse', () => {
    expect(isInProblem('rating', { type: 'threshold', value: 4 }, 3.9)).toBe(true);
    expect(isInProblem('rating', { type: 'threshold', value: 4 }, 4)).toBe(false);
    expect(isInProblem('search_rank', { type: 'threshold', value: 10 }, 11)).toBe(true);
    expect(isInProblem('return_rate', { type: 'threshold', value: 0.1 }, 0.05)).toBe(false);
  });

  it('is a listing status among those named', () => {
    const condition: SignalAlertCondition = { type: 'statuses', statuses: ['suppressed'] };
    expect(isInProblem('listing_status', condition, 'suppressed')).toBe(true);
    expect(isInProblem('listing_status', condition, 'live')).toBe(false);
  });

  it('is a drop by a percentage of the reference or more', () => {
    const condition: SignalAlertCondition = { type: 'drop_percent', percent: 10 };
    expect(isInProblem('content_score', condition, 80, 100)).toBe(true);
    expect(isInProblem('content_score', condition, 91, 100)).toBe(false);
    expect(isInProblem('content_score', condition, 120, 100)).toBe(false);
    // Exactly the limit, which decimals do not quite add up to
    expect(isInProblem('rating', condition, 3.6, 4)).toBe(true);
    expect(isInProblem('return_rate', condition, 0.12, 0.1)).toBe(true);
    expect(isInProblem('return_rate', condition, 0.05, 0.1)).toBe(false);
  });

  it('is a fall of so many places or more', () => {
    const condition: SignalAlertCondition = { type: 'drop_places', places: 5 };
    expect(isInProblem('search_rank', condition, 8, 3)).toBe(true);
    expect(isInProblem('search_rank', condition, 7, 3)).toBe(false);
    expect(isInProblem('search_rank', condition, 1, 9)).toBe(false);
  });

  it('is no change without a reference, and any worsening from zero', () => {
    const condition: SignalAlertCondition = { type: 'drop_percent', percent: 10 };
    expect(isInProblem('rating', condition, 1)).toBe(false);
    expect(isInProblem('return_rate', condition, 0.01, 0)).toBe(true);
    expect(isInProblem('return_rate', condition, 0, 0)).toBe(false);
    expect(isInProblem('review_count', condition, 0, 0)).toBe(false);
  });
});
