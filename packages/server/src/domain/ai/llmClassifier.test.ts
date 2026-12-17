import { describe, expect, it } from 'vitest';
import type { ClassificationRequest } from '../../plugins/aiProviders';
import {
  buildClassifyPrompt,
  llmClassifier,
  MAX_PROMPT_CATEGORIES,
  parseClassifyAnswer
} from './llmClassifier';

const request: ClassificationRequest = {
  values: { name: 'Trail runner', description: 'A light shoe for running on trails' },
  entityType: { code: 'product', label: 'Product' },
  categories: [
    { id: 'cat-shoes', path: ['Apparel', 'Shoes'] },
    { id: 'cat-running', path: ['Apparel', 'Shoes', 'Running'] },
    { id: 'cat-bags', path: ['Accessories', 'Bags'] }
  ],
  families: [
    { id: 'fam-default', code: 'default', label: 'Default' },
    { id: 'fam-footwear', code: 'footwear', label: 'Footwear' }
  ],
  current: { familyId: 'fam-default', categoryIds: ['cat-shoes'] },
  instructions: 'Prefer the most specific category'
};

describe('buildClassifyPrompt', () => {
  it('lists the choices by short key, with paths and the current classification', () => {
    const { system, prompt } = buildClassifyPrompt(request, 'Use the master taxonomy');
    expect(system).toContain('"categories"');
    expect(system).toContain('"family"');
    expect(system).toContain('Use the master taxonomy');
    expect(prompt).toContain('c2\tApparel > Shoes > Running');
    expect(prompt).toContain('f2\tfootwear\tFootwear');
    expect(prompt).toContain('The record is already in: c1');
    expect(prompt).toContain('The record is now in the family f1.');
    expect(prompt).toContain('Trail runner');
    expect(prompt).toContain('Instructions from the user: Prefer the most specific category');
    expect(prompt).not.toContain('cat-running');
  });

  it('asks only for what is offered', () => {
    const { system, prompt } = buildClassifyPrompt({ ...request, families: [] }, null);
    expect(system).not.toContain('"family"');
    expect(prompt).not.toContain('Families');
  });

  it('refuses a tree that is too large', () => {
    const categories = Array.from({ length: MAX_PROMPT_CATEGORIES + 1 }, (_, index) => ({
      id: `c${index}`,
      path: [`Category ${index}`]
    }));
    expect(() => buildClassifyPrompt({ ...request, categories }, null)).toThrow(/too many/);
  });
});

describe('parseClassifyAnswer', () => {
  it('maps keys back to ids', () => {
    const answer = parseClassifyAnswer(
      'Here you go: ```json\n{"categories":[{"id":"c2","confidence":0.92,"reason":"A running shoe"}],' +
        '"family":{"id":"f2","confidence":0.7}}\n```',
      request
    );
    expect(answer).toEqual({
      categories: [{ id: 'cat-running', confidence: 0.92, reason: 'A running shoe' }],
      family: { id: 'fam-footwear', confidence: 0.7, reason: null }
    });
  });

  it('leaves out unknown and repeated keys, clamps confidence and keeps at most three', () => {
    const answer = parseClassifyAnswer(
      JSON.stringify({
        categories: [
          { id: 'c9', confidence: 1 },
          { id: 'cat-bags', confidence: 1 },
          { id: 'c1', confidence: 1.4 },
          { id: 'c1', confidence: 0.2 },
          { id: 'c2', confidence: -1 },
          { id: 'c3', confidence: 'high' },
          { id: 'c3', confidence: 0.5 }
        ],
        family: { id: 'f7', confidence: 0.9 }
      }),
      request
    );
    expect(answer.categories).toEqual([
      { id: 'cat-shoes', confidence: 1, reason: null },
      { id: 'cat-running', confidence: 0, reason: null },
      { id: 'cat-bags', confidence: 0, reason: null }
    ]);
    expect(answer.family).toBeNull();
  });

  it('fails on an answer that is not JSON', () => {
    expect(() => parseClassifyAnswer('I cannot tell', request)).toThrow(/JSON/);
  });
});

describe('llmClassifier', () => {
  it('asks the model and keeps the prompt as input', async () => {
    const settings = {
      provider: 'openai',
      apiKey: 'key',
      baseUrl: null,
      model: 'test-model',
      temperature: null,
      systemPrompt: null
    } as unknown as Parameters<typeof llmClassifier>[0];
    const classify = llmClassifier(settings, async () =>
      JSON.stringify({ categories: [{ id: 'c3', confidence: 0.6 }], family: null })
    );
    const result = await classify(request, new AbortController().signal);
    expect(result.categories).toEqual([{ id: 'cat-bags', confidence: 0.6, reason: null }]);
    expect(result.model).toBe('test-model');
    expect(result.input).toMatchObject({ system: expect.any(String), prompt: expect.any(String) });
  });
});
