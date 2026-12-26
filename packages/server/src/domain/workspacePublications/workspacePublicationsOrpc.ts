import { randomUUID } from 'node:crypto';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import {
  PUBLICATION_LISTED_ERRORS,
  PUBLICATION_PREVIEW_CONTENT,
  PUBLICATION_PREVIEW_TITLES,
  type PublicationVersion,
  type PublicationMappings,
  type WorkspacePublication,
  workspacePublicationsContract,
  type WorkspaceSubscription
} from '@hyllahq/api-types/workspacePublicationsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf, tokenIdOf } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { reachedSearch } from '../entities/searchReach';
import { enqueueJob } from '../jobs/enqueueJob';
import type { JobRunStatus } from '../jobs/db/jobsDatabase';
import { deleteRecurringSchedule } from '../recurring/recurringSchedule';
import { withdrawnRecords } from './applyPublicationJob';
import { capturePublication, titled } from './capturePublication';
import type {
  PublicationVersionDb,
  WorkspacePublicationDb
} from './db/workspacePublicationsDatabase';
import { keptRecords, previousRecords } from './keptRecords';
import { requirePublisher, requireReceiver } from './publicationAccess';
import { publicationCaptureJobType } from './publicationCaptureJob';
import { planSchema, previousModel } from './publicationSchema';
import { publishedRecords } from './publishedRecords';
import { planCategories } from './receivePlacements';
import { queueApply } from './queueApply';
import { describeSelections, resolveSelections } from './resolveSelections';
import { publishingStructurePreview, receivingStructurePreview } from './structurePreview';

type Context = { db: DatabaseAdapter; storage: FileStorage; event: AuthenticatedEvent };
const base = implement(workspacePublicationsContract).$context<Context>().use(enforceAccess);

const VERSIONS_LISTED = 20;

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });
const conflict = (message: string) => new ORPCError('CONFLICT', { message });

const isPending = (status: JobRunStatus | null) => status === 'queued' || status === 'running';

/** Which side of a publication a workspace is on: publishing or receiving. */
type Side = 'workspace_id' | 'target_workspace_id';

const applyStatus = (row: PublicationVersionDb): PublicationVersion['apply']['status'] => {
  if (row.apply_run_id === null) return null;
  if (row.apply_status === 'queued') return 'waiting';
  if (row.apply_status === 'running') return 'running';
  // Finished runs are cleaned up after a while, and what they did stays
  if (row.apply_status === 'failed' || row.apply_status === 'cancelled') return 'failed';
  return row.applied_at === null ? 'failed' : 'done';
};

/**
 * A version as one side sees it: what went wrong in a workspace, and which records it holds back,
 * is told only there.
 */
const toVersion = (row: PublicationVersionDb, side: Side): PublicationVersion => {
  const upstream = side === 'workspace_id';
  const captured = row.captured_at !== null;
  const status = captured ? 'ready' : isPending(row.capture_status) ? 'capturing' : 'failed';
  const apply = applyStatus(row);
  return {
    number: row.number,
    created_at: row.created_at.toISOString(),
    status,
    error:
      status === 'failed'
        ? ((upstream ? row.capture_error : null) ?? 'The version was not captured')
        : null,
    selected_records: row.selected_records,
    referenced_records: row.referenced_records,
    asset_count: row.asset_count,
    notes: upstream ? row.notes : [],
    apply: {
      status: apply,
      applied_at: row.applied_at?.toISOString() ?? null,
      error:
        apply === 'failed' && !upstream ? (row.apply_error ?? 'A newer version replaced it') : null,
      failed_records: upstream ? 0 : (row.apply_failed ?? 0),
      run_id: upstream ? null : row.apply_run_id
    }
  };
};

/** What both sides see of a publication. */
const toShared = async (db: DatabaseAdapter, row: WorkspacePublicationDb, side: Side) => {
  const [latest] = await db.workspacePublications.listVersions(row.id, 1);
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    created_at: row.created_at.toISOString(),
    latest_version: latest === undefined ? null : toVersion(latest, side),
    applied_version: await db.workspacePublications.appliedVersion(row.id)
  };
};

const toPublication = async (
  db: DatabaseAdapter,
  row: WorkspacePublicationDb
): Promise<WorkspacePublication> => ({
  ...(await toShared(db, row, 'workspace_id')),
  target_workspace: row.target_workspace_id,
  selections: await describeSelections(db, row.workspace_id, row.selections),
  withdraw_unmatched: row.withdraw_unmatched,
  withdrawn: await titled(db, row.workspace_id, row.excluded_ids)
});

