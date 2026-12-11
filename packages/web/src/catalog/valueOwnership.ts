import { isUiEditable, ownerOf, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue } from '@hyllahq/api-types/valuesContract';
import { displayValue } from './levelAttributes';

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
 * which other sources disagree with the value shown.
 */
export const sourceNotes = (resolved: Pick<ResolvedValue, 'from' | 'conflicts'> | undefined) => {
  if (!resolved) return { from: null, conflict: null, conflicts: [] };
  const handEditWins = resolved.from.source === UI_SOURCE;
  const others = resolved.conflicts.map(conflict => conflict.source);
  return {
    from: handEditWins ? null : resolved.from.source,
    conflict:
      others.length === 0 ? null : handEditWins ? `overrides ${others.join(', ')}` : 'conflict',
    conflicts: resolved.conflicts.map(
      conflict =>
        `${conflict.source === UI_SOURCE ? 'Set by hand' : conflict.source}: ${displayValue(conflict.value)}`
    )
  };
};
