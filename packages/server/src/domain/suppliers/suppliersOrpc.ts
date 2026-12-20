import { randomUUID } from 'node:crypto';
import {
  type DataRequest,
  type Supplier,
  suppliersContract
} from '@hyllahq/api-types/suppliersContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import { isEmailAvailable } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { INVITE_TTL_MS } from '../auth/authLinks';
import type { InviteDb } from '../auth/db/authDatabase';
import { recordSecurityEvent } from '../auth/securityEvents';
import { inviteEmailJob } from '../email/emailJobs';
import { enqueueJob } from '../jobs/enqueueJob';
import { readTitles } from '../variants/variantTree';
import {
  eligibleRequestEntities,
  progressOf,
  requestEntitiesOf,
  submissionsOf
} from './dataRequests';
import type { DataRequestDb, SupplierDb } from './db/suppliersDatabase';
import { templateCsv } from './supplierTemplate';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(suppliersContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

export const SUPPLIER_SOURCE_PREFIX = 'supplier:';

const toSupplier = async (db: DatabaseAdapter, supplier: SupplierDb): Promise<Supplier> => {
  const counts = (await db.suppliers.countsOf([supplier.id]))[0];
  return {
    id: supplier.id,
    code: supplier.code,
    name: supplier.name,
    source: `${SUPPLIER_SOURCE_PREFIX}${supplier.code}`,
    product_count: counts?.product_count ?? 0,
    user_count: counts?.user_count ?? 0,
    created_at: supplier.created_at.toISOString()
  };
};

const toDataRequest = async (db: DatabaseAdapter, request: DataRequestDb): Promise<DataRequest> => {
  const entities = await requestEntitiesOf(db, request);
  const submissions = await submissionsOf(db, request.workspace_id, entities);
  return {
    id: request.id,
    supplier_id: request.supplier_id,
    name: request.name,
    instructions: request.instructions,
    due_date: request.due_date,
    attribute_ids: request.attribute_ids,
    locales: request.locales,
    status: request.status,
    ...progressOf(entities, submissions),
    created_at: request.created_at.toISOString()
  };
};

const requireSupplier = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.suppliers.getSupplier(workspace, id), 'Supplier not found');
};

const requireDataRequest = async (
  db: DatabaseAdapter,
  supplier: SupplierDb,
  id: string
): Promise<DataRequestDb> => {
  const request = await db.suppliers.getDataRequest(id);
  return found(request?.supplier_id === supplier.id ? request : null, 'Data request not found');
};

const toInvite = (invite: InviteDb) => ({
  id: invite.id,
  email: invite.email,
  status:
    invite.status === 'declined'
      ? ('declined' as const)
      : invite.expires_at <= new Date()
        ? ('expired' as const)
        : ('pending' as const),
  expires_at: invite.expires_at.toISOString()
});

