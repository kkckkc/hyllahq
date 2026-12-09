import { fallbackChain, type LocaleDb } from '../locales/db/localesDatabase';
import type { CandidateState } from './db/valuesDatabase';

/** The part of a value candidate that resolution looks at, for one attribute. */
export type ResolvableCandidate = {
  entity_id: string;
  locale: string;
  channel: string;
  source: string;
  state: CandidateState;
  value: unknown;
};

/** Lower rank wins. Replaced by the attribute's ownership policy with #10. */
export type SourceRank = (source: string) => number;

/** A value set by hand beats a rule, which beats everything that arrives from other systems. */
export const defaultSourceRank: SourceRank = source => {
  if (source === 'ui') return 0;
  if (source.startsWith('rule:')) return 1;
  return 2;
};

export type ResolveRequest = {
  /** The entity first, then its parent, up to the root. */
  chain: string[];
  /** The candidates of one attribute, on any entity in the chain. */
  candidates: readonly ResolvableCandidate[];
  /** `''` for a value that is not localised. */
  locale: string;
  /** `''` for a value that is not channel specific. */
  channel: string;
  /** The configured locales; the chain of `locale` is followed from here (`sv-FI` gives `['sv-SE', 'en']`). */
  locales?: readonly Pick<LocaleDb, 'code' | 'fallback_code'>[];
  /** Locales to try after `locale`, nearest first. Replaces the chain taken from `locales`. */
  fallbacks?: readonly string[];
  rank?: SourceRank;
};

export type ResolvedValue = {
  value: unknown;
  from: { entity_id: string; locale: string; channel: string; source: string };
  /** The locale the value is taken from when it is not the one asked for; null otherwise. */
  fallback: { locale: string } | null;
};

type Address = { locale: string; channel: string };

/**
 * The addresses to try on one entity, best first: for each locale in the chain `(L, C)` then
 * `(L, *)`, and only then what is not localised, `(*, C)` then `(*, *)`. Without a channel only the
 * channel-less addresses remain.
 */
const addressesFor = (locales: readonly string[], channel: string): Address[] => {
  const addresses: Address[] = [];
  for (const locale of [...locales, '']) {
    addresses.push({ locale, channel }, { locale, channel: '' });
  }
  return addresses.filter(
    (address, index) =>
      addresses.findIndex(
        other => other.locale === address.locale && other.channel === address.channel
      ) === index
  );
};

/**
 * The one place that decides which value a read gets. On each entity the addresses are tried in
 * order: the locale and its fallbacks, each with the channel and then without it, followed by what
 * is not localised. Only when the entity has nothing does the parent get its turn. At each address the active candidates are ordered by source rank. Nothing that is
 * inherited or fallen back to is copied anywhere.
 */
export const resolveValue = ({
  chain,
  candidates,
  locale,
  channel,
  locales: configured = [],
  fallbacks = fallbackChain(configured, locale),
  rank = defaultSourceRank
}: ResolveRequest): ResolvedValue | null => {
  const locales = [locale, ...fallbacks].filter(
    (code, index, all) => code !== '' && all.indexOf(code) === index
  );
  const addresses = addressesFor(locales, channel);

  for (const entityId of chain) {
    const own = candidates.filter(
      candidate => candidate.entity_id === entityId && candidate.state === 'active'
    );
    if (own.length === 0) continue;

    for (const address of addresses) {
      const winner = own
        .filter(
          candidate => candidate.locale === address.locale && candidate.channel === address.channel
        )
        .toSorted((a, b) => rank(a.source) - rank(b.source) || a.source.localeCompare(b.source))[0];

      if (winner) {
        return {
          value: winner.value,
          fallback:
            winner.locale !== '' && winner.locale !== locale ? { locale: winner.locale } : null,
          from: {
            entity_id: winner.entity_id,
            locale: winner.locale,
            channel: winner.channel,
            source: winner.source
          }
        };
      }
    }
  }

  return null;
};
