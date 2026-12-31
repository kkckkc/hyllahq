import { channelScope } from '../channels/channelScope';
import { markReadinessStale } from './markStale';
import { authorize } from '@hyllahq/api-types/permissions';
import { notifyRejections } from './rejectionNotifications';
import { randomUUID } from 'node:crypto';
import { readinessContract } from '@hyllahq/api-types/readinessContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { targetMatchesOf } from '../liveDeliveries/targetMatches';
import { subtree } from '../values/valueService';
import { exportEntityValues, loadExportShaping } from '../variants/flattenExport';
import {
  isViewable,
  requireRecordRight,
  viewableLocales,
  viewableValues
} from '../workspace/recordAccess';
import type { ChannelRejectionDb } from '../rejections/db/rejectionsDatabase';
import { exportedOf, loadRecordTree, readinessOf, toApiRejection } from './readinessService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

// The issues of a whole channel are in channelIssuesOrpc.ts
const { channelIssues: _, ...recordContract } = readinessContract;

const base = implement(recordContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.entities.getEntity(workspace, id), 'Entity not found');
};

const requireChannel = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.locales.getChannel(workspace, code), 'Channel not found');
};

const router = base.router({
  readiness: {
    get: base.readiness.get.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return {
        channels: await readinessOf(
          context.db,
          input.workspace,
          input.id,
          context.event.context.access!
        )
      };
    }),

    targets: base.readiness.targets.handler(async ({ input, context }) => {
      const { db } = context;
      await requireEntity(db, input.workspace, input.id);
      const { rootId } = await loadRecordTree(db, input.workspace, input.id);
      return { targets: await targetMatchesOf(db, input.workspace, rootId) };
    }),

    preview: base.readiness.preview.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      await requireEntity(db, input.workspace, input.id);
      const channel = await requireChannel(db, input.workspace, input.channel);
      const tree = await loadRecordTree(db, input.workspace, input.id);
      const exported = exportedOf(tree, channel.syndication_level ?? 0);
      const members = await db.catalogs.listEffectiveForEntities(input.workspace, exported);
      const leftOutBy = await channelScope(db, channel, exported);
      const eligible = exported.filter(id => {
        const catalogs = members.filter(row => row.entity_id === id).map(row => row.catalog_code);
        return leftOutBy(id, catalogs) === null && authorize(access, 'data.view', { catalogs });
      });
      const variant = input.variant ?? eligible[0];
      if (variant === undefined || !eligible.includes(variant)) {
        throw badRequest('The channel is not sent this record at its syndication level');
      }
      await requireRecordRight(db, access, input.workspace, variant, 'data.view', true);
      if (!isViewable(await viewableLocales(db, access, input.workspace, variant), input.locale)) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      const readable = await viewableValues(db, access, input.workspace, variant);
      const shaping = await loadExportShaping(db, channel, input.locale);
      return {
        entity_id: variant,
        values: await exportEntityValues(db, shaping, variant, readable)
      };
    }),

    dismiss: base.readiness.dismiss.handler(async ({ input, context }) => {
      const { db } = context;
      await requireEntity(db, input.workspace, input.id);
      const tree = await loadRecordTree(db, input.workspace, input.id);
      // A rejection of any record of the tree, so one of an ancestor can be dismissed from below
      const ids = await subtree(db, input.workspace, tree.rootId);
      const rejections = await db.rejections.listRejections(input.workspace, ids);
      const rejection = found(
        rejections.find(rejection => rejection.id === input.rejection) ?? null,
        'Rejection not found'
      );
      await requireRecordRight(
        db,
        context.event.context.access!,
        input.workspace,
        rejection.entity_id,
        'data.edit',
        true
      );
      return db.core.transaction(async tx => {
        const ok = await tx.rejections.deleteRejection(input.workspace, input.rejection);
        await markReadinessStale(tx, input.workspace, { entityIds: [rejection.entity_id] });
        return { ok };
      });
    })
  },

  rejections: {
    report: base.rejections.report.handler(async ({ input, context }) => {
      const { db } = context;
      await requireChannel(db, input.workspace, input.channel);
      const now = new Date();
      const rows: ChannelRejectionDb[] = [];
      for (const [index, rejection] of input.rejections.entries()) {
        const entityId =
          rejection.identifier === undefined
            ? rejection.entity_id!
            : await db.externalIdentifiers.findEntityId(
                input.workspace,
                rejection.identifier.system,
                rejection.identifier.id
              );
        if (
          entityId === null ||
          (await db.entities.getEntity(input.workspace, entityId)) === null
        ) {
          throw badRequest(`Rejection ${index + 1}: the record was not found`);
        }
        if (
          rejection.locale !== '' &&
          (await db.locales.getLocale(input.workspace, rejection.locale)) === null
        ) {
          throw badRequest(`Rejection ${index + 1}: locale ${rejection.locale} was not found`);
        }
        rows.push({
          id: randomUUID(),
          workspace_id: input.workspace,
          channel_code: input.channel,
          entity_id: entityId,
          locale: rejection.locale,
          field: rejection.field,
          code: rejection.code,
          reason: rejection.reason,
          created_at: now
        });
      }
      return db.core.transaction(async tx => {
        // Read before they are cleared, as a channel may send everything it refuses again and again
        const open = await tx.rejections.listRejections(
          input.workspace,
          [...new Set(rows.map(row => row.entity_id))],
          input.channel
        );
        const cleared = input.replace
          ? await tx.rejections.clearRejections(input.workspace, input.channel, [
              ...new Set(rows.map(row => row.entity_id))
            ])
          : 0;
        await tx.rejections.createRejections(rows);
        await markReadinessStale(tx, input.workspace, {
          entityIds: [...new Set(rows.map(row => row.entity_id))]
        });
        await notifyRejections(tx, input.workspace, input.channel, rows, open);
        return { created: rows.length, cleared };
      });
    }),

    list: base.rejections.list.handler(async ({ input, context }) => {
      const { db } = context;
      await requireChannel(db, input.workspace, input.channel);
      await requireEntity(db, input.workspace, input.entity_id);
      return (
        await db.rejections.listRejections(input.workspace, [input.entity_id], input.channel)
      ).map(toApiRejection);
    })
  }
});

export const createChannelReadinessHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
