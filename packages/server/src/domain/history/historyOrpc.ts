import { authorize, scopeOf } from '@hyllahq/api-types/permissions';
import {
  historyContract,
  type HistoryFilter,
  type HistoryVersion
} from '@hyllahq/api-types/historyContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { modelLabeller } from '../locales/modelLabels';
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
import { EXPORT_CONTENT_TYPES } from '../audit/auditExport';
import { historyFile } from './historyExport';
import { createMatcher, toVersions } from './historyFilter';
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

const attributeLabels = async ({ db, event }: Context, workspace: string) => {
  const nameOf = await modelLabeller(db, workspace, event);
  const attributes = await db.attributes.listAttributes(workspace, true);
  const labels = new Map(attributes.map(attribute => [attribute.id, nameOf(attribute)]));
  return (id: string) => labels.get(id);
};

/** Tells which changes a filter keeps; null when it has nothing to leave out. */
const matcherOf = async (context: Context, workspace: string, filter: HistoryFilter) =>
  createMatcher(filter, filter.field ? await attributeLabels(context, workspace) : () => undefined);

/**
 * The versions of the record and those merged into it, with the changes the user can read and the
 * filter keeps. What cannot be read goes first, so that a filter does not tell that it is there.
 */
const readVersions = async (
  context: Context,
  input: { workspace: string; id: string } & HistoryFilter,
  ids: string[]
) => {
  const matches = await matcherOf(context, input.workspace, input);
  const log = await context.db.history.listChangeLog(
    input.workspace,
    ids,
    await readableLocales(context, input)
  );
  const visible = new Set(await readable(context, input.workspace, input.id, log));
  return toVersions(log, input.id)
    .map(({ version, changes }) => ({
      version,
      changes: changes.filter(
        change => visible.has(change) && (matches === null || matches(change, version))
      )
    }))
    .filter(({ changes }) => changes.length > 0);
};

const router = base.router({
  history: {
    list: base.history.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { ids, lastMerge } = await mergedRecords(context.db, input.workspace, input.id);
      if (input.source !== undefined || input.field?.trim()) {
        const matching = await readVersions(context, input, ids);
        return {
          items: matching
            .slice(input.offset, input.offset + input.limit)
            .map(({ version, changes }) => ({
              ...toVersion({ ...version, change_count: changes.length }, lastMerge),
              summary: summarize(
                changes.map(change => ({
                  ...change,
                  had_old: change.old_value !== null,
                  has_new: change.new_value !== null
                }))
              )
            })),
          total: matching.length,
          releases: []
        };
      }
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
      const matches = await matcherOf(context, input.workspace, input);
      const changes = (await readable(context, input.workspace, input.id, result.changes)).filter(
        change => matches === null || matches(change, result.version)
      );
      return {
        version: toVersion(
          matches === null ? result.version : { ...result.version, change_count: changes.length },
          lastMerge
        ),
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
      const to = input.to ?? NEWEST;
      const locales = await readableLocales(context, input);
      const matches = await matcherOf(context, input.workspace, input);
      const changes = await context.db.history.listChangesBetween(
        input.workspace,
        input.id,
        input.from,
        to,
        locales
      );
      const net = await readable(context, input.workspace, input.id, netChanges(changes));
      const targetOf = (change: { kind: string; target_key: string }) =>
        `${change.kind}\u0000${change.target_key}`;
      // A net change can span versions, so it is kept when any change it is made of matches
      const kept =
        matches &&
        new Set(
          (await context.db.history.listChangeLog(input.workspace, [input.id], locales))
            .filter(
              change =>
                change.sequence > input.from && change.sequence <= to && matches(change, change)
            )
            .map(targetOf)
        );
      return {
        changes: net
          .filter(change => kept === null || kept.has(targetOf(change)))
          .map(change => ({
            kind: change.kind,
            target_key: change.target_key,
            old_value: change.old,
            new_value: change.new
          }))
      };
    }),

    export: base.history.export.handler(async ({ input, context }) => {
      const { db, event } = context;
      await requireWorkspace(db, input.workspace);
      const { ids } = await mergedRecords(db, input.workspace, input.id);
      const changes = (await readVersions(context, input, ids)).flatMap(item => item.changes);

      // As in the UI, who other people are is for those who manage the members
      const managesMembers = authorize(event.context.access!, 'members.manage');
      const actors = new Map([[event.context.user.id, event.context.user.display_name]]);
      if (managesMembers) {
        for (const id of new Set(changes.map(change => change.actor))) {
          const user = id === null ? null : await db.auth.getUser(id);
          if (user) actors.set(user.id, user.display_name);
        }
      }
      const text = historyFile(input.format, changes, {
        attribute: await attributeLabels(context, input.workspace),
        actor: id => actors.get(id)
      });
      const day = new Date().toISOString().slice(0, 10);
      return new File([text], `history-${input.id}-${day}.${input.format}`, {
        type: EXPORT_CONTENT_TYPES[input.format]
      });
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
