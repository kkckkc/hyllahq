import { type Translator, translatorFor } from '../../i18n/translator';
import { notificationText } from './notificationParams';
import { notificationsContract } from '@hyllahq/api-types/notificationsContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { NotificationDb } from './db/notificationsDatabase';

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
  release_channel: row.release_id ? (row.release_channel ?? null) : null,
  release_id: row.release_id ?? null,
  read_at: row.read_at?.toISOString() ?? null,
  created_at: row.created_at.toISOString()
});

const router = base.router({
  notifications: {
    list: base.notifications.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { items, total, unread } = await context.db.notifications.listNotifications(
        input.workspace,
        context.event.context.user.id,
        { unreadOnly: input.unread_only, limit: input.limit, offset: input.offset }
      );
      const translator = translatorFor(context.event.context.user);
      return { items: items.map(item => toNotification(item, translator)), total, unread };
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
    })
  }
});

export const createNotificationsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
