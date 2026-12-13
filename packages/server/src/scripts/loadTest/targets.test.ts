import { describe, expect, it } from 'vitest';
import { meetsTarget, percentile } from './targets';

describe('percentile', () => {
  it('takes the nearest rank without changing the times', () => {
    const times = [50, 10, 40, 20, 30];
    expect(percentile(times, 50)).toBe(30);
    expect(percentile(times, 95)).toBe(50);
    expect(times).toEqual([50, 10, 40, 20, 30]);
  });

  it('is the only time of a single sample', () => {
    expect(percentile([7], 95)).toBe(7);
  });

  it('refuses no samples', () => {
    expect(() => percentile([], 95)).toThrow();
  });
});

describe('meetsTarget', () => {
  it('wants latency at most, and throughput at least, the target', () => {
    const latency = { kind: 'latency', name: 'read', target: 'read_record', p50: 1 } as const;
    expect(meetsTarget({ ...latency, p95: 200, samples: 1 })).toBe(true);
    expect(meetsTarget({ ...latency, p95: 201, samples: 1 })).toBe(false);

    const job = { kind: 'throughput', name: 'export', target: 'export' } as const;
    expect(meetsTarget({ ...job, perSecond: 200 })).toBe(true);
    expect(meetsTarget({ ...job, perSecond: 199 })).toBe(false);
  });
});
