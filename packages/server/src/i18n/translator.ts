import { createFormatter, type Formatter } from '@hyllahq/api-types/formatting';
import { type Preferences, resolvePreferences } from '@hyllahq/api-types/preferences';
import { createInstance } from 'i18next';
import { en } from './en';
import { sv } from './sv';

const i18n = createInstance();
void i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { translation: en }, sv: { translation: sv } },
  initAsync: false,
  // Escaped where it is put into HTML
  interpolation: { escapeValue: false }
});
i18n.services.formatter?.add('num', (value, _language, options) =>
  (options.formatter as Formatter).number(Number(value))
);

type Key = {
  [Group in keyof typeof en]: {
    [Name in keyof (typeof en)[Group]]: (typeof en)[Group][Name] extends string
      ? `${Group}.${Name & string}`
      : `${Group}.${Name & string}.${keyof (typeof en)[Group][Name] & string}`;
  }[keyof (typeof en)[Group]];
}[keyof typeof en];

/** A key as it is asked for: the plural forms are chosen by `count`. */
export type MessageKey = Key extends infer K
  ? K extends `${infer Base}_${'one' | 'other'}`
    ? Base
    : K
  : never;

export type Translator = {
  language: Preferences['ui_language'];
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  format: Formatter;
};

/** Writes text for one reader, in their language, time zone and formats. */
export const translatorFor = (preferences: {
  ui_language?: string | null;
  time_zone?: string | null;
  format_locale?: string | null;
}): Translator => {
  const resolved = resolvePreferences(preferences);
  const format = createFormatter(resolved);
  // Cast as the web app declares its own keys for every i18next instance it is compiled with
  const fixed = i18n.getFixedT(resolved.ui_language) as unknown as (
    key: string,
    values: Record<string, unknown>
  ) => string;
  return {
    language: resolved.ui_language,
    format,
    t: (key, values = {}) => fixed(key, { ...values, formatter: format })
  };
};

/** For what is stored or logged and read by no one in particular. */
export const english = translatorFor({});
