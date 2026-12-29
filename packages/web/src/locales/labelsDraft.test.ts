import { describe, expect, it } from 'vitest';
import { mainName, nameInput, namesChanged, namesOf, shownName, withName } from './labelsDraft';

const type = { label: 'Product', labels: { en: 'Product', 'sv-SE': 'Produkt' } };

describe('labelsDraft', () => {
  it('takes the name to edit from the model language, not from the shown label', () => {
    // As it is after the queries have named it for a Swedish user
    const names = namesOf({ ...type, label: 'Produkt' });
    expect(mainName(names, 'en')).toBe('Product');
    expect(nameInput(names, 'en')).toEqual({ label: 'Product', labels: { 'sv-SE': 'Produkt' } });
  });

  it('sends every language at once, without blank translations', () => {
    const names = withName(withName(namesOf(type), 'en', 'Article'), 'sv-SE', ' ');
    expect(nameInput(names, 'en')).toEqual({ label: 'Article', labels: {} });
  });

  it('has a single name in a workspace without locales', () => {
    const names = namesOf({ label: 'Product', labels: {} });
    expect(nameInput(names, null)).toEqual({ label: 'Product' });
    expect(nameInput(withName(namesOf(null), null, 'Brand'), null)).toEqual({ label: 'Brand' });
  });

  it('tells whether a name changed', () => {
    const saved = namesOf(type);
    expect(namesChanged(saved, { ...saved })).toBe(false);
    expect(namesChanged(saved, withName(saved, 'de', ' '))).toBe(false);
    expect(namesChanged(saved, withName(saved, 'de', 'Produkt'))).toBe(true);
    expect(namesChanged(saved, withName(saved, 'sv-SE', ''))).toBe(true);
  });

  it('shows the name being edited in the language of the reader', () => {
    const names = namesOf(type);
    expect(shownName(names, 'en', ['sv'])).toBe('Produkt');
    expect(shownName(withName(names, 'sv-SE', ''), 'en', ['sv'])).toBe('Product');
  });
});
