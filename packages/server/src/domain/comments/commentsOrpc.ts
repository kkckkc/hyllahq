import { commentsContract } from '@hyllahq/api-types/commentsContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { nameLocalesOf } from '../locales/modelLabels';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { readTitles } from '../variants/variantTree';
import { toStored } from '../values/valuesOrpc';
import { valueReachesOf } from '../workspace/recordAccess';
import {
  audienceOf,
  createThread,
  getNotificationLevel,
  listThreads,
  loadThread,
  replyToThread,
  setNotificationLevel,
  setThreadFollowing,
  setThreadResolved,
  toApiThreads,
  type Viewer
} from './commentService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(commentsContract).$context<Context>().use(enforceAccess);

const viewerOf = async (context: Context, workspace: string): Promise<Viewer> => {
  await requireWorkspace(context.db, workspace);
  return {
    workspaceId: workspace,
    userId: context.event.context.user.id,
    access: context.event.context.access!,
    nameLocales: nameLocalesOf(context.event)
  };
};

const router = base.router({
  comments: {
    listForEntity: base.comments.listForEntity.handler(async ({ input, context }) =>
      listThreads(context.db, await viewerOf(context, input.workspace), input.entityId)
    ),

    create: base.comments.create.handler(async ({ input, context }) =>
      createThread(context.db, await viewerOf(context, input.workspace), input)
    ),

    mentionable: base.comments.mentionable.handler(async ({ input, context }) => {
      const viewer = await viewerOf(context, input.workspace);
      const audience = await audienceOf(
        context.db,
        input.workspace,
        input.entityId,
        input.attribute_id === undefined
          ? null
          : { attributeId: input.attribute_id, locale: toStored(input.locale) }
      );
      return [...audience.values()]
        .filter(({ user }) => user.id !== viewer.userId)
        .map(({ user }) => ({ id: user.id, name: user.display_name }))
        .toSorted((a, b) => a.name.localeCompare(b.name));
    }),

    get: base.comments.get.handler(async ({ input, context }) => {
      const viewer = await viewerOf(context, input.workspace);
      const thread = await loadThread(context.db, viewer, input.threadId);
      const entity = await context.db.entities.getEntity(input.workspace, thread.entity_id);
      const reaches = await valueReachesOf(context.db, viewer.access, input.workspace, [
        thread.entity_id
      ]);
      const titles = await readTitles(context.db, input.workspace, [thread.entity_id], reaches);
      const [shown] = await toApiThreads(context.db, viewer, [thread]);
      return {
        ...shown!,
        entity_type_id: entity!.entity_type_id,
        record_title: titles.get(thread.entity_id) ?? thread.entity_id
      };
    }),

    reply: base.comments.reply.handler(async ({ input, context }) =>
      replyToThread(context.db, await viewerOf(context, input.workspace), input.threadId, input)
    ),

    follow: base.comments.follow.handler(async ({ input, context }) =>
      setThreadFollowing(
        context.db,
        await viewerOf(context, input.workspace),
        input.threadId,
        input.following
      )
    ),

    getNotificationLevel: base.comments.getNotificationLevel.handler(
      async ({ input, context }) => ({
        level: await getNotificationLevel(
          context.db,
          await viewerOf(context, input.workspace),
          input.entityId
        )
      })
    ),

    setNotificationLevel: base.comments.setNotificationLevel.handler(
      async ({ input, context }) => ({
        level: await setNotificationLevel(
          context.db,
          await viewerOf(context, input.workspace),
          input.entityId,
          input.level
        )
      })
    ),

    setResolved: base.comments.setResolved.handler(async ({ input, context }) =>
      setThreadResolved(
        context.db,
        await viewerOf(context, input.workspace),
        input.threadId,
        input.resolved
      )
    )
  }
});

export const createCommentsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
