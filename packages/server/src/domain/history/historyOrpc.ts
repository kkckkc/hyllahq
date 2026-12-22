import { scopeOf } from '@hyllahq/api-types/permissions';
import { historyContract, type HistoryVersion } from '@hyllahq/api-types/historyContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { requireDirectWrite } from '../changePolicy/changePolicyService';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { ValueError } from '../values/valueService';
import type { EntityChangeDb, HistoryVersionDb } from './db/historyDatabase';
import {
  groupsByAttribute,
  requireRecordRight,
  viewableLocales,
  viewableValues
} from '../workspace/recordAccess';
import { liveChannels, releasesBetween } from './releaseHistory';
import { canReadReleases } from '../releases/releaseAccess';
import { netChanges, parseValueTargetKey, stateAt, summarize } from './historyService';
import { NEWEST, RestoreError, restoreEntity } from './restoreService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(historyContract).$context<Context>().use(enforceAccess);

/** The record and those merged into it, and the sequence of the latest merge into it. */
const mergedRecords = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const merges = await db.merges.listMergedInto(workspace, id);
  return {
    ids: [id, ...merges.map(merge => merge.merged_id)],
    lastMerge: Math.max(0, ...merges.map(merge => merge.sequence))
  };
};

const toVersion = (version: HistoryVersionDb, lastMerge: number): HistoryVersion => ({
  merged_record: version.merged_record,
  restorable: version.merged_record === null && version.sequence >= lastMerge,
  sequence: version.sequence,
  created_at: version.created_at.toISOString(),
  actor: version.actor,
  token: version.token,
  job: version.job,
  source: version.source,
  message: version.message,
  change_count: version.change_count
});

const toChange = (
  change: Pick<EntityChangeDb, 'kind' | 'target_key' | 'old_value' | 'new_value'>
) => ({
  kind: change.kind,
  target_key: change.target_key,
  old_value: change.old_value,
  new_value: change.new_value
});

const readableLocales = (
  { db, event }: Context,
  { workspace, id }: { workspace: string; id: string }
) => viewableLocales(db, event.context.access!, workspace, id);

/**
 * Value changes and conflict decisions at locales or of attributes the user cannot read are left
 * out; other changes are kept.
 */
const readable = async <T extends { kind: string; target_key: string }>(
  context: Context,
  workspace: string,
  id: string,
  changes: T[]
): Promise<T[]> => {
  const { db, event } = context;
  const reach = await viewableValues(db, event.context.access!, workspace, id);
  return changes.filter(change => {
    if (change.kind !== 'value' && change.kind !== 'conflict') return true;
    const target = parseValueTargetKey(change.target_key);
    return reach(target.attributeId, target.locale);
  });
};

/** The releases published between the versions of a page and those of the page before it. */
const releasesOnPage = async (
  { db, event }: Context,
  { workspace, id, offset }: { workspace: string; id: string; offset: number },
  ids: string[],
  items: HistoryVersionDb[],
  total: number,
  locales: 'all' | string[]
) => {
  if (!canReadReleases(event.context.access!) || (items.length === 0 && offset > 0)) return [];
  const newer =
    offset === 0
      ? undefined
      : (await db.history.listVersions(workspace, ids, 1, offset - 1, locales)).items[0];
  const isLastPage = offset + items.length >= total;
  return releasesBetween(db, workspace, id, locales, {
    from: isLastPage ? null : items.at(-1)!.created_at,
    before: newer?.created_at ?? null
  });
};

