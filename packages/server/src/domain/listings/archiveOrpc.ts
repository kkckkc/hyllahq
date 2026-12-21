import { isFeedFormat } from '@hyllahq/api-types/deliveriesContract';
import { archiveContract } from '@hyllahq/api-types/archiveContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { queueDelistRun } from '../deliveries/deliveryJob';
import { toEntity } from '../entities/entitiesOrpc';
import { recordEntityEvent } from '../entities/entityAudit';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { publicationOf } from '../releases/publicationPlan';
import { subtree } from '../values/valueService';
import { readTitles } from '../variants/variantTree';
import { catalogReach } from '../entities/searchReach';
import { requireRecordRight, valueReachesOf, visibleTo } from '../workspace/recordAccess';
import { listWorkspaceTargets, loadDeletions } from './deletion';
import { onArchived } from './onArchived';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(archiveContract).$context<Context>().use(enforceAccess);

const FINISHED = ['published', 'partial', 'failed', 'blocked', 'cancelled'];

/** Releases underway whose snapshot holds one of the records. */
const releasesHolding = async (
  db: DatabaseAdapter,
  workspace: string,
  ids: ReadonlySet<string>
) => {
  const holding: { channel_code: string; id: string; name: string }[] = [];
  for (const channel of await db.locales.listChannels(workspace)) {
    const rows = await db.releases.list(workspace, channel.code, { offset: 0, limit: 100 });
    for (const row of rows) {
      const publication = publicationOf(row);
      if (publication === null || FINISHED.includes(publication.state)) continue;
      const roots = await db.releases.getRoots(row.id);
      if (Object.keys(roots).some(id => ids.has(id))) {
        holding.push({ channel_code: channel.code, id: row.id, name: row.name });
      }
    }
  }
  return holding;
};

/** The names of the users, by id. */
const namesOf = async (db: DatabaseAdapter, ids: readonly (string | null)[]) => {
  const names = new Map<string, string>();
  for (const id of new Set(ids)) {
    if (id === null) continue;
    const user = await db.auth.getUser(id);
    if (user) names.set(id, user.display_name ?? user.username);
  }
  return names;
};

