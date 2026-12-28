import type { DatabaseAdapter } from '../../db/database';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell } from '../notifications/tell';
import { mayApproveRelease } from './releaseAccess';
import type { PlannedRelease } from './releaseStore';
import { channelLabels } from './staleReleases';

/** Tells those who may sign off a release, once for all its channels, that it waits for them. */
export const notifyApprovers = async (
  db: DatabaseAdapter,
  { release, parts }: PlannedRelease,
  revision: number
) => {
  const waiting = parts.filter(({ plan }) => plan.state === 'waiting_approval');
  const [first] = waiting;
  const role = first?.plan.approval_role ?? null;
  if (first === undefined || role === null) return;
  const { workspace_id: workspace } = release;
  const params: Extract<NotificationParams, { type: 'release.approval' }> = {
    type: 'release.approval',
    release: release.name,
    channel: await channelLabels(db, workspace, waiting),
    products: new Set(waiting.flatMap(({ plan }) => plan.product_ids)).size
  };
  const members = new Set(
    (await db.workspaces.listMemberGrants(workspace))
      .filter(grant => grant.role_id === role)
      .map(grant => grant.user_id)
  );
  for (const user of members) {
    if (user === release.created_by || !(await mayApproveRelease(db, workspace, user, role))) {
      continue;
    }
    await tell(db, {
      workspace,
      user,
      params,
      key: `release.approval:${release.id}:${revision}`,
      channel: first.row.channel_code,
      release: first.row.id
    });
  }
};