const router = base.router({
  history: {
    list: base.history.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { ids, lastMerge } = await mergedRecords(context.db, input.workspace, input.id);
      const locales = await readableLocales(context, input);
      const { items, total } = await context.db.history.listVersions(
        input.workspace,
        ids,
        input.limit,
        input.offset,
        locales
      );
      const targets = await readable(
        context,
        input.workspace,
        input.id,
        await context.db.history.listChangeTargets(
          input.workspace,
          ids,
          items.map(version => version.sequence),
          locales
        )
      );
      const bySequence = Map.groupBy(targets, target => target.sequence);
      return {
        items: items.map(version => ({
          ...toVersion(version, lastMerge),
          summary: summarize(
            (bySequence.get(version.sequence) ?? []).filter(
              // As the count: a version that changed the record itself is about those changes only
              target => target.entity_id === (version.merged_record ?? input.id)
            )
          )
        })),
        total,
        releases: await releasesOnPage(context, input, ids, items, total, locales)
      };
    }),

    live: base.history.live.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      if (!canReadReleases(context.event.context.access!)) return { channels: [] };
      const locales = await readableLocales(context, input);
      return { channels: await liveChannels(context.db, input.workspace, input.id, locales) };
    }),

    get: base.history.get.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { ids, lastMerge } = await mergedRecords(context.db, input.workspace, input.id);
      const result = found(
        await context.db.history.listChangesAt(
          input.workspace,
          ids,
          input.sequence,
          await readableLocales(context, input)
        ),
        'Version not found'
      );
      const changes = await readable(context, input.workspace, input.id, result.changes);
      return {
        version: toVersion(result.version, lastMerge),
        changes: changes.map(toChange)
      };
    }),

    state: base.history.state.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { ids, lastMerge } = await mergedRecords(context.db, input.workspace, input.id);
      const locales = await readableLocales(context, input);
      const { version } = found(
        await context.db.history.listChangesAt(input.workspace, ids, input.sequence, locales),
        'Version not found'
      );
      if (version.merged_record !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The version is of a record that was merged into this one'
        });
      }
      const changes = await context.db.history.listChangesBetween(
        input.workspace,
        input.id,
        0,
        NEWEST,
        locales
      );
      return {
        version: toVersion(version, lastMerge),
        complete: changes.some(
          change =>
            change.kind === 'field' &&
            change.target_key === 'entity_type_id' &&
            change.old_value === null
        ),
        items: await readable(context, input.workspace, input.id, stateAt(changes, input.sequence))
      };
    }),

    compare: base.history.compare.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      if (input.to !== undefined && input.from >= input.to) {
        throw new ORPCError('BAD_REQUEST', {
          message: '`from` must be before `to`'
        });
      }
      const changes = await context.db.history.listChangesBetween(
        input.workspace,
        input.id,
        input.from,
        input.to ?? NEWEST,
        await readableLocales(context, input)
      );
      return {
        changes: (await readable(context, input.workspace, input.id, netChanges(changes))).map(
          change => ({
            kind: change.kind,
            target_key: change.target_key,
            old_value: change.old,
            new_value: change.new
          })
        )
      };
    }),

    restore: base.history.restore.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      try {
        const sequence = await context.db.core.transaction(async tx => {
          const groups = await groupsByAttribute(tx, input.workspace);
          return restoreEntity(
            tx,
            auditContextOf(context.event, input.workspace),
            input.id,
            input.sequence,
            async ({ attributeId, locale, catalog, channel }) => {
              const attributeGroups = groups.get(attributeId) ?? [];
              await requireRecordRight(
                tx,
                context.event.context.access!,
                input.workspace,
                input.id,
                'data.edit',
                true,
                { locale, catalog, channel, attributeGroups }
              );
              // The route names no attribute, so the policy per attribute group is checked here
              requireDirectWrite(context.event.context.access!, attributeGroups);
            },
            async code => {
              const reach = scopeOf(context.event.context.access!, 'data.edit');
              if (reach !== 'all' && !reach.includes(code))
                throw new ORPCError('FORBIDDEN', {
                  message: 'You do not have access to that catalog'
                });
            },
            id =>
              requireRecordRight(
                tx,
                context.event.context.access!,
                input.workspace,
                id,
                'data.edit',
                true
              ),
            input.target
          );
        });
        return { sequence };
      } catch (error) {
        if (
          error instanceof RestoreError ||
          error instanceof ValueError ||
          error instanceof AttributeValueError
        ) {
          throw new ORPCError('BAD_REQUEST', { message: error.message });
        }
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('BAD_REQUEST', {
            message: 'Something the version refers to is gone'
          });
        }
        throw error;
      }
    })
  }
});

export const createHistoryHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