const router = base.router({
  suppliers: {
    list: base.suppliers.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const suppliers = await context.db.suppliers.listSuppliers(input.workspace);
      const counts = new Map(
        (await context.db.suppliers.countsOf(suppliers.map(supplier => supplier.id))).map(count => [
          count.supplier_id,
          count
        ])
      );
      return suppliers.map(supplier => ({
        id: supplier.id,
        code: supplier.code,
        name: supplier.name,
        source: `${SUPPLIER_SOURCE_PREFIX}${supplier.code}`,
        product_count: counts.get(supplier.id)?.product_count ?? 0,
        user_count: counts.get(supplier.id)?.user_count ?? 0,
        created_at: supplier.created_at.toISOString()
      }));
    }),

    create: base.suppliers.create.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const now = new Date();
      const supplier: SupplierDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        code: input.code,
        name: input.name,
        created_at: now,
        updated_at: now
      };
      await orConflict(db.suppliers.createSupplier(supplier), 'Supplier');
      return toSupplier(db, supplier);
    }),

    update: base.suppliers.update.handler(async ({ input, context }) => {
      const { db } = context;
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const updated = { ...supplier, name: input.name, updated_at: new Date() };
      await db.suppliers.updateSupplier(updated);
      return toSupplier(db, updated);
    }),

    delete: base.suppliers.delete.handler(async ({ input, context }) => {
      const supplier = await requireSupplier(context.db, input.workspace, input.supplier_id);
      await context.db.suppliers.deleteSupplier(input.workspace, supplier.id);
      return { ok: true };
    }),

    users: base.suppliers.users.handler(async ({ input, context }) => {
      const { db } = context;
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const users = [];
      for (const id of await db.suppliers.listSupplierUserIds(supplier.id)) {
        const user = await db.auth.getUser(id);
        if (user !== null) {
          users.push({ id: user.id, display_name: user.display_name, email: user.email });
        }
      }
      const invites = await db.auth.listSupplierInvites(supplier.id);
      return { users, invites: invites.map(toInvite) };
    }),

    invite: base.suppliers.invite.handler(async ({ input, context }) => {
      const { db } = context;
      if (!isEmailAvailable(context.config)) {
        throw badRequest('Email is not set up on this server');
      }
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const existing = await db.auth.getUserByEmail(input.email);
      if (existing !== null) {
        if ((await db.workspaces.listUserGrants(existing.id)).length > 0 || existing.is_admin) {
          throw new ORPCError('CONFLICT', {
            message: 'This person already has access to a workspace and cannot be a supplier'
          });
        }
        if ((await db.suppliers.listSupplierUserIds(supplier.id)).includes(existing.id)) {
          throw new ORPCError('CONFLICT', {
            message: 'This person already belongs to the supplier'
          });
        }
      }
      const now = new Date();
      const invite: InviteDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        email: input.email,
        roles: [],
        scoped_roles: [],
        token_hash: null,
        status: 'pending',
        invited_by: context.event.context.user.id,
        created_at: now,
        expires_at: new Date(now.getTime() + INVITE_TTL_MS),
        sent_at: null,
        send_failed: false,
        supplier_id: supplier.id
      };
      await db.core.transaction(async tx => {
        const pending = await tx.auth.getPendingInvite(input.workspace, input.email);
        if (pending && pending.expires_at > now) {
          throw new ORPCError('CONFLICT', { message: 'This address already has a pending invite' });
        }
        if (pending) await tx.auth.closeInvite(pending.id, 'revoked');
        await tx.auth.createInvite(invite);
        await enqueueJob(tx, inviteEmailJob, { inviteId: invite.id });
      });
      await recordSecurityEvent(db, {
        workspaceId: input.workspace,
        type: 'invite_created',
        username: input.email,
        user_id: null,
        actor_user_id: context.event.context.user.id,
        client_ip: null
      });
      return toInvite(invite);
    }),

    revokeInvite: base.suppliers.revokeInvite.handler(async ({ input, context }) => {
      const { db } = context;
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const invite = await db.auth.getInvite(input.invite_id);
      const open = invite?.status === 'pending' || invite?.status === 'declined';
      found(open && invite.supplier_id === supplier.id ? invite : null, 'Invite not found');
      await db.auth.closeInvite(input.invite_id, 'revoked', ['pending', 'declined']);
      return { ok: true };
    }),

    removeUser: base.suppliers.removeUser.handler(async ({ input, context }) => {
      const supplier = await requireSupplier(context.db, input.workspace, input.supplier_id);
      await context.db.suppliers.removeSupplierUser(supplier.id, input.user_id);
      return { ok: true };
    }),

    products: base.suppliers.products.handler(async ({ input, context }) => {
      const { db } = context;
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const ids = await db.suppliers.listSupplierProductIds(supplier.id);
      const titles = await readTitles(db, input.workspace, ids);
      return ids.map(id => ({ id, title: titles.get(id) ?? id }));
    }),

    setProducts: base.suppliers.setProducts.handler(async ({ input, context }) => {
      const { db } = context;
      const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
      const ids = [...new Set(input.entity_ids)];
      const known = new Set(
        (await db.entities.getEntities(input.workspace, ids)).map(entity => entity.id)
      );
      const unknown = ids.find(id => !known.has(id));
      if (unknown !== undefined) throw badRequest(`Record ${unknown} was not found`);
      await db.core.transaction(async tx => {
        await tx.suppliers.removeSupplierProductsExcept(supplier.id, ids);
        await tx.suppliers.addSupplierProducts(supplier.id, ids);
      });
      return { count: ids.length };
    }),

    requests: {
      list: base.suppliers.requests.list.handler(async ({ input, context }) => {
        const { db } = context;
        const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
        return Promise.all(
          (await db.suppliers.listDataRequests(supplier.id)).map(request =>
            toDataRequest(db, request)
          )
        );
      }),

      create: base.suppliers.requests.create.handler(async ({ input, context }) => {
        const { db } = context;
        const supplier = await requireSupplier(db, input.workspace, input.supplier_id);

        const attributes = new Map(
          (await db.attributes.listAttributes(input.workspace, false)).map(attribute => [
            attribute.id,
            attribute
          ])
        );
        const attributeIds = [...new Set(input.attribute_ids)];
        const missing = attributeIds.find(id => !attributes.has(id));
        if (missing !== undefined) throw badRequest(`Attribute ${missing} was not found`);

        const locales = [...new Set(input.locales)];
        const known = new Set((await db.locales.listLocales(input.workspace)).map(l => l.code));
        const unknownLocale = locales.find(code => !known.has(code));
        if (unknownLocale !== undefined) throw badRequest(`Locale ${unknownLocale} was not found`);
        if (locales.length === 0 && attributeIds.some(id => attributes.get(id)?.localizable)) {
          throw badRequest(
            'Give the locales to ask for, as some of the attributes differ per locale'
          );
        }

        const own = await db.suppliers.listSupplierProductIds(supplier.id);
        const entityIds =
          input.entity_ids === null
            ? own
            : [
                ...new Set(await db.suppliers.filterSupplierProducts(supplier.id, input.entity_ids))
              ];
        if (input.entity_ids !== null && entityIds.length !== new Set(input.entity_ids).size) {
          throw badRequest('Only records of the supplier can be asked for');
        }
        if (entityIds.length === 0) throw badRequest('The supplier has no records to ask for');

        const now = new Date();
        const request: DataRequestDb = {
          id: randomUUID(),
          workspace_id: input.workspace,
          supplier_id: supplier.id,
          name: input.name,
          instructions: input.instructions,
          due_date: input.due_date,
          attribute_ids: attributeIds,
          locales,
          status: 'open',
          created_by: context.event.context.user.id,
          created_at: now,
          updated_at: now
        };
        await db.core.transaction(tx => tx.suppliers.createDataRequest(request, entityIds));
        return toDataRequest(db, request);
      }),

      close: base.suppliers.requests.close.handler(async ({ input, context }) => {
        const { db } = context;
        const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
        const request = await requireDataRequest(db, supplier, input.request_id);
        const closed: DataRequestDb = { ...request, status: 'closed', updated_at: new Date() };
        await db.suppliers.updateDataRequest(closed);
        return toDataRequest(db, closed);
      }),

      template: base.suppliers.requests.template.handler(async ({ input, context }) => {
        const { db } = context;
        const supplier = await requireSupplier(db, input.workspace, input.supplier_id);
        const request = await requireDataRequest(db, supplier, input.request_id);
        const attributes = (await db.attributes.listAttributes(input.workspace, false)).filter(
          attribute => request.attribute_ids.includes(attribute.id)
        );
        const ids = (await eligibleRequestEntities(db, request)).map(entity => entity.entity_id);
        const titles = await readTitles(db, input.workspace, ids);
        return {
          filename: `${supplier.code}-${request.id.slice(0, 8)}.csv`,
          content: templateCsv(
            attributes,
            request.locales,
            ids.map(id => ({ id, title: titles.get(id) ?? id }))
          )
        };
      })
    }
  }
});

export const createSuppliersHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));
