import { isUiEditable, ownerOf, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type {
  PrecedenceOutcome,
  ResolvedValue,
  ValuePrecedence
} from '@hyllahq/api-types/valuesContract';
import { displayValue } from './levelAttributes';
import { sourceLabel } from './valueProvenance';

/** Why an attribute is read-only in the record editor because another source owns it. */
export const ownershipLock = (attribute: Pick<Attribute, 'sources'>) => {
  if (isUiEditable(attribute.sources)) return undefined;
  const owner = ownerOf(attribute.sources);
  return {
    label: owner,
    note: `Owned by ${owner}, so it is read-only here.`
  };
};

/**
 * What the field says about sources: where a value that was not set by hand comes from, and
 * which other sources disagree with the value shown. An upstream change to a value set by hand
 * that no one has reviewed yet is flagged above all.
 */
export const sourceNotes = (resolved: Pick<ResolvedValue, 'from' | 'conflicts'> | undefined) => {
  if (!resolved) return { from: null, conflict: null, review: false, conflicts: [] };
  const handEditWins = resolved.from.source === UI_SOURCE;
  const others = resolved.conflicts.map(conflict => conflict.source);
  const review = resolved.conflicts.some(conflict => conflict.conflict_id !== null);
  return {
    from: handEditWins ? null : resolved.from.source,
    conflict: review
      ? 'needs review'
      : others.length === 0
        ? null
        : handEditWins
          ? `overrides ${others.join(', ')}`
          : 'conflict',
    review,
    conflicts: resolved.conflicts.map(
      conflict =>
        `${conflict.source === UI_SOURCE ? 'Set by hand' : conflict.source}: ${displayValue(conflict.value)}`
    )
  };
};

const outcomeLabels: Record<PrecedenceOutcome, string> = {
  won: 'Shown',
  lower_precedence: 'Lower precedence',
  same_rank_by_name: 'Same precedence, later by name',
  not_allowed: 'Not allowed to write it',
  not_active: 'Not active (proposed or rejected)'
};

/**
 * Why the value shown won, in words: the precedence that applied and where it is set, and each
 * candidate resolution looked at with what happened to it. `entityId` is the record shown, so a
 * value held by a parent says so.
 */
export const precedenceNotes = (precedence: ValuePrecedence, entityId: string) => {
  const { policy_from: from } = precedence;
  return {
    origin:
      from.kind === 'attribute'
        ? 'Set on the attribute'
        : from.kind === 'group'
          ? `Inherited from the group ${from.code}`
          : 'The default',
    policy: precedence.policy.map(sourceLabel),
    rows: precedence.candidates.map(candidate => {
      const where = [
        ...(candidate.entity_id === entityId ? [] : ['on a parent']),
        ...(candidate.locale === '*' ? [] : [candidate.locale]),
        ...(candidate.channel === '*' ? [] : [candidate.channel])
      ];
      return {
        key: [candidate.entity_id, candidate.locale, candidate.channel, candidate.source].join('|'),
        source: sourceLabel(candidate.source),
        value: displayValue(candidate.value),
        where: where.join(', '),
        rank: candidate.rank === null ? null : candidate.rank + 1,
        outcome: outcomeLabels[candidate.outcome],
        won: candidate.outcome === 'won'
      };
    })
  };
};
