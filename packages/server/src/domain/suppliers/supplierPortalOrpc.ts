import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import type { Access } from '@hyllahq/api-types/permissions';
import { type PortalItem, supplierPortalContract } from '@hyllahq/api-types/supplierPortalContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found } from '../../utils/orpcHelpers';
import {
  createRequest,
  rehearse,
  reopenRequest,
  submitRequest,
  updateDraft
} from '../changeRequests/changeRequestService';
import type {
  ChangeRequestDb,
  ChangeRequestItemDb
} from '../changeRequests/db/changeRequestsDatabase';
import { keyOf } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import { progressOf, requestEntitiesOf, submissionsOf } from './dataRequests';
import type { DataRequestDb, SupplierDb } from './db/suppliersDatabase';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(supplierPortalContract).$context<Context>().use(enforceAccess);

/**
 * What the portal acts as when it hands what a supplier sends to the change requests. A person of
 * a supplier has no grants, so the portal holds them to the request itself before this is used:
 * only the records and values asked for.
 */
const PORTAL_ACCESS: Access = {
  isAdmin: false,
  grants: [{ capabilities: ['workspace.view', 'data.view', 'data.edit'] }]
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The suppliers the person belongs to; refuses anyone who belongs to none. */
const suppliersOf = async (db: DatabaseAdapter, userId: string) => {
  const suppliers = await db.suppliers.listSuppliersOfUser(userId);
  if (suppliers.length === 0) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not belong to a supplier' });
  }
  return suppliers;
};

