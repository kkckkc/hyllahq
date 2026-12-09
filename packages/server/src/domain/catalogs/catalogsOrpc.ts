import { type Catalog, catalogsContract } from '@hyllahq/api-types/catalogsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { requireDataEdit, requireSchemaEdit } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { recordEntityEvent } from '../entities/entityAudit';
import { toEntity } from '../entities/entitiesOrpc';
import type { CatalogDb } from './db/catalogsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(catalogsContract).$context<Context>();

const toCatalog = ({ workspace_id, created_at: _created, ...catalog }: CatalogDb): Catalog => ({
  ...catalog,
  workspace: workspace_id
});

const catalogs = base.catalogs;
const assortment = base.assortment;

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) =>
  found(await db.entities.getEntity(workspace, id), 'Entity not found');

const requireCatalog = async (db: DatabaseAdapter, workspace: string, code: string) =>
  found(await db.catalogs.getCatalog(workspace, code), 'Catalog not found');

/** A variant is in the catalogs of the root of its tree. */
const rootOf = async (db: DatabaseAdapter, entity: EntityDb): Promise<EntityDb> => {
  let current = entity;
  while (current.parent_id !== null) {
    current = found(
      await db.entities.getEntity(entity.workspace_id, current.parent_id),
      'Entity not found'
    );
  }
  return current;
};

const codesOf = async (db: DatabaseAdapter, workspace: string, entityId: string) =>
  (await db.catalogs.listForEntity(workspace, entityId)).map(catalog => catalog.code);

const router = base.router({
  catalogs: {
    list: catalogs.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.catalogs.listCatalogs(input.workspace)).map(toCatalog);
    }),

    create: catalogs.create.use(requireSchemaEdit).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const catalog: CatalogDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        created_at: new Date()
      };
      await orConflict(context.db.catalogs.createCatalog(catalog), 'Catalog');
      return toCatalog(catalog);
    }),

    update: catalogs.update.use(requireSchemaEdit).handler(async ({ input, context }) => {
      const existing = found(
        await context.db.catalogs.getCatalog(input.workspace, input.catalog),
        'Catalog not found'
      );
      const updated: CatalogDb = { ...existing, label: input.label ?? existing.label };
      await context.db.catalogs.updateCatalog(input.workspace, input.catalog, updated);
      return toCatalog(updated);
    }),

    delete: catalogs.delete.use(requireSchemaEdit).handler(async ({ input, context }) => {
      found(
        await context.db.catalogs.getCatalog(input.workspace, input.catalog),
        'Catalog not found'
      );
      if (await context.db.catalogs.isCatalogInUse(input.workspace, input.catalog)) {
        throw new ORPCError('CONFLICT', {
          message: 'A channel, category tree or record still belongs to the catalog'
        });
      }
      await context.db.catalogs.deleteCatalog(input.workspace, input.catalog);
      return { ok: true };
    }),

    entities: catalogs.entities.handler(async ({ input, context }) => {
      await requireCatalog(context.db, input.workspace, input.catalog);
      const ids = await context.db.catalogs.listEntityIds(input.workspace, input.catalog);
      const loaded = await Promise.all(
        ids.map(id => context.db.entities.getEntity(input.workspace, id))
      );
      return loaded.flatMap(entity => (entity ? [toEntity(entity)] : []));
    })
  },

  assortment: {
    list: assortment.list.handler(async ({ input, context }) => {
      const entity = await requireEntity(context.db, input.workspace, input.id);
      const root = await rootOf(context.db, entity);
      return (await context.db.catalogs.listForEntity(input.workspace, root.id)).map(toCatalog);
    }),

    add: assortment.add.use(requireDataEdit).handler(async ({ input, context }) => {
      const entity = await requireEntity(context.db, input.workspace, input.id);
      if (entity.parent_id !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'A variant is in the catalogs of its root, so it cannot be added to a catalog'
        });
      }
      const catalog = await requireCatalog(context.db, input.workspace, input.catalog_code);
      await context.db.core.transaction(async tx => {
        const before = await codesOf(tx, input.workspace, entity.id);
        if (before.includes(catalog.code)) return;
        await tx.catalogs.addToCatalog(input.workspace, entity.id, catalog.code, new Date());
        await recordEntityEvent(
          tx,
          { workspaceId: input.workspace, actor: context.event.context.user.id },
          'update',
          entity,
          entity,
          { before, after: [...before, catalog.code] }
        );
      });
      return toCatalog(catalog);
    }),

    remove: assortment.remove.use(requireDataEdit).handler(async ({ input, context }) => {
      const entity = await requireEntity(context.db, input.workspace, input.id);
      await context.db.core.transaction(async tx => {
        const before = await codesOf(tx, input.workspace, entity.id);
        const removed = await tx.catalogs.removeFromCatalog(
          input.workspace,
          entity.id,
          input.catalog
        );
        if (!removed)
          throw new ORPCError('NOT_FOUND', { message: 'The record is not in the catalog' });
        await recordEntityEvent(
          tx,
          { workspaceId: input.workspace, actor: context.event.context.user.id },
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

export const createCatalogsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
