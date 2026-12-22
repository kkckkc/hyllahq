import { describe, expect, it, vi } from 'vitest';
import type { ModelSettings } from '../../ai/aiModel';
import { rankReplacementsWithAi } from './aiReplacements';

const settings: ModelSettings = {
  provider: 'openai',
  apiKey: 'test',
  baseUrl: null,
  guarded: false,
  model: 'test-model',
  temperature: null,
  systemPrompt: null
};
const candidates = ['Torches', 'Flashlight accessories', 'Lights', 'Lanterns'].map(
  (label, index) => ({
    id: String(index),
    path: [label],
    score: 0
  })
);
const rank = (answer: string) =>
  rankReplacementsWithAi(
    settings,
    vi.fn(async () => answer),
    ['Flashlights'],
    candidates,
    AbortSignal.timeout(1000)
  );

describe('AI replacement ranking', () => {
  it('keeps the model order, rejects unknown keys and duplicates, and limits the answer', async () => {
    expect(await rank('{"categories":["unknown","c3","c3",null,"c1","c2","c4"]}')).toEqual([
      '2',
      '0',
      '1'
    ]);
  });
  it('allows the model to find no replacement', async () => {
    expect(await rank('{"categories":[]}')).toEqual([]);
  });
  it('rejects malformed or unexpected answers', async () => {
    await expect(rank('not JSON')).rejects.toThrow();
    await expect(rank('{"categories":"c1"}')).rejects.toThrow();
  });
});
