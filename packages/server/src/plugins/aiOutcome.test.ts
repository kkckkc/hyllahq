import { describe, expect, it } from 'vitest';
import { checkClassification, checkTags, classifyResultSchema, usageSchema } from './aiOutcome';

describe('checkClassification', () => {
  const request = {
    categories: [{ id: 'c1', path: ['A'] }],
    families: [{ id: 'f1', code: 'f', label: 'F' }]
  };

  it('keeps offered ids once, clamps confidence and drops the rest', () => {
    const result = classifyResultSchema.parse({
      categories: [
        { id: 'c1', confidence: 2 },
        { id: 'c1', confidence: 0.5 },
        { id: 'nope', confidence: 1 }
      ],
      family: { id: 'other', confidence: 1 },
      model: 'm'
    });
    expect(checkClassification(result, request)).toEqual({
      categories: [{ id: 'c1', confidence: 1, reason: null }],
      family: null
    });
  });
});

describe('checkTags', () => {
  it('drops tags the asset has and invalid ones, each tag once', () => {
    expect(checkTags(['red', 'red', 'tent', 7, ''], ['tent'], 10)).toEqual(['red']);
  });
});

describe('usageSchema', () => {
  it('refuses negative or fractional counts', () => {
    expect(usageSchema.safeParse({ input_tokens: -1, output_tokens: 0 }).success).toBe(false);
    expect(usageSchema.safeParse({ input_tokens: 1.5, output_tokens: 0 }).success).toBe(false);
    expect(usageSchema.safeParse({ input_tokens: 1, output_tokens: 2 }).success).toBe(true);
  });
});
