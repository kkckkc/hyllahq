import {
  type Catalog,
  type CatalogCriterion,
  type CatalogExceptionInput,
  catalogsContract
} from '@hyllahq/api-types/catalogsContract';
import { scopeOf } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { refreshAllCompleteness } from '../completeness/completenessService';
import { markReadinessStale } from '../readiness/markStale';
import { recordAudit, snapshot } from '../audit/auditService';
import { toEntity } from '../entities/entitiesOrpc';
import { requireDirectEdit } from '../merges/directEdit';
import { reachedSearch } from '../entities/searchReach';
import { requireNoCycle } from '../filters/criteriaGraph';
import { filterProblems, requireWorkingFilter } from '../filters/filterProblems';
import { isDeferred } from '../../utils/deferredRefresh';
import { catalogOverview } from './catalogOverview';
import { previewCatalogRules } from './catalogRulePreview';
import { criterionFor, handOver, reconcileCatalog } from './catalogRules';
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

const uniqueCodes = (codes: readonly string[]) => [...new Set(codes)].sort();

/** The locales are all that a catalog refers to when it is saved; an unknown one is the caller's mistake. */
const orUnknownLocale = (error: unknown): never => {
  if (error instanceof DatabaseError && error.code === 'foreign') {
    throw new ORPCError('BAD_REQUEST', { message: 'A locale of the catalog was not found' });
  }
  throw error;
};

const sameCodes = (a: readonly string[], b: readonly string[]) => a.join() === b.join();

/** Has what the channels that follow the catalog publish worked out again after its market changed. */
const refreshFollowers = async (
  tx: DatabaseAdapter,
  workspace: string,
  before: CatalogDb,
  after: CatalogDb
) => {
  const locales = !sameCodes(before.locale_codes, after.locale_codes);
  const currencies = !sameCodes(before.currency_codes, after.currency_codes);
  if (!locales && !currencies) return;
  const channels = (await tx.locales.listChannels(workspace)).filter(
    channel => channel.catalog_code === after.code
  );
  const rescored = locales && channels.some(channel => channel.locales_from === 'catalog');
  if (rescored || (currencies && channels.some(one => one.currencies_from === 'catalog'))) {
    await markReadinessStale(tx, workspace);
  }
  // The locales a channel serves decide what its records are scored on
  if (rescored) await refreshAllCompleteness(tx, workspace);
};

const catalogInUse = () =>
  new ORPCError('CONFLICT', {
    message: 'A channel, category tree, record, value or member still belongs to the catalog'
  });

const assortmentContext = (context: Context, workspace: string) => ({
  ...auditContextOf(context.event, workspace),
  access: context.event.context.access!
});

/** Conditions can be saved when their record types exist and each of them can be used. */
const requireCriteria = async (
  db: DatabaseAdapter,
  workspace: string,
  criteria: readonly CatalogCriterion[],
  usable = true
) => {
  for (const { entity_type_id, record_filter } of criteria) {
    if ((await db.entities.getEntityType(workspace, entity_type_id)) === null) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'The record type of the conditions was not found'
      });
    }
    if (usable) await requireWorkingFilter(db, workspace, record_filter);
  }
};