/** A data request of one of the person's suppliers. Others are not told they exist. */
const requireRequest = async (
  db: DatabaseAdapter,
  userId: string,
  id: string
): Promise<{ request: DataRequestDb; supplier: SupplierDb }> => {
  const suppliers = await suppliersOf(db, userId);
  const request = await db.suppliers.getDataRequest(id);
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
const checkItems = async (
  db: DatabaseAdapter,
  request: DataRequestDb,
  entityId: string,
  items: readonly PortalItem[]
) => {
  if (request.status !== 'open') {
    throw new ORPCError('CONFLICT', { message: 'This request is closed' });
  }
  const entities = await requestEntitiesOf(db, request);
  if (!entities.some(entity => entity.entity_id === entityId)) {
    throw new ORPCError('NOT_FOUND', { message: 'Record not found in this request' });
  }
  const attributes = new Map(
    (await db.attributes.listAttributes(request.workspace_id, false))
      .filter(attribute => request.attribute_ids.includes(attribute.id))
      .map(attribute => [attribute.id, attribute])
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
  return entities.find(entity => entity.entity_id === entityId)!;
};

const toStoredItems = (requestId: string, items: readonly PortalItem[]): ChangeRequestItemDb[] =>
  items.map(item => ({
    request_id: requestId,
    attribute_id: item.attribute_id,
    locale: toStored(item.locale),
    catalog: '',
    channel: '',
    value: item.value ?? null,
    base_value: null
  }));

/** The messages by `attribute:locale` for the values that would be refused. */
const errorsOf = async (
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

const SENT = new Set(['draft', 'pending', 'rejected', 'withdrawn']);

const router = base.router({
  supplierPortal: {
    requests: base.supplierPortal.requests.handler(async ({ context }) => {
      const { db } = context;
      const suppliers = await suppliersOf(db, context.event.context.user.id);
      const result = [];
      for (const request of await db.suppliers.listDataRequestsOf(suppliers.map(s => s.id))) {
        const entities = await requestEntitiesOf(db, request);
        const progress = progressOf(
          entities,
          await submissionsOf(db, request.workspace_id, entities)
        );
        result.push({
          id: request.id,
          workspace: request.workspace_id,
          workspace_name: (await db.workspaces.getWorkspace(request.workspace_id))?.name ?? '',
          supplier_name: suppliers.find(s => s.id === request.supplier_id)?.name ?? '',
          name: request.name,
          due_date: request.due_date,
          status: request.status,
          product_count: progress.product_count,
          sent_count: progress.sent_count,
          rejected_count: progress.rejected_count
        });
      }
      return result;
    }),

    request: base.supplierPortal.request.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request, supplier } = await requireRequest(db, userId, input.request_id);
      const ws = request.workspace_id;

      const attributes = (await db.attributes.listAttributes(ws, false)).filter(attribute =>
        request.attribute_ids.includes(attribute.id)
      );
      const entities = await requestEntitiesOf(db, request);
      const submissions = await submissionsOf(db, ws, entities);
      const progress = progressOf(entities, submissions);
      const titles = await readTitles(
        db,
        ws,
        entities.map(entity => entity.entity_id)
      );

      const products = [];
      for (const entity of entities) {
        const submission: ChangeRequestDb | undefined = submissions.get(entity.entity_id);
        let values: {
          attribute_id: string;
          locale: string;
          value: unknown;
          current: boolean;
        }[] = [];
        let errors: Record<string, string> = {};
        if (submission !== undefined && SENT.has(submission.status)) {
          const items = await db.changeRequests.listItems(submission.id);
          values = items.map(item => ({
            attribute_id: item.attribute_id,
            locale: toApi(item.locale),
            value: item.value ?? null,
            current: false
          }));
          if (submission.status === 'rejected') {
            errors = await errorsOf(db, request, userId, entity.entity_id, items);
          }
        } else {
          for (const attribute of attributes) {
            for (const locale of attribute.localizable ? request.locales : ['*']) {
              const candidate = await db.values.getCandidate(
                keyOf(ws, {
                  entityId: entity.entity_id,
                  attributeId: attribute.id,
                  locale: toStored(locale),
                  channel: '',
                  source: UI_SOURCE
                })
              );
              if (candidate !== null && candidate.state !== 'rejected') {
                values.push({
                  attribute_id: attribute.id,
                  locale,
                  value: candidate.value ?? null,
                  current: true
                });
              }
            }
          }
        }
        products.push({
          id: entity.entity_id,
          title: titles.get(entity.entity_id) ?? entity.entity_id,
          values,
          submission:
            submission === undefined
              ? null
              : {
                  status: submission.status,
                  comment: submission.decision_comment,
                  errors,
                  decided_at: submission.decided_at?.toISOString() ?? null
                }
        });
      }

      return {
        id: request.id,
        workspace: ws,
        workspace_name: (await db.workspaces.getWorkspace(ws))?.name ?? '',
        supplier_name: supplier.name,
        name: request.name,
        due_date: request.due_date,
        status: request.status,
        product_count: progress.product_count,
        sent_count: progress.sent_count,
        rejected_count: progress.rejected_count,
        instructions: request.instructions,
        attributes: attributes.map(attribute => ({
          id: attribute.id,
          code: attribute.code,
          label: attribute.label,
          description: attribute.description,
          type: attribute.type,
          config: attribute.config,
          localizable: attribute.localizable
        })),
        locales: request.locales,
        products
      };
    }),

    validate: base.supplierPortal.validate.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request } = await requireRequest(db, userId, input.request_id);
      await checkItems(db, request, input.entity_id, input.items);
      return {
        errors: await errorsOf(db, request, userId, input.entity_id, toStoredItems('', input.items))
      };
    }),

    submit: base.supplierPortal.submit.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request, supplier } = await requireRequest(db, userId, input.request_id);
      const link = await checkItems(db, request, input.entity_id, input.items);
      const actor = { workspaceId: request.workspace_id, userId, access: PORTAL_ACCESS };
      const proposed = input.items.map(item => ({
        attribute_id: item.attribute_id,
        locale: item.locale,
        catalog: '*',
        channel: '*',
        value: item.value ?? null
      }));

      const earlier =
        link.change_request_id === null
          ? null
          : await db.changeRequests.getRequest(request.workspace_id, link.change_request_id);
      if (earlier?.status === 'pending') {
        throw new ORPCError('CONFLICT', {
          message: 'What you sent for this record still waits for review'
        });
      }
      // What the same person sent before is replaced; anything else starts a new submission
      const reuse =
        earlier !== null &&
        earlier.author === userId &&
        ['draft', 'rejected', 'withdrawn'].includes(earlier.status);

      let status: ChangeRequestDb['status'];
      if (reuse) {
        if (earlier.status !== 'draft') await reopenRequest(db, actor, earlier.id);
        await updateDraft(db, actor, earlier.id, { items: proposed });
        status = (await submitRequest(db, actor, earlier.id)).request.status;
      } else {
        const created = await createRequest(db, actor, {
          entity_id: input.entity_id,
          title: `${supplier.name}: ${request.name}`,
          items: proposed,
          submit: true
        });
        await db.suppliers.setDataRequestChange(request.id, input.entity_id, created.request.id);
        status = created.request.status;
      }
      return { status };
    })
  }
});

export const createSupplierPortalHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));
