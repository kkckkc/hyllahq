import { type Catalog, catalogsContract } from '@hyllahq/api-types/catalogsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { requireSchemaEdit } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type { CatalogDb } from './db/catalogsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(catalogsContract).$context<Context>();

const toCatalog = ({ workspace_id, created_at: _created, ...catalog }: CatalogDb): Catalog => ({
  ...catalog,
  workspace: workspace_id
});

const catalogs = base.catalogs;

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
        throw new ORPCError('CONFLICT', { message: 'A channel still belongs to the catalog' });
      }
      await context.db.catalogs.deleteCatalog(input.workspace, input.catalog);
      return { ok: true };
    })
  }
});

export const createCatalogsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
