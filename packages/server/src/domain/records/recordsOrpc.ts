import { recordsContract } from '@hyllahq/api-types/recordsContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { catalogReach } from '../entities/entitiesOrpc';
import { lookupRecords, readRecords } from './bulkRead';
import { writeRecords } from './bulkWrite';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(recordsContract).$context<Context>().use(enforceAccess);

const router = base.router({
  records: {
    list: base.records.list.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      const { workspace, after, limit, include, locales, ...filter } = input;
      await requireWorkspace(db, workspace);
      // Read first, so that following the feed from here misses nothing written meanwhile
      const position = await db.events.headSequence(workspace);
      const ids = await db.entities.listEntityIdsAfter(
        workspace,
        { ...filter, ...catalogReach(access) },
        after ?? null,
        limit + 1
      );
      const page = ids.slice(0, limit);
      const byId = new Map(
        (await db.entities.getEntities(workspace, page)).map(entity => [entity.id, entity])
      );
      // A record deleted between the two reads is left out
      const entities = page.flatMap(id => byId.get(id) ?? []);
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

export const createRecordsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
