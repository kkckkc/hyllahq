import type { NotificationKind } from '@hyllahq/api-types/notificationsContract';
import type { NotificationParams } from '../notificationParams';

export type NotificationDb = {
  id: string;
  workspace_id: string;
  user_id: string;
  kind: NotificationKind;
  /** The asset it is about; null once the asset is deleted. */
  asset_id: string | null;
  /** The change request it is about; null once it is deleted. */
  change_request_id: string | null;
  /** The saved view it is about; null once it is deleted. */
  view_id: string | null;
  /** The bulk action or undo it is about; its run may since have been purged. */
  job_run_id: string | null;
  /** In English; shown when there are no params to word it from. */
  title: string;
  body: string;
  params: NotificationParams | null;
  /** What the notification is about, so that it is made once for a user. */
  dedupe_key: string;
  release_channel?: string | null;
  release_id?: string | null;
  comment_thread_id?: string | null;
  read_at: Date | null;
  created_at: Date;
};

export type NotificationsDatabase = {
  /** Saves it unless the user has one with its dedupe key; returns whether it was saved. */
  createNotification(notification: NotificationDb): Promise<boolean>;
  /** The user's notifications, newest first, and how many they have and have not read. */
  listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number }
  ): Promise<{ items: NotificationDb[]; total: number; unread: number }>;
  /** Marks the user's notifications read, the given ones or all; returns how many changed. */
  markRead(
    workspaceId: string,
    userId: string,
    ids: readonly string[] | undefined,
    at: Date
  ): Promise<number>;
};