/** Sets the exceptions that are saved along with a catalog, in the transaction that saves it. */
const applyExceptions = async (
  tx: DatabaseAdapter,
  context: Context,
  catalog: CatalogDb,
  exceptions: readonly CatalogExceptionInput[]
) => {
  if (exceptions.length === 0) return;
  const workspace = catalog.workspace_id;
  const ids = exceptions.map(one => one.entity_id);
  await requireDirectEdit(tx, context.event.context.access!, workspace, ids);
  for (const entity of await tx.entities.getEntities(workspace, ids)) {
    if (criterionFor(catalog, entity) === undefined) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Only products that the catalog has conditions for can be exceptions'
      });
    }
  }
  for (const { entity_id, mode } of exceptions) {
    await changeAssortment(
      tx,
      assortmentContext(context, workspace),
      entity_id,
      catalog.code,
      mode
    );
  }
};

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

    overview: catalogs.overview.handler(async ({ input, context }) => {
      const { code } = await requireCatalog(context.db, input.workspace, input.catalog);
      return catalogOverview(context.db, context.event.context.access!, input.workspace, code);
    }),

    create: catalogs.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const catalog: CatalogDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        criteria: input.criteria,
        country: input.country ?? null,
        size_system: input.size_system ?? null,
        locale_codes: uniqueCodes(input.locale_codes ?? []),
        currency_codes: uniqueCodes(input.currency_codes ?? []),
        created_at: new Date()
      };
      if (input.criteria) await requireCriteria(context.db, input.workspace, input.criteria);
      await orConflict(
        context.db.core.transaction(async tx => {
          await tx.catalogs.createCatalog(catalog).catch(orUnknownLocale);
          await requireNoCycle(tx, input.workspace);
          await auditCatalog(tx, context, input.workspace, 'create', undefined, catalog);
          await applyExceptions(tx, context, catalog, input.exceptions);
          if (catalog.criteria && !isDeferred('smart_categories')) {
            const { actor } = auditContextOf(context.event, input.workspace);
            await reconcileCatalog(tx, input.workspace, catalog, actor);
          }
        }),
        'Catalog'
      );
      return toCatalog(catalog);
    }),

    update: catalogs.update.handler(async ({ input, context }) => {
      const { workspace } = input;
      const { criteria } = input;
      if (criteria) await requireCriteria(context.db, workspace, criteria);
      const updated = await context.db.core.transaction(async tx => {
        const existing = await requireCatalog(tx, workspace, input.catalog);
        const changed: CatalogDb = {
          ...existing,
          label: input.label ?? existing.label,
          criteria: criteria === undefined ? existing.criteria : criteria,
          country: input.country === undefined ? existing.country : input.country,
          size_system: input.size_system === undefined ? existing.size_system : input.size_system,
          locale_codes: uniqueCodes(input.locale_codes ?? existing.locale_codes),
          currency_codes: uniqueCodes(input.currency_codes ?? existing.currency_codes)
        };
        await tx.catalogs.updateCatalog(workspace, input.catalog, changed).catch(orUnknownLocale);
        await refreshFollowers(tx, workspace, existing, changed);
        await auditCatalog(tx, context, workspace, 'update', existing, changed);
        const writer = auditContextOf(context.event, workspace);
        if (criteria !== undefined) {
          await requireNoCycle(tx, workspace);
          await handOver(tx, writer, existing, changed);
        }
        await applyExceptions(tx, context, changed, input.exceptions);
        // Changed conditions move records at once, unless what they look at is still to be rebuilt
        if (criteria && !isDeferred('smart_categories')) {
          await reconcileCatalog(tx, workspace, changed, writer.actor);
        }
        return changed;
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
    }),

    previewRule: catalogs.previewRule.handler(async ({ input, context }) => {
      const { workspace, catalog, criteria, exceptions } = input;
      await requireWorkspace(context.db, workspace);
      await requireCriteria(context.db, workspace, criteria, false);
      return previewCatalogRules(
        context.db,
        context.event.context.access!,
        workspace,
        catalog === undefined ? null : await requireCatalog(context.db, workspace, catalog),
        criteria,
        exceptions
      );
    }),

    exceptions: catalogs.exceptions.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, limit, offset } = input;
      const catalog = await requireCatalog(db, workspace, input.catalog);
      const settings = (await db.catalogs.listSettings(workspace, catalog.code)).filter(
        row =>
          !row.variant &&
          !row.by_rule &&
          criterionFor(catalog, { ...row, parent_id: null }) !== undefined
      );
      const access = context.event.context.access!;
      const entities = await db.entities.getEntities(
        workspace,
        settings.map(row => row.entity_id)
      );
      const visible = new Set((await visibleTo(db, access, entities)).map(entity => entity.id));
      const seen = settings.filter(row => visible.has(row.entity_id));
      const page = seen.slice(offset, offset + limit);
      const ids = page.map(row => row.entity_id);
      const reached = await reachedSearch(db, access, workspace, {});
      const [titles, identifiers] = await Promise.all([
        db.entities.entityTitles(workspace, ids, reached),
        db.entities.primaryIdentifiersOf(workspace, ids, reached)
      ]);
      return {
        total: seen.length,
        items: page.map(({ entity_id, entity_type_id, included }) => ({
          id: entity_id,
          entity_type_id,
          title: titles.get(entity_id) ?? null,
          ...(identifiers.has(entity_id) ? { identifier: identifiers.get(entity_id) } : {}),
          mode: included ? ('include' as const) : ('exclude' as const)
        }))
      };
    }),

    problems: catalogs.problems.handler(async ({ input, context }) => {
      const { criteria } = await requireCatalog(context.db, input.workspace, input.catalog);
      const problems = await Promise.all(
        (criteria ?? []).map(async ({ entity_type_id, record_filter }) =>
          (await filterProblems(context.db, input.workspace, record_filter)).map(problem => ({
            ...problem,
            entity_type_id
          }))
        )
      );
      return problems.flat();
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
