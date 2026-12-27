import { describe, expect, it } from 'vitest';
import { limitText } from './templateLimit';

const characters = (text: string, max: number) => limitText(text, { max, unit: 'characters' });
const bytes = (text: string, max: number) => limitText(text, { max, unit: 'bytes' });

describe('limitText', () => {
  it('leaves a text that fits, or has no limit', () => {
    expect(limitText('warm and dry', undefined)).toBe('warm and dry');
    expect(characters('warm and dry', 12)).toBe('warm and dry');
    expect(bytes('blå', 4)).toBe('blå');
  });

  it('cuts after a whole word', () => {
    expect(characters('warm and dry', 11)).toBe('warm and');
    expect(characters('warm and dry', 8)).toBe('warm and');
    expect(characters('warm and dry', 7)).toBe('warm');
  });

  it('leaves no separator at the end', () => {
    expect(characters('cotton, wool, silk', 14)).toBe('cotton, wool');
    expect(characters('Mug - Red', 6)).toBe('Mug');
  });

  it('counts bytes as UTF-8', () => {
    expect(bytes('blå röd', 7)).toBe('blå');
    expect(characters('blå röd', 7)).toBe('blå röd');
  });

  it('cuts inside a word that is too long, but never inside a character', () => {
    expect(characters('waterproof', 5)).toBe('water');
    expect(bytes('ååå', 5)).toBe('åå');
    expect(characters('👩‍👩‍👧👩‍👩‍👧', 9)).toBe('👩‍👩‍👧');
    expect(characters('👩‍👩‍👧', 3)).toBe('');
  });
});
