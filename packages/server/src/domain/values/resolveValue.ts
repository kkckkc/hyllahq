import { isDeepStrictEqual } from 'node:util';
import { fallbackChain, type LocaleDb } from '../locales/db/localesDatabase';
import type { CandidateState } from './db/valuesDatabase';
import { DEFAULT_SOURCES, sourceRank } from '@hyllahq/api-types/attributeOwnership';

/** The part of a value candidate that resolution looks at, for one attribute. */
export type ResolvableCandidate = {
  entity_id: string;
  locale: string;
  channel: string;
  source: string;
  state: CandidateState;
  value: unknown;
};

/** Lower rank wins; null for a source that may not write the attribute, whose values are ignored. */
export type SourceRank = (source: string) => number | null;

/** The rank given by an attribute's ownership policy: its position in the list of sources. */
export const rankFor =
  (sources: readonly string[]): SourceRank =>
  source =>
    sourceRank(sources, source);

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
  /** The attribute's ownership policy, highest precedence first. */
  sources?: readonly string[];
  /** Replaces the rank taken from `sources`. */
  rank?: SourceRank;
};

export type ResolvedValue = {
  value: unknown;
  from: { entity_id: string; locale: string; channel: string; source: string };
  /** The locale the value is taken from when it is not the one asked for; null otherwise. */
  fallback: { locale: string } | null;
  /** Other sources with a different value at the same address, which lost on precedence. */
  conflicts: { source: string; value: unknown }[];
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
 * is not localised. Only when the entity has nothing does the parent get its turn. At each address
 * the active candidates are ordered by the attribute's ownership policy, and sources it does not
 * list are ignored. Nothing that is inherited or fallen back to is copied anywhere.
 */
export const resolveValue = ({
  chain,
  candidates,
  locale,
  channel,
  locales: configured = [],
  fallbacks = fallbackChain(configured, locale),
  sources = DEFAULT_SOURCES,
  rank = rankFor(sources)
}: ResolveRequest): ResolvedValue | null => {
  const locales = [locale, ...fallbacks].filter(
    (code, index, all) => code !== '' && all.indexOf(code) === index
  );
  const addresses = addressesFor(locales, channel);

  for (const entityId of chain) {
    const own = candidates
      .filter(candidate => candidate.entity_id === entityId && candidate.state === 'active')
      .flatMap(candidate => {
        const order = rank(candidate.source);
        return order === null ? [] : [{ candidate, order }];
      });
    if (own.length === 0) continue;

    for (const address of addresses) {
      const [first, ...losers] = own
        .filter(
          ({ candidate }) =>
            candidate.locale === address.locale && candidate.channel === address.channel
        )
        .toSorted(
          (a, b) => a.order - b.order || a.candidate.source.localeCompare(b.candidate.source)
        );

      if (first) {
        const winner = first.candidate;
        return {
          value: winner.value,
          conflicts: losers
            .filter(({ candidate }) => !isDeepStrictEqual(candidate.value, winner.value))
            .map(({ candidate }) => ({ source: candidate.source, value: candidate.value })),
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
