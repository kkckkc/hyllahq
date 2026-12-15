import { describe, expect, it } from 'vitest';
import { wordDiff } from './wordDiff';

describe('wordDiff', () => {
  it('keeps what both texts share and marks what was added', () => {
    expect(wordDiff('Fully taped seams.', 'Fully taped seams. Packs into a pocket.')).toEqual([
      { kind: 'same', text: 'Fully taped seams.' },
      { kind: 'added', text: ' Packs into a pocket.' }
    ]);
  });

  it('marks removed and replaced words', () => {
    expect(wordDiff('Wash at 40 °C', 'Wash at 30 °C')).toEqual([
      { kind: 'same', text: 'Wash at ' },
      { kind: 'removed', text: '40' },
      { kind: 'added', text: '30' },
      { kind: 'same', text: ' °C' }
    ]);
    expect(wordDiff('A very light tent', 'A light tent')).toEqual([
      { kind: 'same', text: 'A ' },
      { kind: 'removed', text: 'very ' },
      { kind: 'same', text: 'light tent' }
    ]);
  });

  it('gives back both texts when the parts are joined', () => {
    const parts = wordDiff('one two three', 'zero two four five');
    const join = (kind: string) =>
      parts
        .filter(part => part.kind === 'same' || part.kind === kind)
        .map(part => part.text)
        .join('');
    expect(join('removed')).toBe('one two three');
    expect(join('added')).toBe('zero two four five');
  });

  it('handles empty texts', () => {
    expect(wordDiff('', '')).toEqual([]);
    expect(wordDiff('', 'New')).toEqual([{ kind: 'added', text: 'New' }]);
    expect(wordDiff('Old', '')).toEqual([{ kind: 'removed', text: 'Old' }]);
  });
});
