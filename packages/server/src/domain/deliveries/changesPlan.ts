import type { ListingDb } from '../listings/db/listingsDatabase';
import { fingerprint } from '../releases/fingerprint';
import { goneVariants, receivedRow } from '../releases/targetPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

/** The products to look at; undefined when all are. */
export const productsToCompare = ({
  changed,
  matched,
  matchedBefore,
  uncertain
}: {
  /** Those that changed since the target was last compared; undefined when any may have */
  changed: readonly string[] | undefined;
  /** Those the criteria match now; undefined without criteria */
  matched: readonly string[] | undefined;
  matchedBefore: readonly string[] | null;
  /** Those with records that may not have arrived */
  uncertain: readonly string[];
}): string[] | undefined => {
  if (changed === undefined) return matched && [...matched];
  const due = new Set([...changed, ...uncertain]);
  if (matched === undefined) return [...due];
  // Some criteria, such as completeness, start to match without a change of the product
  const before = new Set(matchedBefore);
  return matched.filter(id => due.has(id) || !before.has(id));
};

/** What a target is sent of the records that were looked at, and what is taken off it. */
export const planChanges = (
  target: DeliveryTargetDb,
  {
    held,
    exported,
    accepted,
    leaving,
    unconfirmed,
    rootOf
  }: {
    held: readonly Pick<ListingDb, 'entity_id' | 'root_id' | 'row' | 'layout'>[];
    exported: readonly ExportedEntity[];
    /** Those exported that are not held back */
    accepted: readonly ExportedEntity[];
    /** Records that are to go whatever is exported */
    leaving: readonly string[];
    /** Records the target may hold otherwise than is known */
    unconfirmed: ReadonlySet<string>;
    rootOf: (id: string) => string;
  }
) => {
  const removals = new Set([...leaving, ...goneVariants(held, exported, rootOf)]);
  const known = new Map(held.map(({ entity_id, row }) => [entity_id, row]));
  const received = (row: ExportedEntity) => fingerprint(receivedRow(target, row));
  const upserts = accepted.filter(row => {
    if (removals.has(row.entity_id)) return false;
    const before = known.get(row.entity_id);
    return (
      before === undefined || unconfirmed.has(row.entity_id) || received(before) !== received(row)
    );
  });
  return { upserts, removals: [...removals] };
};