/** What a connected workspace can map: the content of the latest version, by name. */
const offeredTo = async (
  db: DatabaseAdapter,
  row: WorkspacePublicationDb
): Promise<WorkspaceSubscription['offered']> => {
  const number =
    row.status === 'active' ? await db.workspacePublications.capturedVersion(row.id) : null;
  const offer = number === null ? null : await db.workspacePublications.getOffer(row.id, number);
  return {
    category_trees: (offer?.category_trees ?? []).map(({ code, label }) => ({ code, label })),
    channels: offer?.channels ?? [],
    catalogs: offer?.catalogs ?? []
  };
};

/** The mappings to save for what was asked for; the targets have to exist here. */
const mappingsFrom = async (
  db: DatabaseAdapter,
  workspace: string,
  input: PublicationMappings,
  before: WorkspacePublicationDb['mappings']
): Promise<WorkspacePublicationDb['mappings']> => {
  for (const { target } of input.category_trees) {
    found(await db.categories.getTree(workspace, target), 'Category tree not found');
  }
  for (const { target } of input.channels) {
    found(await db.locales.getChannel(workspace, target), 'Channel not found');
  }
  for (const { target } of input.catalogs) {
    found(await db.catalogs.getCatalog(workspace, target), 'Catalog not found');
  }
  return {
    category_trees: input.category_trees.map(pair => ({
      ...pair,
      known_categories:
        before.category_trees.find(one => one.source === pair.source && one.target === pair.target)
          ?.known_categories ?? []
    })),
    channels: input.channels,
    catalogs: input.catalogs
  };
};

const toSubscription = async (
  db: DatabaseAdapter,
  row: WorkspacePublicationDb
): Promise<WorkspaceSubscription> => ({
  ...(await toShared(db, row, 'target_workspace_id')),
  source_workspace: {
    id: row.workspace_id,
    name: (await db.workspaces.getWorkspace(row.workspace_id))?.name ?? row.workspace_id
  },
  auto_apply: row.auto_apply,
  mappings: row.mappings,
  offered: await offeredTo(db, row)
});

const load = async (
  db: DatabaseAdapter,
  side: Side,
  { workspace, id }: { workspace: string; id: string },
  lock = false
) => {
  const row = await (lock
    ? db.workspacePublications.getPublicationForUpdate(id)
    : db.workspacePublications.getPublication(id));
  return found(row?.[side] === workspace ? row : null, 'Publication not found');
};

/** What the audit log keeps: the receiving workspace is not told which records are selected. */
const audited = (row: WorkspacePublicationDb, workspace: string) => {
  // Nor is the publishing one told how the receiving one has mapped its content
  if (row.workspace_id === workspace) {
    const { mappings: _mappings, ...published } = row;
    return snapshot(published);
  }
  const {
    selections: _selections,
    excluded_ids: _excluded,
    withdraw_unmatched: _withdraws,
    created_by: _creator,
    ...rest
  } = row;
  return snapshot(rest);
};

const audit = (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  workspace: string,
  action: 'create' | 'update' | 'delete',
  before: WorkspacePublicationDb | undefined,
  after: WorkspacePublicationDb | undefined
) => {
  const row = (after ?? before)!;
  return recordAudit(tx, auditContextOf(event, workspace), [
    {
      kind: 'workspace_publication',
      targetId: row.id,
      label: row.name,
      action,
      old: before && audited(before, workspace),
      new: after && audited(after, workspace)
    }
  ]);
};

/** Changes a publication from one side, which the audit log of that side records. */
const change = (
  { db, event }: Context,
  side: Side,
  input: { workspace: string; id: string },
  apply: (
    row: WorkspacePublicationDb,
    tx: DatabaseAdapter
  ) => Partial<WorkspacePublicationDb> | Promise<Partial<WorkspacePublicationDb>>
) =>
  db.core.transaction(async tx => {
    const row = await load(tx, side, input, true);
    const updated = { ...row, ...(await apply(row, tx)), updated_at: new Date() };
    await tx.workspacePublications.updatePublication(updated);
    await audit(tx, event, input.workspace, 'update', row, updated);
    return updated;
  });

const requireTypes = async (
  db: DatabaseAdapter,
  workspace: string,
  selections: WorkspacePublicationDb['selections']
) => {
  for (const { entity_type_id } of selections) {
    found(await db.entities.getEntityType(workspace, entity_type_id), 'Entity type not found');
  }
};

