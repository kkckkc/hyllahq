import type { NotificationEvent, NotificationKind } from '@hyllahq/api-types/notificationsContract';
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
  /** The record it is about; null once it is deleted. */
  entity_id?: string | null;
  release_id?: string | null;
  comment_thread_id?: string | null;
  /** False when the user only gets it elsewhere; the inbox then leaves it out. Default true. */
  in_app?: boolean;
  /** True while it waits to be emailed in the daily digest of the user. Default false. */
  digest_pending?: boolean;
  read_at: Date | null;
  created_at: Date;
};

export type NotificationPreferenceDb = {
  event: NotificationEvent;
  channel: string;
  enabled: boolean;
};

export type NotificationsDatabase = {
  /** Saves it unless the user has one with its dedupe key; returns whether it was saved. */
  createNotification(notification: NotificationDb): Promise<boolean>;
  getNotification(id: string): Promise<NotificationDb | null>;
  /**
   * The user's inbox, newest first, and how many in it they have and have not read. `selected` is
   * listed even if it is not delivered to the inbox.
   */
  listNotifications(
    workspaceId: string,
    userId: string,
    options: { unreadOnly: boolean; limit: number; offset: number; selected?: string }
  ): Promise<{ items: NotificationDb[]; total: number; unread: number }>;
  /** Marks the user's notifications read, the given ones or all; returns how many changed. */
  markRead(
    workspaceId: string,
    userId: string,
    ids: readonly string[] | undefined,
    at: Date
  ): Promise<number>;
  /** The users who have notifications waiting for their daily digest, per workspace. */
  listDigestRecipients(): Promise<{ workspace_id: string; user_id: string }[]>;
  /** What waits for the daily digest of the user, oldest first. */
  listDigestNotifications(workspaceId: string, userId: string): Promise<NotificationDb[]>;
  /** Takes the notifications off the digest, as they were sent or are not to be sent. */
  clearDigest(ids: readonly string[]): Promise<void>;
  listPreferences(workspaceId: string, userId: string): Promise<NotificationPreferenceDb[]>;
  /** Saves the choices, replacing earlier ones for the same event and channel. */
  setPreferences(
    workspaceId: string,
    userId: string,
    preferences: readonly NotificationPreferenceDb[]
  ): Promise<void>;
};
