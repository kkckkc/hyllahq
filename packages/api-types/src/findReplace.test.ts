import { describe, expect, it } from 'vitest';
import { findReplace, findReplaceRichText } from './findReplace';

describe('findReplace', () => {
  it('replaces, ignoring case unless asked, and says nothing when there is no match', () => {
    expect(findReplace('Red Jacket', 'red', 'Blue')).toBe('Blue Jacket');
    expect(findReplace('Red Jacket', 'red', 'Blue', { matchCase: true })).toBeNull();
    expect(findReplace('Red', 'red', 'Blue', { wholeValue: true })).toBe('Blue');
    expect(findReplace('Reddish', 'red', 'Blue', { wholeValue: true })).toBeNull();
    expect(findReplace('a.b', '.', '-')).toBe('a-b');
  });
});

describe('findReplaceRichText', () => {
  it('replaces text and leaves markup alone', () => {
    expect(findReplaceRichText('<p class="p">A p</p>', 'p', 'q')).toBe('<p class="p">A q</p>');
    expect(findReplaceRichText('<a href="/red">x</a>', 'red', 'blue')).toBeNull();
  });

  it('matches a whole value only when it is one run of text', () => {
    expect(findReplaceRichText('<p>Red</p>', 'red', 'Blue', { wholeValue: true })).toBe(
      '<p>Blue</p>'
    );
    expect(
      findReplaceRichText('<p>Red</p><p>Red</p>', 'red', 'Blue', { wholeValue: true })
    ).toBeNull();
  });
});
