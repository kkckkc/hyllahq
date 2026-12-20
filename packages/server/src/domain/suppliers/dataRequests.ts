import type { DatabaseAdapter } from '../../db/database';
import type { ChangeRequestDb } from '../changeRequests/db/changeRequestsDatabase';
import type { DataRequestDb, DataRequestEntityDb } from './db/suppliersDatabase';

/** The change requests holding what the supplier sent for the records of a data request. */
export const submissionsOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entities: readonly DataRequestEntityDb[]
) => {
  const submissions = new Map<string, ChangeRequestDb>();
  for (const entity of entities) {
    if (entity.change_request_id === null) continue;
    const request = await db.changeRequests.getRequest(workspaceId, entity.change_request_id);
    if (request !== null) submissions.set(entity.entity_id, request);
  }
  return submissions;
};

/** How far the supplier has come with a data request. */
export const progressOf = (
  entities: readonly DataRequestEntityDb[],
  submissions: ReadonlyMap<string, ChangeRequestDb>
) => {
  let sent = 0;
  let approved = 0;
  let rejected = 0;
  for (const entity of entities) {
    const status = submissions.get(entity.entity_id)?.status;
    if (status === 'pending' || status === 'approved' || status === 'rejected') sent += 1;
    if (status === 'approved') approved += 1;
    if (status === 'rejected') rejected += 1;
  }
  return {
    product_count: entities.length,
    sent_count: sent,
    approved_count: approved,
    rejected_count: rejected
  };
};

export const requestEntitiesOf = async (db: DatabaseAdapter, request: DataRequestDb) =>
  (await db.suppliers.listDataRequestEntities([request.id])).filter(
    entity => entity.request_id === request.id
  );

/** A request may outlive the supplier's assignment to one of its records. */
export const eligibleRequestEntities = async (db: DatabaseAdapter, request: DataRequestDb) => {
  const entities = await requestEntitiesOf(db, request);
  const own = new Set(
    await db.suppliers.filterSupplierProducts(
      request.supplier_id,
      entities.map(entity => entity.entity_id)
    )
  );
  return entities.filter(entity => own.has(entity.entity_id));
};

export const requestedAttributes = async (db: DatabaseAdapter, request: DataRequestDb) =>
  (await db.attributes.listAttributes(request.workspace_id, false)).filter(attribute =>
    request.attribute_ids.includes(attribute.id)
  );
