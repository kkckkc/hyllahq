import type { DatabaseAdapter } from '../../db/database';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell } from '../notifications/tell';
import type { PublicationData, ReleaseSummary } from './db/releasesDatabase';
import { mayApproveRelease } from './releaseAccess';

/** Tells those who may sign off a release that it waits for them. */
export const notifyApprovers = async (
  db: DatabaseAdapter,
  workspace: string,
  release: ReleaseSummary,
  plan: PublicationData
) => {
  const role = plan.approval_role;
  if (role === null) return;
  const channel = await db.locales.getChannel(workspace, release.channel_code);
  const params: Extract<NotificationParams, { type: 'release.approval' }> = {
    type: 'release.approval',
    release: release.name,
    channel: channel?.label ?? release.channel_code,
    products: plan.product_ids.length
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
      key: `release.approval:${release.id}:${release.publication_revision}`,
      channel: release.channel_code,
      release: release.id
    });
  }
};
