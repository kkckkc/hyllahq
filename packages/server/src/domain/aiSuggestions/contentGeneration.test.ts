import { describe, expect, it } from 'vitest';
import type { ContentGeneration } from '@hyllahq/api-types/channelsContract';
import { contentInstructions, contentValue } from './contentGeneration';

const generation: ContentGeneration = {
  tone: 'Friendly',
  title: { attribute: 'title', max_length: 10 },
  description: { attribute: 'description', max_length: 100 },
  bullets: { attribute: 'bullets', max_length: 25, max_bullets: 2, max_bullet_length: 12 }
};

describe('channel content generation', () => {
  it('includes the channel tone, format and limits in instructions', () => {
    expect(contentInstructions(generation, 'bullets', 'Be concise')).toContain('Friendly');
    expect(contentInstructions(generation, 'bullets', 'Be concise')).toContain(
      'up to 2 bullets, each at most 12 characters'
    );
    expect(contentInstructions(generation, 'title', null)).toContain('at most 10 characters');
  });
  it('enforces length and a single line for titles', () => {
    expect(contentValue(generation, 'title', 'Boot', false)).toBe('Boot');
    expect(() => contentValue(generation, 'title', 'Very long title', false)).toThrow('length');
    expect(() => contentValue(generation, 'title', 'Boot\nBlue', false)).toThrow('one line');
  });
  it('creates safe rich text and applies bullet limits', () => {
    expect(contentValue(generation, 'bullets', '- A & B\n- <blue>', true)).toBe(
      '<ul><li>A &amp; B</li><li>&lt;blue&gt;</li></ul>'
    );
    expect(() => contentValue(generation, 'bullets', '- A\n- B\n- C', true)).toThrow('limits');
    expect(() => contentValue(generation, 'bullets', '- Much too long', true)).toThrow('limits');
    expect(() => contentValue(generation, 'bullets', 'No bullet prefix', true)).toThrow(
      'bullet list'
    );
  });
});
