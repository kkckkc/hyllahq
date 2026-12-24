import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { recordsContract } from '@hyllahq/api-types/recordsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { EntityFilter } from '../entities/db/entitiesDatabase';
import { asksUnreadableLocale, catalogReach, reachedSearch } from '../entities/searchReach';
import { lookupRecords, readRecords } from './bulkRead';
import { visibleTo } from '../workspace/recordAccess';
import { writeRecords } from './bulkWrite';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(recordsContract).$context<Context>().use(enforceAccess);

type RecordQuery = EntitySearchFilterInput & {
  entity_type_id?: string;
  parent_id?: string;
  root_matches?: 'true' | 'false';
};

/** What the records asked for must match, held to what the user can read. */
const recordFilter = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  { root_matches, entity_type_id, parent_id, ...search }: RecordQuery
): Promise<EntityFilter> => {
  const reach = catalogReach(access);
  if (root_matches !== 'true') {
    const { catalog, q, outdated_locale, completeness_channel, ...rest } = search;
    const { completeness_locale, completeness_max, completeness_min, ...unlimited } = rest;
    const { readiness, readiness_channel, readiness_locale, ...unready } = unlimited;
    const { category_ids, channel, ...unscoped } = unready;
    const { identifier_system, uncategorized_tree, ...others } = unscoped;
    const { locale, attribute_filters, ...withSignals } = others;
    const {
      signal_channel,
      signal_kind,
      signal_locale,
      signal_statuses,
      signal_min,
      signal_max,
      signal_sort,
      ...plain
    } = withSignals;
    const searchOnly = [
      q,
      outdated_locale,
      completeness_channel,
      completeness_locale,
      completeness_max,
      completeness_min,
      readiness,
      readiness_channel,
      readiness_locale,
      category_ids,
      uncategorized_tree,
      identifier_system,
      channel,
      locale,
      attribute_filters,
      signal_channel,
      signal_kind,
      signal_locale,
      signal_statuses,
      signal_min,
      signal_max,
      signal_sort
    ];
    if (searchOnly.some(value => value !== undefined)) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'These filters need root_matches=true'
      });
    }
    return { ...plain, entity_type_id, parent_id, root_catalog: catalog, ...reach };
  }
  if (entity_type_id === undefined) {
    throw new ORPCError('BAD_REQUEST', { message: 'root_matches needs an entity_type_id' });
  }
  if (asksUnreadableLocale(access, search)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  return {
    parent_id,
    ...reach,
    catalog:
      search.catalog ??
      (search.channel === undefined
        ? undefined
        : ((await db.locales.getChannel(workspace, search.channel))?.catalog_code ?? undefined)),
    matching_roots: await reachedSearch(db, access, workspace, { ...search, entity_type_id })
  };
};

const router = base.router({
  records: {
    list: base.records.list.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      const { workspace, after, limit, include, locales, ...query } = input;
      await requireWorkspace(db, workspace);
      const filter = await recordFilter(db, access, workspace, query);
      // Read first, so that following the feed from here misses nothing written meanwhile
      const position = await db.events.headSequence(workspace);
      const ids = await db.entities.listEntityIdsAfter(workspace, filter, after ?? null, limit + 1);
      const page = ids.slice(0, limit);
      const byId = new Map(
        (await db.entities.getEntities(workspace, page)).map(entity => [entity.id, entity])
      );
      // A record deleted between the two reads is left out
      const entities = await visibleTo(
        db,
        access,
        page.flatMap(id => byId.get(id) ?? [])
      );
      return {
        items: await readRecords(db, workspace, access, entities, {
          include,
          locales
        }),
        next: ids.length > limit ? page.at(-1)! : null,
        position
      };
    }),

    lookup: base.records.lookup.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      await requireWorkspace(db, input.workspace);
      const { found, missing } = await lookupRecords(db, input.workspace, access, input.match);
      return {
        items: await readRecords(db, input.workspace, access, found, {
          include: input.include,
          locales: input.locales
        }),
        missing
      };
    }),

    bulk: base.records.bulk.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return writeRecords(
        context.db,
        auditContextOf(context.event, input.workspace),
        context.event.context.access!,
        input.records,
        input.dry_run
      );
    })
  }
});

export { router as recordsRouter };

export const createRecordsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
