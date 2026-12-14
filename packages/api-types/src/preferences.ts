import { z } from 'zod';

/** The languages the interface is translated to. Product content languages are locales instead. */
export const UI_LANGUAGES = ['en', 'sv'] as const;
export const uiLanguageSchema = z.enum(UI_LANGUAGES);
export type UiLanguage = z.infer<typeof uiLanguageSchema>;

/** Ways of writing numbers and dates, named by the BCP 47 tag they are taken from. */
export const FORMAT_LOCALES = ['en-GB', 'en-US', 'sv-SE', 'de-DE'] as const;
export const formatLocaleSchema = z.enum(FORMAT_LOCALES);
export type FormatLocale = z.infer<typeof formatLocaleSchema>;

export const isTimeZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
};

export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isTimeZone, 'Unknown time zone')
  .describe('IANA time zone name, such as Europe/Stockholm');

export type Preferences = {
  ui_language: UiLanguage;
  time_zone: string;
  format_locale: FormatLocale;
};

const languageOf = (tag: string | undefined) =>
  UI_LANGUAGES.find(language => language === tag?.toLowerCase().split('-')[0]);

const formatOf = (tag: string | undefined): FormatLocale | undefined => {
  if (tag === undefined) return undefined;
  const exact = FORMAT_LOCALES.find(format => format.toLowerCase() === tag.toLowerCase());
  if (exact) return exact;
  const language = tag.toLowerCase().split('-')[0];
  return FORMAT_LOCALES.find(format => format.startsWith(`${language}-`));
};

/** What a browser set to these languages, most wanted first, and time zone would choose. */
export const detectPreferences = (
  languages: readonly string[],
  timeZone: string | undefined
): Preferences => ({
  ui_language: languages.map(languageOf).find(language => language !== undefined) ?? 'en',
  time_zone: timeZone !== undefined && isTimeZone(timeZone) ? timeZone : 'UTC',
  format_locale: formatOf(languages[0]) ?? 'en-GB'
});

/** The preferences to use for someone, filling in what has not been chosen. */
export const resolvePreferences = (stored: {
  ui_language?: string | null;
  time_zone?: string | null;
  format_locale?: string | null;
}): Preferences => {
  const language = uiLanguageSchema.safeParse(stored.ui_language).data ?? 'en';
  const timeZone = stored.time_zone ?? 'UTC';
  return {
    ui_language: language,
    time_zone: isTimeZone(timeZone) ? timeZone : 'UTC',
    format_locale:
      formatLocaleSchema.safeParse(stored.format_locale).data ??
      (language === 'sv' ? 'sv-SE' : 'en-GB')
  };
};
