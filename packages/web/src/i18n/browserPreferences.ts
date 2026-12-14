import type { CurrentUser } from '@hyllahq/api-types/authContract';
import {
  detectPreferences,
  resolvePreferences,
  uiLanguageSchema
} from '@hyllahq/api-types/preferences';

const KEY = 'hyllahq.ui-language';

/** The language last used on this device, for the screens shown before signing in. */
export const rememberLanguage = (language: string) => {
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // Storage can be blocked; the browser's language is used then
  }
};

const remembered = () => {
  try {
    return uiLanguageSchema.safeParse(localStorage.getItem(KEY)).data;
  } catch {
    return undefined;
  }
};

export const browserPreferences = () => {
  const detected = detectPreferences(
    navigator.languages,
    Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  return { ...detected, ui_language: remembered() ?? detected.ui_language };
};

/** What the app is shown in: the user's choices, and what the browser asks for where none is made. */
export const effectivePreferences = (user: CurrentUser | null | undefined) => {
  const detected = browserPreferences();
  if (!user) return detected;
  return resolvePreferences({
    ui_language: user.ui_language ?? detected.ui_language,
    time_zone: user.time_zone ?? detected.time_zone,
    format_locale: user.format_locale ?? detected.format_locale
  });
};
