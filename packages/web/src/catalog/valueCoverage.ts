import { unscoped, type ValueCandidate } from '@hyllahq/api-types/valuesContract';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { type ContentScope, channelScope, scopeId, sharedScope } from './contentScope';

/** Whether a place holds a value of its own, shows one it falls back to, or has none. */
export type CoverageState = 'own' | 'fallback' | 'missing';

type LocaleInfo = { code: string; label: string; fallback_code: string | null };
type ChannelInfo = { code: string; label: string };

/** The locale and the locales it falls back to, nearest first. */
const localeChain = (code: string, locales: readonly LocaleInfo[]) => {
  const chain: string[] = [];
  let next: string | null = code;
  while (next !== null && !chain.includes(next)) {
    chain.push(next);
    next = locales.find(locale => locale.code === next)?.fallback_code ?? null;
  }
  return chain;
};

/**
 * Where one attribute of a record has a value: a row per locale and a column for the shared values and each channel, as far
 * as the attribute varies by them. Only what is stored on the record counts, so a value set on a
 * level above is not part of it.
 */
export const valueCoverage = (
  attribute: Pick<Attribute, 'id' | 'localizable' | 'scopable'>,
  candidates: readonly ValueCandidate[],
  locales: readonly LocaleInfo[],
  channels: readonly ChannelInfo[]
) => {
  const active = candidates.filter(
    candidate => candidate.attribute_id === attribute.id && candidate.state === 'active'
  );
  const has = (locale: string, scope: ContentScope) =>
    active.some(candidate => candidate.locale === locale && scopeId(candidate) === scopeId(scope));

  const rows = attribute.localizable
    ? locales
    : [{ code: unscoped, label: '', fallback_code: null }];
  const columns: { code: string; label: string; scope: ContentScope }[] = attribute.scopable
    ? [
        // The shared values come first: every channel without a value of its own shows them
        { code: unscoped, label: '', scope: sharedScope },
        ...channels.map(channel => ({ ...channel, scope: channelScope(channel.code) }))
      ]
    : [{ code: unscoped, label: '', scope: sharedScope }];

  return {
    columns,
    rows: rows.map(row => ({
      code: row.code,
      label: row.label,
      cells: columns.map((column): CoverageState => {
        const locale = attribute.localizable ? row.code : unscoped;
        if (has(locale, column.scope)) return 'own';
        // A channel shows the shared value, and a locale the one of the locale it falls back to
        const reachable = attribute.localizable ? localeChain(row.code, locales) : [unscoped];
        const found = reachable.some(
          candidate => has(candidate, column.scope) || has(candidate, sharedScope)
        );
        return found ? 'fallback' : 'missing';
      })
    }))
  };
};
