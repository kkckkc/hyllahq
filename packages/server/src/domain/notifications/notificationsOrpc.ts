import { type Translator, translatorFor } from '../../i18n/translator';
import { canSeeThread } from '../comments/commentService';
import { notificationText } from './notificationParams';
import {
  deliveredByDefault,
  EMAIL_CHANNEL,
  EMAIL_DIGEST_CHANNEL,
  NOTIFICATION_EVENTS,
  notificationsContract
} from '@hyllahq/api-types/notificationsContract';
import { ORPCError } from '@orpc/server';
import { availableChannels } from './channels';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { NotificationDb } from './db/notificationsDatabase';

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(notificationsContract).$context<Context>().use(enforceAccess);

/** Worded for the reader; a notification made without params keeps its stored English text. */
const toNotification = (row: NotificationDb, translator: Translator) => ({
  id: row.id,
  kind: row.kind,
  ...(row.params === null
    ? { title: row.title, body: row.body }
    : notificationText(row.params, translator)),
  asset_id: row.asset_id,
  change_request_id: row.change_request_id,
  view_id: row.view_id,
  job_run_id: row.job_run_id,
  release_channel:
    row.release_id ||
    row.kind === 'channel.rejected' ||
    row.kind === 'channel.issues_export_ready' ||
    row.kind === 'signal.alert'
      ? (row.release_channel ?? null)
      : null,
  entity_id: row.entity_id ?? null,
  release_id: row.release_id ?? null,
  comment_thread_id: row.comment_thread_id ?? null,
  tree_code: row.params?.type === 'taxonomy.new_version' ? row.params.tree : null,
  delivery_target:
    row.params?.type === 'live.finished' || row.params?.type === 'live.failed'
      ? (row.params.target ?? null)
      : null,
  read_at: row.read_at?.toISOString() ?? null,
  created_at: row.created_at.toISOString()
});

const preferencesOf = async (db: DatabaseAdapter, workspace: string, userId: string) => {
  const chosen = await db.notifications.listPreferences(workspace, userId);
  const channels = await availableChannels(db, workspace);
  return {
    channels,
    events: NOTIFICATION_EVENTS.map(event => ({
      event,
      channels: Object.fromEntries(
        channels.map(({ code }) => [
          code,
          chosen.find(choice => choice.event === event && choice.channel === code)?.enabled ??
            deliveredByDefault(event, code)
        ])
      )
    }))
  };
};

const router = base.router({
  notifications: {
    list: base.notifications.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { items, total, unread } = await context.db.notifications.listNotifications(
        input.workspace,
        context.event.context.user.id,
        {
          unreadOnly: input.unread_only,
          limit: input.limit,
          offset: input.offset,
          selected: input.selected
        }
      );
      const translator = translatorFor(context.event.context.user);
      const viewer = {
        workspaceId: input.workspace,
        userId: context.event.context.user.id,
        access: context.event.context.access!
      };
      // The stored text quotes a comment, so it is only shown to who can still see the thread
      const shown = [];
      for (const item of items) {
        const hidden =
          (item.kind === 'comment.mention' || item.kind === 'comment.reply') &&
          !(
            item.comment_thread_id &&
            (await canSeeThread(context.db, viewer, item.comment_thread_id))
          );
        shown.push(
          hidden
            ? {
                ...toNotification(item, translator),
                title: translator.t('notification.commentHidden'),
                body: '',
                comment_thread_id: null
              }
            : toNotification(item, translator)
        );
      }
      return { items: shown, total, unread };
    }),

    markRead: base.notifications.markRead.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const updated = await context.db.notifications.markRead(
        input.workspace,
        context.event.context.user.id,
        input.ids,
        new Date()
      );
      return { updated };
    }),

    preferences: {
      get: base.notifications.preferences.get.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        return preferencesOf(context.db, input.workspace, context.event.context.user.id);
      }),
      update: base.notifications.preferences.update.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const channels = new Set(
          (await availableChannels(context.db, input.workspace)).map(channel => channel.code)
        );
        const unknown = input.changes.find(change => !channels.has(change.channel));
        if (unknown) throw badRequest(`Unknown notification channel '${unknown.channel}'`);
        const userId = context.event.context.user.id;
        // Email as it happens and the digest replace each other
        const replaced = input.changes.flatMap(({ event, channel, enabled }) => {
          const other =
            channel === EMAIL_CHANNEL
              ? EMAIL_DIGEST_CHANNEL
              : channel === EMAIL_DIGEST_CHANNEL
                ? EMAIL_CHANNEL
                : null;
          const chosenToo = input.changes.some(
            change => change.event === event && change.channel === other
          );
          return enabled && other && !chosenToo ? [{ event, channel: other, enabled: false }] : [];
        });
        await context.db.notifications.setPreferences(input.workspace, userId, [
          ...input.changes,
          ...replaced
        ]);
        return preferencesOf(context.db, input.workspace, userId);
      })
    }
  }
});

export const createNotificationsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