/**
 * What a version made now would hold, for a preview that tells what changed and is referred to.
 * Null for more records than a request can read the content of.
 */
const previewContent = async (
  db: DatabaseAdapter,
  access: Access,
  publication: Parameters<typeof capturePublication>[2],
  records: number,
  previous: readonly string[]
) =>
  records > PUBLICATION_PREVIEW_CONTENT
    ? null
    : capturePublication(db, access, publication, previous);

/** Whether what the workspace publishes ends up, directly or through others, in the other. */
const reaches = async (db: DatabaseAdapter, from: string, to: string) => {
  const visited = new Set([from]);
  for (const workspace of visited) {
    for (const row of await db.workspacePublications.listBySource(workspace)) {
      if (row.status !== 'active') continue;
      if (row.target_workspace_id === to) return true;
      visited.add(row.target_workspace_id);
    }
  }
  return false;
};

const router = base.router({
  publications: {
    list: base.publications.list.handler(async ({ input, context: { db, event } }) => {
      await requireWorkspace(db, input.workspace);
      requirePublisher(event.context.access!);
      const rows = await db.workspacePublications.listBySource(input.workspace);
      return Promise.all(rows.map(row => toPublication(db, row)));
    }),

    create: base.publications.create.handler(async ({ input, context: { db, event } }) => {
      const { workspace, target_workspace, name, selections, withdraw_unmatched } = input;
      await requireWorkspace(db, workspace);
      requirePublisher(event.context.access!);
      if (target_workspace === workspace) {
        throw badRequest('A workspace cannot publish to itself');
      }
      await requireTypes(db, workspace, selections);
      await resolveSelections(db, workspace, selections);
      const now = new Date();
      const row: WorkspacePublicationDb = {
        id: randomUUID(),
        workspace_id: workspace,
        target_workspace_id: target_workspace,
        name,
        selections,
        excluded_ids: [],
        withdraw_unmatched,
        status: 'offered',
        auto_apply: false,
        created_by: event.context.user.id,
        accepted_by: null,
        mappings: { category_trees: [], channels: [], catalogs: [] },
        created_at: now,
        updated_at: now
      };
      try {
        await db.core.transaction(async tx => {
          await tx.workspacePublications.createPublication(row);
          await audit(tx, event, workspace, 'create', undefined, row);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw conflict('This workspace already publishes to that workspace');
        }
        throw error;
      }
      return toPublication(db, row);
    }),

    update: base.publications.update.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      await requireTypes(context.db, input.workspace, input.selections);
      const { name, selections, withdraw_unmatched } = input;
      return toPublication(
        context.db,
        await change(context, 'workspace_id', input, async (row, tx) => {
          // A view that was lost since does not stand in the way of changing something else
          const followed = new Set(row.selections.map(one => one.view_id));
          await resolveSelections(
            tx,
            input.workspace,
            selections.filter(one => one.view_id !== undefined && !followed.has(one.view_id))
          );
          return {
            name,
            selections,
            withdraw_unmatched: withdraw_unmatched ?? row.withdraw_unmatched
          };
        })
      );
    }),

    offer: base.publications.offer.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const updated = await change(context, 'workspace_id', input, row => {
        if (row.status === 'active') throw conflict('The workspaces are connected already');
        return { status: 'offered' };
      });
      return toPublication(context.db, updated);
    }),

    delete: base.publications.delete.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      await db.core.transaction(async tx => {
        const row = await load(tx, 'workspace_id', input, true);
        for (const { id } of await tx.recurring.listDefinitions(input.workspace, {
          publicationId: row.id
        })) {
          await deleteRecurringSchedule(tx, id);
        }
        await tx.workspacePublications.deletePublication(row.id);
        await audit(tx, event, input.workspace, 'delete', row, undefined);
      });
      return { ok: true };
    }),

    previewSelection: base.publications.previewSelection.handler(
      async ({ input, context: { db, event } }) => {
        const access = event.context.access!;
        const { workspace, selection } = input;
        await requireWorkspace(db, workspace);
        requirePublisher(access);
        await requireTypes(db, workspace, [selection]);
        return db.core.readSnapshot(async tx => {
          const selections = await resolveSelections(tx, workspace, [selection]);
          const [{ record_filter, entity_type_id }] = selections as [BulkSelection];
          if (record_filter !== undefined) {
            const search = { record_filter, entity_type_id, limit: 1, offset: 0 };
            const { total } = await tx.entities.searchEntities(
              workspace,
              await reachedSearch(tx, access, workspace, search)
            );
            // Capturing refuses criteria without matches, which here is an answer
            if (total === 0) {
              return { matched: 0, not_active: 0, variant_relatives: 0, referenced: 0 };
            }
          }
          const { records, matched } = await publishedRecords(
            tx,
            access,
            workspace,
            selections,
            new Set()
          );
          const active = [...matched].filter(id => records.has(id)).length;
          const content = await previewContent(
            tx,
            access,
            { workspace_id: workspace, excluded_ids: [], withdraw_unmatched: true, selections },
            records.size,
            []
          );
          return {
            matched: matched.size,
            not_active: matched.size - active,
            variant_relatives: records.size - active,
            referenced: content?.capture.referenced_records ?? null
          };
        });
      }
    ),

    preview: base.publications.preview.handler(async ({ input, context }) => {
      const access = context.event.context.access!;
      requirePublisher(access);
      return context.db.core.readSnapshot(async db => {
        const row = await load(db, 'workspace_id', input);
        const selections = await resolveSelections(db, row.workspace_id, row.selections);
        const { records, reader } = await publishedRecords(
          db,
          access,
          row.workspace_id,
          selections,
          new Set(row.excluded_ids)
        );
        const previous = await previousRecords(db, row.id);
        const content = await previewContent(
          db,
          access,
          { ...row, selections },
          records.size,
          previous.ids
        );
        // With the referenced records, when they are known: one that is referred to is not withdrawn
        const published = new Set(content?.items.map(item => item.source_id) ?? records.keys());
        const kept = new Set(
          content?.capture.kept_ids ??
            (await keptRecords(reader, row, selections, previous.ids, published))
        );
        const known = new Set(previous.ids);
        const wasKept = new Set(previous.kept);
        const hashes = new Map(previous.items.map(item => [item.source_id, item.hash]));
        const withdrawn = previous.ids.filter(id => !published.has(id) && !kept.has(id));
        return {
          structure_changes: await publishingStructurePreview(
            db,
            row.workspace_id,
            row.id,
            previous.latest,
            records
          ),
          records: records.size,
          added: [...records.keys()].filter(id => !known.has(id)).length,
          updated:
            content?.items.filter(({ source_id, hash }) => {
              const before = hashes.get(source_id);
              // What a kept record was last received as is not known here
              return before === undefined ? wasKept.has(source_id) : before !== hash;
            }).length ?? null,
          referenced: content?.capture.referenced_records ?? null,
          kept: kept.size,
          withdrawn: withdrawn.length,
          withdrawn_records: await titled(
            db,
            row.workspace_id,
            withdrawn.slice(0, PUBLICATION_PREVIEW_TITLES)
          )
        };
      });
    }),

    publish: base.publications.publish.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      return db.core.transaction(async tx => {
        const row = await load(tx, 'workspace_id', input, true);
        if (row.selections.length === 0) throw badRequest('Choose what to publish first');
        await resolveSelections(tx, row.workspace_id, row.selections);
        const [latest] = await tx.workspacePublications.listVersions(row.id, 1);
        if (latest && latest.captured_at === null && isPending(latest.capture_status)) {
          throw conflict('A version is being made already');
        }
        const number = (latest?.number ?? 0) + 1;
        const now = new Date();
        const userId = event.context.user.id;
        const run = await enqueueJob(
          tx,
          publicationCaptureJobType,
          { publication_id: row.id, number },
          { workspaceId: row.workspace_id, createdBy: userId, now }
        );
        await tx.workspacePublications.createVersion({
          publication_id: row.id,
          number,
          created_by: userId,
          token_id: tokenIdOf(event),
          created_at: now,
          capture_run_id: run.id
        });
        return toVersion(
          (await tx.workspacePublications.getVersion(row.id, number))!,
          'workspace_id'
        );
      });
    }),

    versions: base.publications.versions.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      const row = await load(db, 'workspace_id', input);
      return (await db.workspacePublications.listVersions(row.id, VERSIONS_LISTED)).map(version =>
        toVersion(version, 'workspace_id')
      );
    }),

    withdraw: base.publications.withdraw.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const updated = await change(context, 'workspace_id', input, async (row, tx) => {
        const ids = [...new Set(input.record_ids)];
        if ((await tx.entities.getEntities(input.workspace, ids)).length < ids.length) {
          throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
        }
        return { excluded_ids: [...new Set([...row.excluded_ids, ...ids])] };
      });
      return toPublication(context.db, updated);
    }),

    reinstate: base.publications.reinstate.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const updated = await change(context, 'workspace_id', input, row => ({
        excluded_ids: row.excluded_ids.filter(id => !input.record_ids.includes(id))
      }));
      return toPublication(context.db, updated);
    })
  },

  subscriptions: {
    list: base.subscriptions.list.handler(async ({ input, context: { db, event } }) => {
      await requireWorkspace(db, input.workspace);
      requireReceiver(event.context.access!);
      const rows = await db.workspacePublications.listByTarget(input.workspace);
      return Promise.all(rows.map(row => toSubscription(db, row)));
    }),

    accept: base.subscriptions.accept.handler(async ({ input, context }) => {
      requireReceiver(context.event.context.access!);
      const userId = context.event.context.user.id;
      const updated = await change(context, 'target_workspace_id', input, async (row, tx) => {
        if (row.status !== 'offered') throw conflict('The offer is no longer open');
        if (await reaches(tx, row.target_workspace_id, row.workspace_id)) {
          throw conflict(
            'This workspace publishes to the other one, directly or through others, so its records would come back to it'
          );
        }
        const accepted = {
          status: 'active' as const,
          auto_apply: input.auto_apply,
          accepted_by: userId
        };
        const ready = await tx.workspacePublications.capturedVersion(row.id);
        if (input.auto_apply && ready !== null) {
          await queueApply(tx, row, ready, { userId, tokenId: null });
        }
        return accepted;
      });
      return toSubscription(context.db, updated);
    }),

    update: base.subscriptions.update.handler(async ({ input, context }) => {
      requireReceiver(context.event.context.access!);
      const updated = await change(context, 'target_workspace_id', input, row => {
        if (row.status !== 'active') throw conflict('The workspaces are not connected');
        // Automatic versions run as whoever asked for that
        return { auto_apply: input.auto_apply, accepted_by: context.event.context.user.id };
      });
      return toSubscription(context.db, updated);
    }),

    setMappings: base.subscriptions.setMappings.handler(async ({ input, context }) => {
      requireReceiver(context.event.context.access!);
      const updated = await change(context, 'target_workspace_id', input, async (row, tx) => {
        if (row.status !== 'active') throw conflict('The workspaces are not connected');
        const requested = await tx.workspacePublications.requestedVersion(row.id);
        const running =
          requested === null ? null : await tx.workspacePublications.getVersion(row.id, requested);
        if (running && isPending(running.apply_status)) {
          throw conflict('A version is being applied; change the mappings when it is done');
        }
        const mappings = await mappingsFrom(tx, input.workspace, input, row.mappings);
        await tx.workspacePublications.clearReceivedHashes(input.workspace, row.workspace_id);
        const applied = await tx.workspacePublications.appliedVersion(row.id);
        // With a newer one asked for, applying that one brings the mapped content
        if (applied !== null && requested === applied) {
          const caller = {
            userId: context.event.context.user.id,
            tokenId: tokenIdOf(context.event)
          };
          await queueApply(tx, row, applied, caller, { contentOnly: true });
        }
        return { mappings };
      });
      return toSubscription(context.db, updated);
    }),

    disconnect: base.subscriptions.disconnect.handler(async ({ input, context }) => {
      requireReceiver(context.event.context.access!);
      const updated = await change(context, 'target_workspace_id', input, row => ({
        status: row.status === 'offered' || row.status === 'declined' ? 'declined' : 'disconnected',
        auto_apply: false
      }));
      return toSubscription(context.db, updated);
    }),

    versions: base.subscriptions.versions.handler(async ({ input, context: { db, event } }) => {
      requireReceiver(event.context.access!);
      const row = await load(db, 'target_workspace_id', input);
      return (await db.workspacePublications.listVersions(row.id, VERSIONS_LISTED)).map(version =>
        toVersion(version, 'target_workspace_id')
      );
    }),

    preview: base.subscriptions.preview.handler(async ({ input, context }) => {
      const { db, event, storage } = context;
      requireReceiver(event.context.access!);
      const row = await load(db, 'target_workspace_id', input);
      const model = found(
        await db.workspacePublications.getModel(row.id, input.version),
        'Version not found'
      );
      const applied = await db.workspacePublications.appliedVersion(row.id);
      if (applied !== null && input.version < applied) {
        throw conflict('A newer version has been applied');
      }
      const { report, mismatched, document } = await planSchema(
        { db, event, storage, workspace: input.workspace },
        model,
        await previousModel(db, row, input.version)
      );
      const received = await db.workspacePublications.listReceived(
        input.workspace,
        row.workspace_id
      );
      const known = new Map(received.map(record => [record.source_id, record]));
      const items = await db.workspacePublications.listItemIds(row.id, input.version);
      const added = items.filter(item => !known.has(item.source_id)).length;
      const withdrawn = withdrawnRecords(
        received,
        new Set(items.map(item => item.source_id)),
        new Set(await db.workspacePublications.getKeptIds(row.id, input.version))
      );
      return {
        structure_changes: await receivingStructurePreview(
          db,
          input.workspace,
          row.id,
          input.version,
          received,
          document
        ),
        schema_changes: report.changes,
        problems: report.problems,
        mismatched_attributes: mismatched,
        added,
        existing: items.length - added,
        updated: items.filter(item => {
          const record = known.get(item.source_id);
          return record !== undefined && !record.detached && record.hash !== item.hash;
        }).length,
        withdrawn: withdrawn.length,
        new_categories: (
          await planCategories(
            db,
            input.workspace,
            await db.workspacePublications.getOffer(row.id, input.version),
            row.mappings.category_trees
          )
        ).reduce((total, tree) => total + tree.create.length, 0),
        withdrawn_records: await titled(
          db,
          input.workspace,
          withdrawn.slice(0, PUBLICATION_PREVIEW_TITLES).map(record => record.entity_id)
        )
      };
    }),

    errors: base.subscriptions.errors.handler(async ({ input, context: { db, event } }) => {
      requireReceiver(event.context.access!);
      const row = await load(db, 'target_workspace_id', input);
      const version = found(
        await db.workspacePublications.getVersion(row.id, input.version),
        'Version not found'
      );
      if (version.apply_run_id === null) return [];
      const errors = await db.jobs.listRecordErrors(
        version.apply_run_id,
        0,
        PUBLICATION_LISTED_ERRORS
      );
      const ids = [...new Set(errors.flatMap(error => error.entity_id ?? []))];
      const titles = new Map(
        (await titled(db, input.workspace, ids)).map(record => [record.id, record.title])
      );
      const types = new Map(
        (await db.entities.getEntities(input.workspace, ids)).map(entity => [
          entity.id,
          entity.entity_type_id
        ])
      );
      return errors.map(error => ({
        source_id: error.record_key,
        entity_id: error.entity_id,
        entity_type_id: error.entity_id === null ? null : (types.get(error.entity_id) ?? null),
        title: (error.entity_id !== null && titles.get(error.entity_id)) || null,
        field: error.field,
        message: error.message
      }));
    }),

    apply: base.subscriptions.apply.handler(async ({ input, context: { db, event } }) => {
      requireReceiver(event.context.access!);
      return db.core.transaction(async tx => {
        const row = await load(tx, 'target_workspace_id', input, true);
        if (row.status !== 'active') throw conflict('Accept the offer first');
        const version = found(
          await tx.workspacePublications.getVersion(row.id, input.version),
          'Version not found'
        );
        if (version.captured_at === null) throw conflict('The version is not ready');
        const applied = await tx.workspacePublications.appliedVersion(row.id);
        if (applied !== null && input.version < applied) {
          throw conflict('A newer version has been applied');
        }
        const requested = await tx.workspacePublications.requestedVersion(row.id);
        const latest =
          requested === null ? null : await tx.workspacePublications.getVersion(row.id, requested);
        if (latest && isPending(latest.apply_status)) {
          throw conflict('A version is being applied already');
        }
        if (requested !== null && requested > input.version) {
          throw conflict('Applying a newer version has been started; apply that one');
        }
        await queueApply(tx, row, input.version, {
          userId: event.context.user.id,
          tokenId: tokenIdOf(event)
        });
        return toVersion(
          (await tx.workspacePublications.getVersion(row.id, input.version))!,
          'target_workspace_id'
        );
      });
    })
  }
});

export const createWorkspacePublicationsHandler = (db: DatabaseAdapter, storage: FileStorage) =>
  createOrpcHandler(router, event => ({ db, storage, event: event as AuthenticatedEvent }));
