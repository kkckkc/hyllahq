import { describe, expect, it } from 'vitest';
import { insertMention, mentionedIn, mentionQuery, mentionSegments } from './mentionText';

describe('mentionQuery', () => {
  it('finds the name being typed at the caret', () => {
    expect(mentionQuery('Hi @Ann', 7)).toEqual({ start: 3, query: 'Ann' });
    expect(mentionQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQuery('Hi @Anna Be', 11)).toEqual({ start: 3, query: 'Anna Be' });
  });

  it('leaves addresses and finished lines alone', () => {
    expect(mentionQuery('anna@example.com', 16)).toBeNull();
    expect(mentionQuery('@Anna\nthere', 11)).toBeNull();
    expect(mentionQuery('@ home', 6)).toBeNull();
    expect(mentionQuery('no mention', 10)).toBeNull();
  });
});

describe('mentions', () => {
  it('writes the picked name where it was typed', () => {
    expect(insertMention('Hi @An, ok?', 3, 6, 'Anna Berg')).toEqual({
      text: 'Hi @Anna Berg , ok?',
      caret: 14
    });
  });

  it('counts only the people still named', () => {
    const picked = [
      { id: '1', name: 'Anna' },
      { id: '2', name: 'Bo' }
    ];
    expect(mentionedIn('@Anna look', picked)).toEqual(['1']);
  });

  it('marks names, the longest first', () => {
    expect(mentionSegments('Hi @Anna Berg and @Bo', ['Anna', 'Anna Berg', 'Bo'])).toEqual([
      { text: 'Hi ', mention: false },
      { text: '@Anna Berg', mention: true },
      { text: ' and ', mention: false },
      { text: '@Bo', mention: true }
    ]);
  });
});
