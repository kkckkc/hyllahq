import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { toAccess } from '../workspace/access';
import { canReadReleases } from './releaseAccess';
import { releaseState } from './releaseState';
import type { PlannedRelease } from './releaseStore';

/**
 * Tells those who watch any of its channels how a rollback went, once, when all its channels are
 * done. One that is sent again to the targets that failed is told of again.
 */
export const notifyRollback = async (
  db: DatabaseAdapter,
  { release, parts }: PlannedRelease,
  revision: number
) => {
  if (!parts.some(({ plan }) => plan.rollback !== undefined)) return;
  const outcome = releaseState(parts.map(({ plan }) => plan));
  if (outcome !== 'published' && outcome !== 'partial' && outcome !== 'failed') return;
  const { workspace_id: workspace } = release;
  /** The first channel of the rollback that each of them watches. */
  const watched = new Map<string, PlannedRelease['parts'][number]['row']>();
  for (const { row } of parts) {
    for (const user of await db.releases.watchers(workspace, row.channel_code)) {
      if (!watched.has(user)) watched.set(user, row);
    }
  }
  const params: NotificationParams = { type: 'release.rollback', outcome };
  for (const [id, row] of watched) {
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
      release_channel: row.channel_code,
      release_id: row.id,
      ...notificationText(params, english),
      params,
      dedupe_key: `release.rollback:${release.id}:${revision}`,
      read_at: null,
      created_at: new Date()
    });
  }
};
