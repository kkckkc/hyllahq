import { describe, expect, it } from 'vitest';
import { completenessScore } from './completeness';

describe('completenessScore', () => {
  it('is the filled share of the required values, rounded down', () => {
    expect(completenessScore(4, 3)).toBe(75);
    expect(completenessScore(3, 2)).toBe(66);
    expect(completenessScore(2, 0)).toBe(0);
  });

  it('treats nothing required as complete', () => {
    expect(completenessScore(0, 0)).toBe(100);
  });

  it('never exceeds 100', () => {
    expect(completenessScore(2, 5)).toBe(100);
  });
});
