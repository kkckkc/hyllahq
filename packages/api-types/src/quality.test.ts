import { describe, expect, it } from 'vitest';
import { findAttributeType } from './attributeTypes/registry';
import { countWords, plainText, qualityScore } from './quality';

describe('qualityScore', () => {
  it('weighs the criteria', () => {
    expect(
      qualityScore([
        { weight: 3, fraction: 1 },
        { weight: 1, fraction: 0 }
      ])
    ).toBe(75);
  });

  it('leaves out what could not be judged', () => {
    expect(
      qualityScore([
        { weight: 1, fraction: 0.5 },
        { weight: 5, fraction: null }
      ])
    ).toBe(50);
    expect(qualityScore([{ weight: 1, fraction: null }])).toBeNull();
    expect(qualityScore([])).toBeNull();
  });

  it('gives a full score when everything passes', () => {
    expect(qualityScore([0.1, 0.2, 0.7].map(weight => ({ weight, fraction: 1 })))).toBe(100);
  });
});

describe('plainText', () => {
  it('keeps words whole and separates blocks', () => {
    expect(plainText('<p>Wa<b>ter</b>&nbsp;proof</p><p>Fish &amp; chips&#33;</p>')).toBe(
      'Water proof\nFish & chips!'
    );
  });

  it('counts words', () => {
    expect(countWords('  one\ntwo   three ')).toBe(3);
    expect(countWords('')).toBe(0);
  });
});

describe('prose of attribute types', () => {
  it('is the text, unless it has a format', () => {
    const text = findAttributeType('text')!;
    expect(text.prose?.('Blue shirt', {})).toBe('Blue shirt');
    expect(text.prose?.('https://example.com', { format: 'url' })).toBeNull();
  });

  it('is rich text without markup', () => {
    expect(findAttributeType('rich_text')!.prose?.('<p>Soft</p>', {})).toBe('Soft');
  });
});
