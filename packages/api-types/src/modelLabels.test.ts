import { describe, expect, it } from 'vitest';
import { labelFor, labelLocalesOf, relabel } from './modelLabels';

describe('labelLocalesOf', () => {
  it('asks for the variety of the formats only when it is of the same language', () => {
    expect(labelLocalesOf({ ui_language: 'en', format_locale: 'en-US' })).toEqual(['en-US', 'en']);
    expect(labelLocalesOf({ ui_language: 'en', format_locale: 'sv-SE' })).toEqual(['en']);
  });
});

describe('labelFor', () => {
  const colour = {
    label: 'Colour',
    labels: { en: 'Colour', 'en-US': 'Color', 'sv-FI': 'Färg (FI)', 'sv-SE': 'Färg' }
  };

  it('takes the first locale that has a name', () => {
    expect(labelFor(colour, ['en-US', 'en'])).toBe('Color');
    expect(labelFor(colour, ['en-GB', 'en'])).toBe('Colour');
    expect(labelFor(colour, ['sv-SE', 'sv'])).toBe('Färg');
  });

  it('takes another locale of the language, in the order of their codes', () => {
    expect(labelFor(colour, ['sv'])).toBe('Färg (FI)');
  });

  it('falls back to the model language', () => {
    expect(labelFor(colour, ['de'])).toBe('Colour');
    expect(labelFor({ label: 'Colour', labels: {} }, ['sv'])).toBe('Colour');
    expect(labelFor(colour, [])).toBe('Colour');
  });
});

describe('relabel', () => {
  it('swaps in the translation and keeps the old text as one', () => {
    expect(relabel({ label: 'Colour', labels: { sv: 'Färg', de: 'Farbe' } }, 'en', 'sv')).toEqual({
      label: 'Färg',
      labels: { de: 'Farbe', en: 'Colour' }
    });
  });

  it('keeps the text when there is no translation, or nothing changes', () => {
    const item = { label: 'Colour', labels: { de: 'Farbe' } };
    expect(relabel(item, 'en', 'sv')).toEqual(item);
    expect(relabel(item, 'en', 'en')).toEqual(item);
    expect(relabel(item, 'en', null)).toEqual(item);
  });
});
