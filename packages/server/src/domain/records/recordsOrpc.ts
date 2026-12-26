import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { inNewSearch } from '@hyllahq/api-types/recordFilterConversion';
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
  record_filter?: RecordFilter;
  entity_type_id?: string;
  parent_id?: string;
  root_matches?: 'true' | 'false';
};

/**
 * The catalogs the variants listed with a root must be in too: those asked for, or else those of
 * the channels asked for.
 */
const catalogsOf = async (
  db: DatabaseAdapter,
  workspace: string,
  { match, conditions }: RecordFilter
) => {
  if (match === 'any') return [];
  const asked = conditions.flatMap(one =>
    one.field === 'catalog' && one.op === 'any_of' ? [one.values] : []
  );
  if (asked.length > 0) return asked;
  const channels = await Promise.all(
    conditions.flatMap(one =>
      one.field === 'channel' ? [db.locales.getChannel(workspace, one.channel)] : []
    )
  );
  return channels.flatMap(channel => (channel?.catalog_code ? [[channel.catalog_code]] : []));
};

/** What the records asked for must match, held to what the user can read. */
const recordFilter = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  { root_matches, entity_type_id, parent_id, ...asked }: RecordQuery
): Promise<EntityFilter> => {
  const reach = catalogReach(access);
  if (root_matches !== 'true') {
    const { catalog, status, family_ids, ...searchOnly } = asked;
    if (Object.values(searchOnly).some(value => value !== undefined)) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'These filters need root_matches=true'
      });
    }
    return { status, family_ids, entity_type_id, parent_id, root_catalog: catalog, ...reach };
  }
  if (entity_type_id === undefined) {
    throw new ORPCError('BAD_REQUEST', { message: 'root_matches needs an entity_type_id' });
  }
  const search = inNewSearch(asked);
  if (asksUnreadableLocale(access, search)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  return {
    parent_id,
    ...reach,
    within_catalogs: await catalogsOf(db, workspace, search.record_filter),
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
