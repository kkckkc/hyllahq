import { describe, expect, it } from 'vitest';
import { matchTerms } from './matchTerms';

const term = (value: string, locale = 'sv-SE', translation: string | null = 'x') => ({
  locale,
  term: value,
  translation
});

const found = (text: string, terms: ReturnType<typeof term>[]) =>
  matchTerms(text, terms).map(entry => entry.term);

describe('glossary terms in a text', () => {
  it('finds whole words whatever their case, in the order they appear', () => {
    expect(
      found('A SHELL jacket with taped seams', [term('taped seams'), term('shell'), term('seam')])
    ).toEqual(['shell', 'taped seams']);
    expect(found('Fjällvindar', [term('Fjällvind')])).toEqual([]);
  });

  it('takes the longest of overlapping terms, and each term once', () => {
    expect(
      found('3-layer shell, a shell for rain', [term('3-layer shell'), term('shell')])
    ).toEqual(['3-layer shell', 'shell']);
    expect(found('3-layer shell', [term('3-layer shell'), term('shell')])).toEqual([
      '3-layer shell'
    ]);
  });

  it('does not read markup', () => {
    expect(found('<p class="strong">Taped <b>seams</b></p>', [term('strong')])).toEqual([]);
    expect(found('<p>Taped <b>seams</b></p>', [term('taped seams')])).toEqual(['taped seams']);
  });

  it('prefers the entry of the language to the one of every language', () => {
    const own = term('DWR', 'sv-SE', 'Impregnering');
    const every = term('dwr', '', null);
    expect(matchTerms('DWR finish', [own, every])).toEqual([own]);
    expect(matchTerms('DWR finish', [every, own])).toEqual([own]);
  });
});
