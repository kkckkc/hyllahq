import { createFormatter, type Formatter } from '@hyllahq/api-types/formatting';
import { detectPreferences, type Preferences } from '@hyllahq/api-types/preferences';
import { labelLocalesOf } from '@hyllahq/api-types/modelLabels';
import { createInstance, type TFunction } from 'i18next';
import { en } from './en/messages';
import { sv } from './sv/messages';

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}

const defaults = detectPreferences(['en-GB'], 'UTC');
let formatter = createFormatter(defaults);
let wantedNames = labelLocalesOf(defaults);

const i18n = createInstance();
void i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { translation: en }, sv: { translation: sv } },
  // The catalogs are bundled, so that the first render is already translated
  initAsync: false,
  // React escapes what it renders
  interpolation: { escapeValue: false }
});
/** `{{count, num}}` writes a number the way the user wants it. */
i18n.services.formatter?.add('num', value => formatter.number(Number(value)));

/** Numbers are written in the user's format. `count` stays a number, as it picks the plural. */
const written = (options: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(options).map(([name, value]) => [
      name,
      name !== 'count' && typeof value === 'number' ? formatter.number(value) : value
    ])
  );

/**
 * The text for a key in the user's language. A component need not subscribe to changes: the app is
 * rendered anew when the preferences change. Call it while rendering, never when a module loads.
 */
export const t = ((key: unknown, options?: Record<string, unknown>) =>
  (i18n.t as unknown as (...rest: unknown[]) => unknown)(
    key,
    options && written(options)
  )) as unknown as TFunction;

/** The language of the user interface, such as `en`. */
export const uiLanguage = () => i18n.language;

/** The dates and numbers of the signed in user. */
export const format = (): Formatter => formatter;

/** The locales to show the names of the data model in, most wanted first; see `labelFor`. */
export const nameLocales = (): readonly string[] => wantedNames;

export const applyPreferences = (preferences: Preferences) => {
  wantedNames = labelLocalesOf(preferences);
  formatter = createFormatter(preferences);
  if (i18n.language !== preferences.ui_language) void i18n.changeLanguage(preferences.ui_language);
};
