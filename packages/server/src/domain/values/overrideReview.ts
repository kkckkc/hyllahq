import { isDeepStrictEqual } from 'node:util';
import type { ValueCandidateDb } from './db/valuesDatabase';
import { type ResolveRequest, resolveValue } from './resolveValue';
import { sameScope, type ValueScope } from './valueScope';

type Mark = Pick<ValueCandidateDb, 'reviewed_by' | 'reviewed_at' | 'reviewed_over'>;

export const notReviewed: Mark = { reviewed_by: null, reviewed_at: null, reviewed_over: null };

/**
 * What resolution needs to tell what a record would inherit. The candidates are all those of the
 * attribute, not only those the reader may see, so that every reader is told the same.
 */
export type ReviewRequest = Pick<
  ResolveRequest<ValueCandidateDb>,
  'chain' | 'candidates' | 'locales' | 'fallbacks' | 'sources'
> & {
  /** The catalog whose content the scope shows */
  catalog: string;
};

/** The value a record would inherit at a scope if it had none of its own; null for none. */
export const replacedValue = (
  { chain, catalog, ...request }: ReviewRequest,
  { locale, channel }: ValueScope
): unknown =>
  resolveValue({ ...request, chain: chain.slice(1), locale, catalog, channel })?.value ?? null;

/** The candidate that wins at exactly this scope on the record itself. */
export const ownWinner = (
  { chain, catalog, ...request }: ReviewRequest,
  scope: ValueScope
): ValueCandidateDb | null => {
  const result = resolveValue({
    ...request,
    chain: chain.slice(0, 1),
    locale: scope.locale,
    catalog,
    channel: scope.channel
  });
  if (!result || !sameScope(result.from, scope)) return null;
  return result.explanation.find(entry => entry.outcome === 'won')?.candidate ?? null;
};

export type OverrideReview = { by: string | null; at: Date };

/** Who confirmed an override and when; null once what it replaces is no longer what it was then. */
export const reviewOf = (
  request: ReviewRequest,
  candidate: ValueCandidateDb
): OverrideReview | null =>
  candidate.reviewed_at !== null &&
  isDeepStrictEqual(candidate.reviewed_over, replacedValue(request, candidate))
    ? { by: candidate.reviewed_by, at: candidate.reviewed_at }
    : null;
