import { COUNTRY_CODES } from '@hyllahq/api-types/markets';
import { uiLanguage } from '../i18n/i18n';

/** The name of a country in the language of the user. */
export const countryName = (code: string) =>
  new Intl.DisplayNames([uiLanguage()], { type: 'region' }).of(code) ?? code;

/** Every country with its name, in the order of the language of the user. */
export const countryOptions = () => {
  const names = new Intl.DisplayNames([uiLanguage()], { type: 'region' });
  const { compare } = new Intl.Collator(uiLanguage());
  return COUNTRY_CODES.map(code => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    compare(a.name, b.name)
  );
};
