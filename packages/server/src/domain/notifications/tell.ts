import { randomUUID } from 'node:crypto';
import type { NotificationKind } from '@hyllahq/api-types/notificationsContract';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { canReadReleases } from '../releases/releaseAccess';
import { toAccess } from '../workspace/access';
import { type NotificationParams, notificationText } from './notificationParams';
import { notify } from './notify';

/** Tells a user something, once for each key. */
export const tell = (
  db: DatabaseAdapter,
  about: {
    workspace: string;
    user: string;
    params: Extract<NotificationParams, { type: NotificationKind }>;
    key: string;
    channel?: string;
    release?: string;
  }
) =>
  notify(db, {
    id: randomUUID(),
    workspace_id: about.workspace,
    user_id: about.user,
    kind: about.params.type,
    asset_id: null,
    change_request_id: null,
    view_id: null,
    job_run_id: null,
    release_channel: about.channel ?? null,
    release_id: about.release ?? null,
    ...notificationText(about.params, english),
    params: about.params,
    dedupe_key: about.key,
    read_at: null,
    created_at: new Date()
  });

/**
 * Those among the users who can still read all of what a workspace publishes, and with
 * `administrators` also whoever manages its members.
 */
export const tellable = async (
  db: DatabaseAdapter,
  workspace: string,
  users: readonly string[],
  { administrators }: { administrators: boolean }
) => {
  const recipients = new Set<string>();
  for (const id of new Set(users)) {
    const user = await db.auth.getUser(id);
    if (
      user?.is_active &&
      canReadReleases(toAccess(user, await db.workspaces.listUserGrants(id, workspace)))
    ) {
      recipients.add(id);
    }
  }
  if (administrators) {
    for (const grant of await db.workspaces.listMemberGrants(workspace)) {
      if (grant.capabilities.includes('members.manage')) recipients.add(grant.user_id);
    }
  }
  return recipients;
};
