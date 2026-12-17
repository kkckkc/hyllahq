import { describe, expect, it } from 'vitest';
import { buildExtractPrompt, type ExtractionRequest, parseExtractAnswer } from './llmExtractor';
import { buildTagPrompt, parseTagAnswer } from './llmTagger';

const request: ExtractionRequest = {
  attributes: [
    {
      code: 'weight',
      label: 'Weight',
      description: '',
      type: 'measurement',
      config: { family: 'weight', default_unit: 'kg' }
    }
  ],
  values: { name: 'Boot' },
  locale: 'sv-SE',
  file: { name: 'sheet.pdf', content: { kind: 'text', text: 'Weight: 2 kg' } },
  instructions: 'Net weight'
};

describe('the extraction prompt', () => {
  it('tells the attributes with their units, and the file', () => {
    const { system, prompt, record } = buildExtractPrompt(request, 'Be plain');
    expect(system).toContain('Be plain');
    expect(prompt).toContain('"units":["');
    expect(prompt).toContain('"kg"');
    expect(prompt).toContain('sv-SE');
    expect(prompt).toContain('Net weight');
    expect(prompt).toContain('Weight: 2 kg');
    expect(record).not.toContain('Weight: 2 kg');
    expect(record).toContain('12 characters');
  });

  it('keeps the first value of each attribute asked for', () => {
    const answer = {
      values: [
        { code: 'weight', value: { amount: 2, unit: 'kg' }, evidence: ' 2 kg ' },
        { code: 'weight', value: { amount: 3, unit: 'kg' } },
        { code: 'other', value: 'x' },
        null
      ]
    };
    expect(parseExtractAnswer(JSON.stringify(answer), new Set(['weight']))).toEqual([
      { code: 'weight', value: { amount: 2, unit: 'kg' }, evidence: '2 kg' }
    ]);
    expect(() => parseExtractAnswer('{}', new Set())).toThrow();
  });
});

describe('tagging', () => {
  it('tells the tags in use', () => {
    const { prompt } = buildTagPrompt({ name: 'a.jpg', tags: [], vocabulary: ['boot'] }, null);
    expect(prompt).toContain('["boot"]');
  });

  it('keeps valid tags the asset does not have', () => {
    expect(parseTagAnswer('{"tags": ["Red", "red", "boot", "a,b", 1, ""]}', ['boot'])).toEqual([
      'red'
    ]);
    expect(() => parseTagAnswer('{}', [])).toThrow();
  });
});