const router = base.router({
  archive: {
    impact: base.archive.impact.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, id } = input;
      await requireWorkspace(db, workspace);
      const access = context.event.context.access!;
      found(await db.entities.getEntity(workspace, id), 'Entity not found');
      const ids = (
        await visibleTo(
          db,
          access,
          await db.entities.getEntities(workspace, await subtree(db, workspace, id))
        )
      ).map(entity => entity.id);
      const inTree = new Set(ids);

      const held = new Set(
        (await db.listings.listingsOf(workspace, ids))
          .filter(listing => listing.delisted_at === null && inTree.has(listing.entity_id))
          .map(listing => listing.target_id)
      );
      const targets = (await listWorkspaceTargets(db, workspace)).map(target => ({
        channel_code: target.channel_code,
        channel_label: target.channel_label,
        target_id: target.id,
        target_name: target.name,
        enabled: target.enabled,
        outcome: !held.has(target.id)
          ? ('not_listed' as const)
          : isFeedFormat(target.format)
            ? ('omitted_from_feed' as const)
            : ('unpublish' as const)
      }));

      // Each relation is named by the record at the other end, when that one can be seen. A bundle
      // or kit that holds the record is told apart, as it cannot be sent while it holds it.
      const relationTypes = await db.relations.listTypes(workspace);
      const holding = new Set(relationTypes.filter(type => type.acyclic).map(type => type.code));
      const relations = new Map<
        string,
        { id: string; type: string; other: string; bundle: boolean }
      >();
      for (const entityId of ids) {
        for (const relation of await db.relations.listForEntity(workspace, entityId)) {
          const other =
            relation.source_entity_id === entityId
              ? relation.target_entity_id
              : relation.source_entity_id;
          if (!inTree.has(other)) {
            relations.set(relation.id, {
              id: relation.id,
              type: relation.type_code,
              other,
              bundle: relation.target_entity_id === entityId && holding.has(relation.type_code)
            });
          }
        }
      }
      const others = await visibleTo(
        db,
        access,
        await db.entities.getEntities(workspace, [
          ...new Set([...relations.values()].map(item => item.other))
        ])
      );
      const otherIds = others.map(entity => entity.id);
      const reaches = await valueReachesOf(db, access, workspace, otherIds);
      const titles = await readTitles(db, workspace, otherIds, reaches);
      const types = new Map(relationTypes.map(type => [type.code, type.label]));
      const byId = new Map(others.map(entity => [entity.id, entity]));
      const described = (bundle: boolean) =>
        [...relations.values()]
          .filter(relation => relation.bundle === bundle)
          .flatMap(relation => {
            const other = byId.get(relation.other);
            return other
              ? [
                  {
                    id: relation.id,
                    type_label: types.get(relation.type) ?? relation.type,
                    entity_id: other.id,
                    entity_type_id: other.entity_type_id,
                    title: titles.get(other.id) ?? other.id
                  }
                ]
              : [];
          });

      return {
        variants: ids.length - 1,
        targets,
        relations: described(false),
        bundles: described(true),
        change_requests: (await db.changeRequests.listOpen(workspace, ids)).length,
        translations: await db.translations.countSentItems(workspace, ids),
        releases: await releasesHolding(db, workspace, inTree)
      };
    }),

    archive: base.archive.archive.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, id, when, reason, note, redirect_url } = input;
      const access = context.event.context.access!;
      const userId = context.event.context.user!.id;
      if (when === 'now' && !authorize(access, 'schema.edit')) {
        throw new ORPCError('FORBIDDEN', {
          message: 'Delisting right away needs the permission to publish'
        });
      }
      const updated = await db.core.transaction(async tx => {
        const current = found(await tx.entities.getEntity(workspace, id), 'Entity not found');
        if (current.status === 'archived') {
          throw new ORPCError('CONFLICT', { message: 'The record is already archived' });
        }
        for (const entityId of await subtree(tx, workspace, id))
          await requireRecordRight(tx, access, workspace, entityId, 'data.edit', true);
        const next: EntityDb = { ...current, status: 'archived', updated_at: new Date() };
        await tx.entities.updateEntity(next);
        await onArchived(tx, workspace, id, userId);
        await tx.listings.setArchiveDetails(workspace, id, {
          archived_by: userId,
          reason,
          note: note || null,
          redirect_url: redirect_url ?? null
        });
        await recordEntityEvent(
          tx,
          auditContextOf(context.event, workspace),
          'update',
          current,
          next
        );
        if (when === 'now') {
          for (const target of await listWorkspaceTargets(tx, workspace)) {
            await queueDelistRun(tx, target, userId);
          }
        }
        return next;
      });
      return toEntity(updated);
    }),

    list: base.archive.list.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, entity_type_id, filter, offset, limit } = input;
      await requireWorkspace(db, workspace);
      const access = context.event.context.access!;
      const archived = await db.entities.listEntities(workspace, {
        entity_type_id,
        status: 'archived',
        ...catalogReach(access)
      });
      const deletions = await loadDeletions(db, workspace, archived);
      const rows = archived
        .map(entity => ({ entity, deletion: deletions.get(entity.id)! }))
        .sort(
          (a, b) =>
            b.deletion.archive!.archived_at.getTime() - a.deletion.archive!.archived_at.getTime() ||
            a.entity.id.localeCompare(b.entity.id)
        );
      const matching = {
        all: rows,
        deletable: rows.filter(row => row.deletion.canDelete),
        pending: rows.filter(row => row.deletion.pending.length > 0)
      };
      const page = matching[filter].slice(offset, offset + limit);

      const ids = page.map(row => row.entity.id);
      const reaches = await valueReachesOf(db, access, workspace, ids);
      const titles = await readTitles(db, workspace, ids, reaches);
      const names = await namesOf(
        db,
        page.map(row => row.deletion.archive!.archived_by)
      );
      const targetNames = new Map(
        (await listWorkspaceTargets(db, workspace)).map(target => [target.id, target.name])
      );
      const items = await Promise.all(
        page.map(async ({ entity, deletion }) => {
          const archive = deletion.archive!;
          return {
            entity: toEntity(entity),
            title: titles.get(entity.id) ?? entity.id,
            variants:
              (
                await visibleTo(
                  db,
                  access,
                  await db.entities.getEntities(workspace, await subtree(db, workspace, entity.id))
                )
              ).length - 1,
            archived_at: archive.archived_at.toISOString(),
            archived_by: names.get(archive.archived_by ?? '') ?? null,
            reason: archive.reason,
            note: archive.note,
            released: deletion.released,
            pending_targets: deletion.pending.map(target => targetNames.get(target)!),
            delisted_targets: deletion.delisted,
            can_delete: deletion.canDelete,
            deletable_from: deletion.deletableFrom?.toISOString() ?? null
          };
        })
      );
      return {
        items,
        counts: {
          all: matching.all.length,
          deletable: matching.deletable.length,
          pending: matching.pending.length
        },
        delete_after_months: await db.listings.getDeleteAfterMonths(workspace)
      };
    }),

    getPolicy: base.archive.getPolicy.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return {
        delete_after_months: await context.db.listings.getDeleteAfterMonths(input.workspace)
      };
    }),

    setPolicy: base.archive.setPolicy.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await context.db.listings.setDeleteAfterMonths(input.workspace, input.delete_after_months);
      return { delete_after_months: input.delete_after_months };
    })
  }
});

export const createArchiveHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
