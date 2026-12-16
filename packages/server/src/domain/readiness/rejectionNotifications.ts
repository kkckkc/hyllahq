import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import type { ChannelRejectionDb } from '../rejections/db/rejectionsDatabase';
import { canReadReleases } from '../releases/releaseAccess';
import { toAccess } from '../workspace/access';

const identity = ({ entity_id, locale, field, code, reason }: ChannelRejectionDb) =>
  JSON.stringify([entity_id, locale, field, code, reason]);

/**
 * Tells those who watch the channel what it newly refused: once for each report, not each record.
 * What was already open is not news.
 */
export const notifyRejections = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string,
  reported: readonly ChannelRejectionDb[],
  open: readonly ChannelRejectionDb[]
) => {
  const known = new Set(open.map(identity));
  const rejections = reported.filter(rejection => !known.has(identity(rejection)));
  const first = rejections[0];
  if (!first) return;
  const watchers = await db.releases.watchers(workspace, channel);
  if (watchers.length === 0) return;
  const name = (await db.locales.getChannel(workspace, channel))?.label ?? channel;
  const params: NotificationParams = {
    type: 'channel.rejected',
    channel: name,
    count: new Set(rejections.map(rejection => rejection.entity_id)).size
  };
  for (const id of watchers) {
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
      kind: 'channel.rejected',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      release_channel: channel,
      ...notificationText(params, english),
      params,
      dedupe_key: `channel.rejected:${first.id}`,
      read_at: null,
      created_at: first.created_at
    });
  }
};
