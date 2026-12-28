import type { ListingDb } from '../listings/db/listingsDatabase';
import { fingerprint } from '../releases/publicationPlan';
import type { ExportedEntity } from '../variants/flattenExport';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { layoutOf } from './fastPathPlan';

/** Of what a target is sent. Saving the target makes it another one, whatever was changed. */
export const sentFingerprint = (target: DeliveryTargetDb, content: unknown) =>
  fingerprint([layoutOf(target), target.updated_at, content]);

/** Whether the target holds every record as it would be sent. Updates since may have changed some. */
export const holdsAll = (listed: readonly ListingDb[], rows: readonly ExportedEntity[]) => {
  const held = new Map(listed.map(({ entity_id, row }) => [entity_id, row]));
  return rows.every(row => {
    const known = held.get(row.entity_id);
    return known !== undefined && fingerprint(known) === fingerprint(row);
  });
};
