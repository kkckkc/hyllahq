import { sourceRank } from '@hyllahq/api-types/attributeOwnership';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { RuleMode } from '@hyllahq/api-types/rulesContract';

type Written = Pick<Attribute, 'id' | 'sources'>;

export type PrecedenceNote<A extends Written = Attribute> = {
  attribute: A;
  /**
   * not_allowed: the attribute does not let the rule write at all; outranked: the values of
   * `sources` show instead of those of the rule; until_next_run: the rule replaces them, but
   * what they write later shows until it runs again
   */
  kind: 'not_allowed' | 'outranked' | 'until_next_run';
  /** Those that rank above the rule, highest first */
  sources: readonly string[];
};

/** Where the source precedence of what a rule writes keeps it from doing what its mode says. */
export const precedenceNotes = <A extends Written>(
  code: string,
  mode: RuleMode,
  written: readonly { attribute: A; isDefault: boolean }[]
): PrecedenceNote<A>[] =>
  written.flatMap(({ attribute, isDefault }): PrecedenceNote<A>[] => {
    const rank = sourceRank(attribute.sources, `rule:${code}`);
    if (rank === null) return [{ attribute, kind: 'not_allowed', sources: [] }];
    const sources = attribute.sources.slice(0, rank);
    // Those that fill what is empty give way to every other source, so none is in their way
    if (isDefault || sources.length === 0) return [];
    if (mode === 'keep_in_sync') return [{ attribute, kind: 'outranked', sources }];
    return mode === 'overwrite' ? [{ attribute, kind: 'until_next_run', sources }] : [];
  });
