import { type Catalog, catalogsContract } from '@hyllahq/api-types/catalogsContract';
import { scopeOf } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { toEntity } from '../entities/entitiesOrpc';
import { recordCatalogs, visibleTo } from '../workspace/recordAccess';
import type { CatalogDb } from './db/catalogsDatabase';
import { assortmentSettings, changeAssortment } from './assortmentService';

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

const assortmentContext = (context: Context, workspace: string) => ({
  ...auditContextOf(context.event, workspace),
  access: context.event.context.access!
});

const router = base.router({
  catalogs: {
    list: catalogs.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.catalogs.listCatalogs(input.workspace)).map(toCatalog);
    }),

    sizes: catalogs.sizes.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      const scope = scopeOf(context.event.context.access!, 'data.view');
      const reach = scope === 'all' ? [] : [scope];
      const sizes = [];
      for (const { code } of await context.db.catalogs.listCatalogs(workspace)) {
        sizes.push({
          catalog: code,
          records: await context.db.catalogs.countRecords(workspace, [[code], ...reach])
        });
      }
      return { records: await context.db.catalogs.countRecords(workspace, reach), catalogs: sizes };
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
      await requireEntity(context.db, input.workspace, input.id);
      const codes = await recordCatalogs(context.db, input.workspace, input.id);
      return (await context.db.catalogs.listCatalogs(input.workspace))
        .filter(catalog => codes?.includes(catalog.code))
        .map(toCatalog);
    }),

    settings: assortment.settings.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return assortmentSettings(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
    }),
    set: assortment.set.handler(async ({ input, context }) => {
      await context.db.core.transaction(tx =>
        changeAssortment(
          tx,
          assortmentContext(context, input.workspace),
          input.id,
          input.catalog,
          input.mode
        )
      );
      return { ok: true };
    }),
    add: assortment.add.handler(async ({ input, context }) =>
      toCatalog(
        await context.db.core.transaction(tx =>
          changeAssortment(
            tx,
            assortmentContext(context, input.workspace),
            input.id,
            input.catalog_code,
            'include'
          )
        )
      )
    ),
    remove: assortment.remove.handler(async ({ input, context }) => {
      await context.db.core.transaction(tx =>
        changeAssortment(
          tx,
          assortmentContext(context, input.workspace),
          input.id,
          input.catalog,
          'exclude',
          { requireExisting: true }
        )
      );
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
