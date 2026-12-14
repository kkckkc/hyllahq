import { t } from '../i18n/i18n';
import { localeCodeSchema } from '@hyllahq/api-types/localesContract';

/** The message for a code the server would refuse, or null when the code is fine. */
export const localeCodeProblem = (code: string) => {
  if (code === '') return null;
  const result = localeCodeSchema.safeParse(code);
  return result.success ? null : (result.error.issues[0]?.message ?? t('locales.invalidCode'));
};

/** `sv-FI` gives `['sv-SE', 'en']`. Stops at a repeated code. */
export const fallbackChainOf = (
  locales: readonly { code: string; fallback_code: string | null }[],
  code: string
) => {
  const chain: string[] = [];
  const seen = new Set([code]);
  let next = locales.find(locale => locale.code === code)?.fallback_code ?? null;
  while (next !== null && !seen.has(next)) {
    chain.push(next);
    seen.add(next);
    next = locales.find(locale => locale.code === next)?.fallback_code ?? null;
  }
  return chain;
};

/** The locales that can be a fallback: all but the locale itself and those that fall back to it. */
export const fallbackCandidates = <T extends { code: string; fallback_code: string | null }>(
  locales: readonly T[],
  code: string
) => {
  const dependents = new Set([code]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const locale of locales) {
      if (
        locale.fallback_code !== null &&
        dependents.has(locale.fallback_code) &&
        !dependents.has(locale.code)
      ) {
        dependents.add(locale.code);
        grew = true;
      }
    }
  }
  return locales.filter(locale => !dependents.has(locale.code));
};
