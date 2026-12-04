import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './jobRetry';

describe('retryDelayMs', () => {
  it('backs off up to two hours', () => {
    expect([1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([
      60_000, 300_000, 1_800_000, 7_200_000, 7_200_000
    ]);
  });
});
