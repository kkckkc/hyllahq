import { type Catalog, catalogsContract } from '@hyllahq/api-types/catalogsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { recordEntityEvent } from '../entities/entityAudit';
import { toEntity } from '../entities/entitiesOrpc';
import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import { rootOf, visibleTo } from '../workspace/recordAccess';
import type { CatalogDb } from './db/catalogsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(catalogsContract).$context<Context>().use(enforceAccess);

const toCatalog = ({ workspace_id, created_at: _created, ...catalog }: CatalogDb): Catalog => ({
  ...catalog,
  workspace: workspace_id
});

/** Logs a change to a catalog in the transaction that makes it. */
const auditCatalog = (
  tx: DatabaseAdapter,
  context: Context,
  workspace: string,
  action: 'create' | 'update' | 'delete',
  before: CatalogDb | undefined,
  after: CatalogDb | undefined
) => {
  const catalog = (after ?? before)!;
  return recordAudit(tx, auditContextOf(context.event, workspace), [
    {
      kind: 'catalog',
      targetId: catalog.code,
      label: catalog.label,
      action,
      old: before && snapshot(before),
      new: after && snapshot(after)
    }
  ]);
};

const catalogs = base.catalogs;
const assortment = base.assortment;

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) =>
  found(await db.entities.getEntity(workspace, id), 'Entity not found');

const requireCatalog = async (db: DatabaseAdapter, workspace: string, code: string) =>
  found(await db.catalogs.getCatalog(workspace, code), 'Catalog not found');

const catalogInUse = () =>
  new ORPCError('CONFLICT', {
    message: 'A channel, category tree, record, value or member still belongs to the catalog'
  });

/** A user whose access is limited to some catalogs can only add records to, or take them from, those. */
const requireCatalogReach = (access: Access, catalog: string) => {
  const reach = scopeOf(access, 'data.edit');
  if (reach !== 'all' && !reach.includes(catalog)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to that catalog'
    });
  }
};

const codesOf = async (db: DatabaseAdapter, workspace: string, entityId: string) =>
  (await db.catalogs.listForEntity(workspace, entityId)).map(catalog => catalog.code);

const router = base.router({
  catalogs: {
    list: catalogs.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.catalogs.listCatalogs(input.workspace)).map(toCatalog);
    }),

    create: catalogs.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const catalog: CatalogDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        created_at: new Date()
      };
      await orConflict(
        context.db.core.transaction(async tx => {
          await tx.catalogs.createCatalog(catalog);
          await auditCatalog(tx, context, input.workspace, 'create', undefined, catalog);
        }),
        'Catalog'
      );
      return toCatalog(catalog);
    }),

    update: catalogs.update.handler(async ({ input, context }) => {
      const existing = found(
        await context.db.catalogs.getCatalog(input.workspace, input.catalog),
        'Catalog not found'
      );
      const updated: CatalogDb = {
        ...existing,
        label: input.label ?? existing.label
      };
      await context.db.core.transaction(async tx => {
        await tx.catalogs.updateCatalog(input.workspace, input.catalog, updated);
        await auditCatalog(tx, context, input.workspace, 'update', existing, updated);
      });
      return toCatalog(updated);
    }),

    delete: catalogs.delete.handler(async ({ input, context }) => {
      const existing = await requireCatalog(context.db, input.workspace, input.catalog);
      if (await context.db.catalogs.isCatalogInUse(input.workspace, input.catalog)) {
        throw catalogInUse();
      }
      await context.db.core.transaction(async tx => {
        const deleted = await tx.catalogs
          .deleteCatalog(input.workspace, input.catalog)
          .catch(error => {
            if (error instanceof DatabaseError && error.code === 'foreign') throw catalogInUse();
            throw error;
          });
        if (!deleted) throw new ORPCError('NOT_FOUND', { message: 'Catalog not found' });
        await auditCatalog(tx, context, input.workspace, 'delete', existing, undefined);
      });
      return { ok: true };
    }),

    entities: catalogs.entities.handler(async ({ input, context }) => {
      await requireCatalog(context.db, input.workspace, input.catalog);
      const ids = await context.db.catalogs.listEntityIds(input.workspace, input.catalog);
      const loaded = await Promise.all(
        ids.map(id => context.db.entities.getEntity(input.workspace, id))
      );
      const present = loaded.flatMap(entity => (entity ? [entity] : []));
      const { access } = context.event.context;
      return (await visibleTo(context.db, access!, present)).map(toEntity);
    })
  },

  assortment: {
    list: assortment.list.handler(async ({ input, context }) => {
      const entity = await requireEntity(context.db, input.workspace, input.id);
      const root = await rootOf(context.db, entity);
      return (await context.db.catalogs.listForEntity(input.workspace, root.id)).map(toCatalog);
    }),

    add: assortment.add.handler(({ input, context }) =>
      context.db.core.transaction(async tx => {
        await tx.catalogs.lockAssortment(input.workspace, input.id);
        const entity = await requireEntity(tx, input.workspace, input.id);
        if (entity.parent_id !== null) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'A variant is in the catalogs of its root, so it cannot be added to a catalog'
          });
        }
        const catalog = await requireCatalog(tx, input.workspace, input.catalog_code);
        requireCatalogReach(context.event.context.access!, catalog.code);
        const before = await codesOf(tx, input.workspace, entity.id);
        const added = await tx.catalogs.addToCatalog(
          input.workspace,
          entity.id,
          catalog.code,
          new Date()
        );
        if (added) {
          await recordEntityEvent(
            tx,
            auditContextOf(context.event, input.workspace),
            'update',
            entity,
            entity,
            { before, after: [...before, catalog.code] }
          );
        }
        return toCatalog(catalog);
      })
    ),

    remove: assortment.remove.handler(async ({ input, context }) => {
      await context.db.core.transaction(async tx => {
        await tx.catalogs.lockAssortment(input.workspace, input.id);
        const entity = await requireEntity(tx, input.workspace, input.id);
        requireCatalogReach(context.event.context.access!, input.catalog);
        const before = await codesOf(tx, input.workspace, entity.id);
        const removed = await tx.catalogs.removeFromCatalog(
          input.workspace,
          entity.id,
          input.catalog
        );
        if (!removed)
          throw new ORPCError('NOT_FOUND', {
            message: 'The record is not in the catalog'
          });
        await recordEntityEvent(
          tx,
          auditContextOf(context.event, input.workspace),
          'update',
          entity,
          entity,
          { before, after: before.filter(code => code !== input.catalog) }
        );
      });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as catalogsRouter };

export const createCatalogsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
