import { markReadinessStale } from '../readiness/markStale';
import { markQualityStale } from '../quality/markStale';
import { notifyAssetRequirements } from '../readiness/assetRequirementNotifications';
import { subtree } from '../values/valueService';
import { notify as deliver } from '../notifications/notify';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS } from '@hyllahq/api-types/assetsContract';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import type { AssetRowDb } from './db/assetsDatabase';

export const ASSET_RIGHTS_JOB_TYPE = 'assets.notify-rights';

/** How long after the end of its rights people are still told that an asset expired. */
const EXPIRED_NOTICE_DAYS = 7;

export const assetRightsSchedule: SystemSchedule = {
  name: 'notify-asset-rights',
  jobType: ASSET_RIGHTS_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '06:00' }
};

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The users who can edit assets in the workspace. */
const editorsOf = async (db: DatabaseAdapter, workspaceId: string) => {
  const grants = await db.workspaces.listMemberGrants(workspaceId);
  return [
    ...new Set(
      grants.filter(grant => grant.capabilities.includes('data.edit')).map(grant => grant.user_id)
    )
  ];
};

/**
 * Tells the people who can edit assets which assets expire within the warning period, and which
 * expired recently. A user is told once of each asset and expiry date, so running it again, or on
 * the same day, adds nothing.
 */
export const notifyAssetRights = async (db: DatabaseAdapter, now = new Date()) => {
  const today = dateOf(now);
  let created = 0;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    const expiring = await db.assets.listAssetsExpiringBetween(
      workspace.id,
      today,
      addDays(today, ASSET_EXPIRY_WARNING_DAYS)
    );
    const expired = await db.assets.listAssetsExpiringBetween(
      workspace.id,
      addDays(today, -EXPIRED_NOTICE_DAYS),
      addDays(today, -1)
    );
    if (expiring.length === 0 && expired.length === 0) continue;
    const editors = await editorsOf(db, workspace.id);

    const notify = async (
      asset: AssetRowDb,
      kind: 'asset.rights_expiring' | 'asset.rights_expired'
    ) => {
      const expires = asset.expires_at!;
      const params: NotificationParams =
        kind === 'asset.rights_expiring'
          ? { type: kind, asset: asset.name, expires, days: daysBetween(today, expires) }
          : { type: kind, asset: asset.name, expires };
      const text = notificationText(params, english);
      for (const userId of editors) {
        const saved = await deliver(db, {
          id: randomUUID(),
          workspace_id: workspace.id,
          user_id: userId,
          kind,
          asset_id: asset.id,
          change_request_id: null,
          view_id: null,
          job_run_id: null,
          ...text,
          params,
          dedupe_key: `${kind}:${asset.id}:${expires}`,
          read_at: null,
          created_at: now
        });
        if (saved) created += 1;
      }
    };
    for (const asset of expiring) await notify(asset, 'asset.rights_expiring');
    for (const asset of expired) await notify(asset, 'asset.rights_expired');
  }
  return created;
};

/**
 * Has the products evaluated again that link an asset whose rights ended or that came within the
 * warning period, which no write tells of.
 * Looks some days back, so that a run that was missed leaves nothing out.
 */
export const markExpiredAssets = async (db: DatabaseAdapter, now = new Date()) => {
  const today = dateOf(now);
  let marked = 0;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    const linkedTo = async (from: string, to: string) => {
      const ids = new Set<string>();
      for (const asset of await db.assets.listAssetsExpiringBetween(workspace.id, from, to)) {
        for (const link of await db.assetLinks.listLinksOfAsset(workspace.id, asset.id)) {
          ids.add(link.entity_id);
        }
      }
      return ids;
    };
    const entityIds = await linkedTo(addDays(today, -EXPIRED_NOTICE_DAYS), addDays(today, -1));
    // Those that expire soon only get a warning, which does not count towards quality
    const warned = await linkedTo(
      addDays(today, ASSET_EXPIRY_WARNING_DAYS - EXPIRED_NOTICE_DAYS),
      addDays(today, ASSET_EXPIRY_WARNING_DAYS)
    );
    await markReadinessStale(db, workspace.id, { entityIds: [...entityIds, ...warned] });
    // Quality is scored per record, and those below inherit the asset
    const scored = new Set<string>();
    for (const id of entityIds) {
      for (const below of await subtree(db, workspace.id, id)) scored.add(below);
    }
    if (scored.size > 0) await markQualityStale(db, workspace.id, { entityIds: [...scored] });
    marked += entityIds.size;
  }
  return marked;
};

export const createAssetRightsJob = (db: DatabaseAdapter): AnyJobDefinition => ({
  type: ASSET_RIGHTS_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async () => ({
    // First, so that people who are told of it find the record listed as not ready
    marked: await markExpiredAssets(db),
    notified: await notifyAssetRights(db),
    requirements: await notifyAssetRequirements(db)
  })
});
