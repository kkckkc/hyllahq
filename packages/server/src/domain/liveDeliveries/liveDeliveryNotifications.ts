import type { DatabaseAdapter } from '../../db/database';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell, tellable } from '../notifications/tell';
import type { LiveDeliveryDb, LiveRunDb, LiveTargetRunDb } from './db/liveDeliveriesDatabase';

/** The reason the targets share, if there is one. A run has one target, but from before it can have several. */
const sharedReason = (targets: readonly LiveTargetRunDb[]) => {
  const reasons = new Set(targets.map(({ run }) => run.reason));
  return reasons.size === 1 ? [...reasons][0]! : null;
};

/**
 * Tells the owner, and whoever watches the channel, how a run ended. When it was paused as
 * its owner lost access, the administrators of the workspace are told as well.
 */
export const notifyLiveRun = async (
  db: DatabaseAdapter,
  delivery: LiveDeliveryDb,
  run: LiveRunDb,
  targets: readonly LiveTargetRunDb[]
) => {
  const { id, name, workspace_id: workspace, owner_id } = delivery;
  const target = await db.liveDeliveries.getTarget(id);
  const about = target && { channel: target.channel_code, id: target.id };
  const failed = targets.filter(target => target.run.status === 'failed').length;
  const params: Extract<NotificationParams, { type: 'live.finished' | 'live.failed' }> =
    run.status === 'failed'
      ? {
          type: 'live.failed',
          target: about,
          name,
          reason: run.reason ?? sharedReason(targets),
          targets: targets.length,
          paused: run.reason === 'owner_access'
        }
      : {
          type: 'live.finished',
          target: about,
          name,
          outcome: run.status === 'partial' || run.status === 'skipped' ? run.status : 'sent',
          reason: run.reason ?? sharedReason(targets),
          records: targets.reduce((total, target) => total + target.run.records, 0),
          targets: targets.length,
          failed
        };
  const watchers = target ? await db.releases.watchers(workspace, target.channel_code) : [];
  const administrators = run.reason === 'owner_access';
  for (const user of await tellable(db, workspace, [owner_id, ...watchers], { administrators })) {
    await tell(db, { workspace, user, params, key: `live:${run.id}` });
  }
};
