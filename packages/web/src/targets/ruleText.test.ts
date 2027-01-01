import { describe, expect, it } from 'vitest';
import { ruleWords } from './ruleText';

describe('ruleWords', () => {
  it('tells what the values of a field are checked for', () => {
    const rules = [
      { field: 'title', required: true, type: 'string' as const, maximum: '150', values: [] },
      {
        field: 'size',
        required: false,
        type: 'string' as const,
        maximum: '',
        values: [
          { id: '1', value: 'S' },
          { id: '2', value: 'M' }
        ]
      }
    ];
    const of = (field: string) => rules.filter(rule => rule.field === field);
    expect(ruleWords(of('title'))).toBe('Required · Text · at most 150 characters');
    expect(ruleWords(of('size'))).toBe('Text · S, M');
    expect(ruleWords(of('color'))).toBeNull();
  });
});
