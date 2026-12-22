import { describe, expect, it } from 'vitest';
import { resolveAlt } from './altText';

describe('resolveAlt', () => {
  const resolve = (own: Record<string, string>, defaults: Record<string, string>) =>
    resolveAlt(own, defaults, 'sv', ['en', 'de']);

  it('takes, for each locale in turn, the text of the link and then the default', () => {
    const own: Record<string, string> = { sv: 'own sv', en: 'own en', de: 'own de' };
    const defaults: Record<string, string> = {
      sv: 'default sv',
      en: 'default en',
      de: 'default de'
    };
    const order = [];
    for (;;) {
      const found = resolve(own, defaults);
      if (found === null) break;
      order.push(found.text);
      delete (found.source === 'link' ? own : defaults)[found.locale];
    }
    expect(order).toEqual(['own sv', 'default sv', 'own en', 'default en', 'own de', 'default de']);
  });

  it('prefers a default in the locale to the text of the link in a fallback', () => {
    expect(resolve({ en: 'Jacket' }, { sv: 'Jacka' })).toEqual({
      text: 'Jacka',
      locale: 'sv',
      source: 'asset'
    });
  });

  it('skips blank texts and finds nothing outside the chain', () => {
    expect(resolve({ sv: ' ' }, { sv: '', fr: 'Veste' })).toBeNull();
  });
});
