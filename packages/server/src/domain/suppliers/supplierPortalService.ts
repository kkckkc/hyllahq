import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Access } from '@hyllahq/api-types/permissions';
import type { PortalItem } from '@hyllahq/api-types/supplierPortalContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import {
  createRequest,
  reopenRequest,
  submitRequest,
  updateDraft
} from '../changeRequests/changeRequestService';
import type {
  ChangeRequestDb,
  ChangeRequestItemDb
} from '../changeRequests/db/changeRequestsDatabase';
import { rehearse } from '../changeRequests/proposedValues';
import { toStored } from '../values/valuesOrpc';
import { requestedAttributes } from './dataRequests';
import type { DataRequestDb, SupplierDb } from './db/suppliersDatabase';

/**
 * What the portal acts as when it hands what a supplier sends to the change requests. A person of
 * a supplier has no grants, so the portal holds them to the request itself before this is used:
 * only the records and values asked for.
 */
export const PORTAL_ACCESS: Access = {
  isAdmin: false,
  grants: [{ capabilities: ['workspace.view', 'data.view', 'data.edit'] }]
};

export const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The suppliers the person belongs to; refuses anyone who belongs to none. */
export const suppliersOf = async (db: DatabaseAdapter, userId: string) => {
  const suppliers = await db.suppliers.listSuppliersOfUser(userId);
  if (suppliers.length === 0) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not belong to a supplier' });
  }
  return suppliers;
};

/** A data request of one of the person's suppliers. Others are not told they exist. */
export const requireRequest = async (
  db: DatabaseAdapter,
  userId: string,
  id: string,
  forUpdate = false
): Promise<{ request: DataRequestDb; supplier: SupplierDb }> => {
  const request = forUpdate
    ? await db.suppliers.getDataRequestForUpdate(id)
    : await db.suppliers.getDataRequest(id);
  const suppliers = await suppliersOf(db, userId);
  const supplier = suppliers.find(candidate => candidate.id === request?.supplier_id);
  return {
    request: found(supplier === undefined ? null : request, 'Request not found'),
    supplier: supplier!
  };
};

const valueKey = (attributeId: string, locale: string) => `${attributeId}:${locale}`;

/**
 * Holds what a supplier sends to what was asked for: records and attributes of the data request,
 * the locales of it for the attributes that have one, and nothing twice. Returns it as stored.
 */
export const checkItems = async (
  db: DatabaseAdapter,
  request: DataRequestDb,
  entityId: string,
  items: readonly PortalItem[]
) => {
  requireOpen(request);
  const entity = await db.suppliers.getDataRequestEntity(request.id, entityId);
  if (
    entity === null ||
    (await db.suppliers.filterSupplierProducts(request.supplier_id, [entityId])).length === 0
  ) {
    throw new ORPCError('NOT_FOUND', { message: 'Record not found in this request' });
  }
  const attributes = new Map(
    (await requestedAttributes(db, request)).map(attribute => [attribute.id, attribute])
  );
  const seen = new Set<string>();
  for (const item of items) {
    const attribute = attributes.get(item.attribute_id);
    if (attribute === undefined) throw badRequest('That value was not asked for');
    const fits = attribute.localizable
      ? request.locales.includes(item.locale)
      : item.locale === '*';
    if (!fits) throw badRequest('That value was not asked for in that locale');
    const key = valueKey(item.attribute_id, item.locale);
    if (seen.has(key)) throw badRequest(`The value ${key} is sent twice`);
    seen.add(key);
  }
  return entity;
};

export const toStoredItems = (
  requestId: string,
  items: readonly PortalItem[]
): ChangeRequestItemDb[] =>
  items.map(item => ({
    request_id: requestId,
    attribute_id: item.attribute_id,
    locale: toStored(item.locale),
    catalog: '',
    channel: '',
    value: item.value ?? null,
    base_value: null,
    source: UI_SOURCE,
    raw_ref: null,
    inputs_hash: null
  }));

/** The messages by `attribute:locale` for the values that would be refused. */
export const errorsOf = async (
  db: DatabaseAdapter,
  request: DataRequestDb,
  userId: string,
  entityId: string,
  items: readonly ChangeRequestItemDb[]
) => {
  const errors = await rehearse(db, request.workspace_id, userId, entityId, items);
  // The catalog and channel are not asked for, so they are always `*`
  return Object.fromEntries(
    [...errors].map(([key, message]) => [key.replace(/:\*:\*$/, ''), message])
  );
};

export const proposedItems = (items: readonly PortalItem[]) =>
  items.map(item => ({
    attribute_id: item.attribute_id,
    locale: item.locale,
    catalog: '*',
    channel: '*',
    value: item.value ?? null
  }));

export const requireOpen = (request: DataRequestDb) => {
  if (request.status !== 'open')
    throw new ORPCError('CONFLICT', { message: 'This request is closed' });
};

export const requireNotPending = (status: ChangeRequestDb['status'] | undefined) => {
  if (status === 'pending')
    throw new ORPCError('CONFLICT', {
      message: 'What you sent for this record still waits for review'
    });
};

/** One transaction for the change request and its link, shared by both submission paths. */
export const submitPortalRecord = async (
  db: DatabaseAdapter,
  userId: string,
  requestId: string,
  entityId: string,
  items: readonly PortalItem[]
) =>
  db.core.transaction(async tx => {
    const { request, supplier } = await requireRequest(tx, userId, requestId, true);
    const link = await checkItems(tx, request, entityId, items);
    const actor = { workspaceId: request.workspace_id, userId, access: PORTAL_ACCESS };
    const proposed = proposedItems(items);

    const earlier =
      link.change_request_id === null
        ? null
        : await tx.changeRequests.getRequest(request.workspace_id, link.change_request_id);
    requireNotPending(earlier?.status);
    // What the same person sent before is replaced; anything else starts a new submission
    const reuse =
      earlier !== null &&
      earlier.author === userId &&
      ['draft', 'rejected', 'withdrawn'].includes(earlier.status);

    let status: ChangeRequestDb['status'];
    if (reuse) {
      if (earlier.status !== 'draft') await reopenRequest(tx, actor, earlier.id);
      await updateDraft(tx, actor, earlier.id, { items: proposed });
      status = (await submitRequest(tx, actor, earlier.id)).request.status;
    } else {
      const created = await createRequest(tx, actor, {
        entity_id: entityId,
        title: `${supplier.name}: ${request.name}`,
        items: proposed,
        submit: true
      });
      await tx.suppliers.setDataRequestChange(request.id, entityId, created.request.id);
      status = created.request.status;
    }
    return { status };
  });
