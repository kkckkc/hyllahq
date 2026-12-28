import { describe, expect, it } from 'vitest';
import { liveRunResult, targetProblem, withoutPlace } from './liveDeliveryText';

describe('targetProblem', () => {
  const other = {
    id: 'other',
    name: 'Feeds',
    recurrence: { type: 'interval' as const, minutes: 60 },
    paused: false
  };

  it('offers targets that follow live data and are in no other live delivery', () => {
    expect(targetProblem({ follows: 'live', live_delivery: null }, undefined)).toBeNull();
    expect(targetProblem({ follows: 'live', live_delivery: other }, 'other')).toBeNull();
    expect(targetProblem({ follows: 'live', live_delivery: other }, 'this')).toBe(
      'belongs to Feeds'
    );
    expect(targetProblem({ follows: 'releases', live_delivery: null }, undefined)).toBe(
      'follows releases'
    );
    expect(targetProblem({ follows: null, live_delivery: null }, undefined)).toBe(
      'choose what it follows first'
    );
  });
});

describe('withoutPlace', () => {
  it('leaves out only where records are scored', () => {
    const status = { field: 'status' as const, op: 'any_of' as const, values: ['active' as const] };
    const ready = {
      field: 'readiness' as const,
      channel: 'web',
      locale: 'en',
      value: 'ready' as const
    };
    expect(withoutPlace({ match: 'all', conditions: [status, ready] }).conditions).toEqual([
      status,
      { ...ready, channel: '', locale: '' }
    ]);
  });
});

describe('liveRunResult', () => {
  it('tells why a run reached no target', () => {
    expect(liveRunResult({ status: 'partial', reason: null })).toBe('Sent to some targets');
    expect(liveRunResult({ status: 'failed', reason: 'no_targets' })).toBe(
      'Failed: It has no targets left'
    );
  });
});
