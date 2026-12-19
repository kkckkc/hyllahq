import { describe, expect, it } from 'vitest';
import { matchScore, normalizeText } from './score';

describe('match score', () => {
  it('is 100 only for identical sources', () => {
    expect(matchScore('Warm jacket', 'Warm jacket')).toBe(100);
    expect(matchScore('Warm jacket', 'warm  <b>jacket</b>')).toBe(99);
  });

  it('falls with the number of changes, to nothing when the texts are too unlike', () => {
    expect(matchScore('Warm jacket', 'Warm jackets')).toBe(91);
    expect(matchScore('Warm jacket', 'Cold boots')).toBeLessThan(70);
    expect(matchScore('Tent', 'A tent for two people')).toBe(0);
  });

  it('compares long texts word by word', () => {
    const long = 'A warm and dry jacket for long days in the mountains. '.repeat(8);
    expect(matchScore(long, `${long}Now lighter.`)).toBe(97);
  });

  it('reads what a reader sees', () => {
    expect(normalizeText('<p>Fish &amp; Chips</p>\n<p>Daily</p>')).toBe('fish & chips daily');
  });
});
