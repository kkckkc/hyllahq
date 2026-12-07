import { describe, expect, it } from 'vitest';
import { describeLevel, parseSyndicationLevel } from './channelDraft';

describe('parseSyndicationLevel', () => {
  it('reads blank as the root', () => {
    expect(parseSyndicationLevel('  ')).toEqual({ level: null, problem: null });
  });

  it('reads a whole number', () => {
    expect(parseSyndicationLevel('0')).toEqual({ level: 0, problem: null });
    expect(parseSyndicationLevel(' 2 ')).toEqual({ level: 2, problem: null });
  });

  it('explains anything else', () => {
    for (const text of ['-1', '1.5', 'two']) {
      expect(parseSyndicationLevel(text).problem).toMatch(/whole number/);
    }
  });
});

describe('describeLevel', () => {
  it('names the root and the levels', () => {
    expect(describeLevel(null)).toBe('Root');
    expect(describeLevel(2)).toBe('Level 2');
  });
});
