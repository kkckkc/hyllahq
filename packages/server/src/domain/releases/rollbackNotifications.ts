import { notify } from '../notifications/notify';
import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { toAccess } from '../workspace/access';
import type { ReleaseSummary } from './db/releasesDatabase';
import { canReadReleases } from './releaseAccess';

export const notifyRollback = async (
  db: DatabaseAdapter,
  workspace: string,
  release: ReleaseSummary,
  outcome: 'published' | 'partial' | 'failed'
) => {
  const params: NotificationParams = { type: 'release.rollback', outcome };
  for (const id of await db.releases.watchers(workspace, release.channel_code)) {
    const user = await db.auth.getUser(id);
    if (
      !user?.is_active ||
      !canReadReleases(toAccess(user, await db.workspaces.listUserGrants(id, workspace)))
    ) {
      continue;
    }
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspace,
      user_id: id,
      kind: 'release.rollback',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      release_channel: release.channel_code,
      release_id: release.id,
      ...notificationText(params, english),
      params,
      dedupe_key: `release.rollback:${release.id}`,
      read_at: null,
      created_at: new Date()
    });
  }
};
