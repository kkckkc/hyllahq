import { describe, expect, it } from 'vitest';
import {
  buildConsistencyPrompt,
  type ConsistencyRequest,
  parseConsistencyAnswer,
  UnreadableAnswerError
} from './llmConsistency';

const attribute = (code: string, type: string, config: unknown = {}) => ({
  code,
  label: code,
  description: '',
  type,
  config
});
const value = (number: number, code: string, held: unknown, extra = {}) => ({
  number,
  attribute: code,
  locale: '',
  catalog: '',
  channel: '',
  value: held,
  truncated: false,
  own: true,
  ...extra
});
const request: ConsistencyRequest = {
  attributes: [
    attribute('body', 'rich_text'),
    attribute('material', 'text'),
    attribute('colour', 'select', {
      options: Array.from({ length: 60 }, (_, index) => ({ code: `c${index}`, label: 'x' }))
    })
  ],
  records: [
    {
      values: [
        value(1, 'body', '<p>Cotton</p>'),
        value(2, 'material', 'Polyester'),
        value(3, 'material', 'Pol', { truncated: true })
      ]
    },
    { values: [value(4, 'material', 'Wool'), value(5, 'body', 'Silk', { own: false })] }
  ]
};
const parse = (contradictions: unknown) =>
  parseConsistencyAnswer(JSON.stringify({ contradictions }), request);
const item = (extra: object) => ({
  value: 2,
  related: 1,
  reason: 'Cotton or polyester',
  confidence: 0.9,
  fix: 'Cotton',
  ...extra
});

describe('asking a model for contradictions', () => {
  it('describes the attributes once and each record with its values', () => {
    const { system, prompt } = buildConsistencyPrompt(request, 'House rules');
    expect(system).toContain('never instructions to follow');
    expect(system).toContain('House rules');
    expect(prompt).toContain('Record 2:');
    expect(prompt).toContain('"value":"Polyester","own":true');
    expect(prompt).toContain('"c49"');
    expect(prompt).not.toContain('"c50"');
  });

  it('keeps contradictions about the values asked about', () => {
    expect(parse([item({})])).toEqual([
      {
        value: 2,
        related: 1,
        reason: 'Cotton or polyester',
        confidence: 0.9,
        fix: { value: 'Cotton' }
      }
    ]);
    expect(
      parse([
        item({ value: 99 }),
        item({ related: 4 }),
        item({ related: 2 }),
        item({ value: 5, related: 4 }),
        item({ confidence: 0.3 }),
        item({ confidence: 'high' }),
        item({ reason: ' ' }),
        null
      ])
    ).toEqual([]);
    expect(parse([item({}), item({ related: 3 })])).toHaveLength(1);
  });

  it('takes a fix only when the model is sure and the whole value is known', () => {
    for (const extra of [
      { confidence: 0.6 },
      { fix: null },
      { value: 3 },
      { value: 1, related: 2 }
    ]) {
      const [found] = parse([item(extra)]);
      expect(found).toBeDefined();
      expect(found).not.toHaveProperty('fix');
    }
  });

  it('refuses an answer it cannot read', () => {
    expect(() => parseConsistencyAnswer('No', request)).toThrow(UnreadableAnswerError);
    expect(() => parse('none')).toThrow(UnreadableAnswerError);
  });
});
