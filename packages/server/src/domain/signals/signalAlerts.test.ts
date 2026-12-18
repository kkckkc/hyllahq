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
});
