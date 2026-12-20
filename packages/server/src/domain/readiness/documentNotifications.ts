import { randomUUID } from 'node:crypto';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { loadChannelDelivery } from '../assets/channelAssetService';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { readTitles } from '../variants/variantTree';
import { toAccess } from '../workspace/access';
import { rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import { documentStatus, requiredDocumentRoles } from './documentRequirements';

/** How long after the end of a document people are still told that it expired. */
const EXPIRED_NOTICE_DAYS = 7;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

type Finding = {
  entityId: string;
  channel: string;
  channelLabel: string;
  role: string;
  roleLabel: string;
  kind: 'document.missing' | 'document.expiring' | 'document.expired';
  expires: string | null;
};

/**
 * Tells the people who can edit a record when a document its families require for a channel is
 * missing, expires within the warning period, or expired in the past week. Only the root records
 * that are active and in the catalog of the channel are looked at, and a user is told once of each
 * record, channel, role and expiry date, so running it again adds nothing.
 */
export const notifyDocumentRequirements = async (db: DatabaseAdapter, now = new Date()) => {
  const today = dateOf(now);
  let created = 0;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    const requirements = await db.requirements.listDocumentRequirements(workspace.id);
    if (requirements.length === 0) continue;
    const channels = await db.locales.listChannels(workspace.id);
    const roles = new Map(
      (await db.assetLinks.listRoles(workspace.id)).map(role => [role.code, role.label])
    );

    const findings: Finding[] = [];
    for (const family of await db.entities.listFamilies(workspace.id)) {
      const needed = channels.flatMap(channel =>
        requiredDocumentRoles(
          requirements,
          { entity_type_id: family.entity_type_id, family_id: family.id },
          channel.code
        ).map(role => ({ channel, role }))
      );
      if (needed.length === 0) continue;
      const records = (
        await db.entities.listEntities(workspace.id, { family_id: family.id })
      ).filter(entity => entity.parent_id === null && entity.status === 'active');
      for (const record of records) {
        const catalogs = (
          await db.catalogs.listEffectiveForEntities(workspace.id, [record.id])
        ).map(catalog => catalog.catalog_code);
        const deliveries = new Map<string, Awaited<ReturnType<typeof loadChannelDelivery>>>();
        for (const { channel, role } of needed) {
          if (channel.catalog_code !== null && !catalogs.includes(channel.catalog_code)) continue;
          if (!deliveries.has(channel.code)) {
            deliveries.set(
              channel.code,
              await loadChannelDelivery(
                db,
                workspace.id,
                record.id,
                channel.code,
                channel.locale_codes.toSorted()[0] ?? '',
                'all',
                today
              )
            );
          }
          const entries = deliveries.get(channel.code)!.entries.map(entry => ({
            role_code: entry.link.role_code,
            kind: entry.asset.kind,
            expires_at: entry.asset.expires_at,
            expired: entry.reason === 'rights_expired',
            held_back: entry.reason !== null && entry.reason !== 'rights_expired'
          }));
          const { status, expires } = documentStatus(entries, role, today);
          if (status === 'ok') continue;
          if (status === 'expired' && (expires ?? '') < addDays(today, -EXPIRED_NOTICE_DAYS)) {
            continue;
          }
          findings.push({
            entityId: record.id,
            channel: channel.code,
            channelLabel: channel.label,
            role,
            roleLabel: roles.get(role) ?? role,
            kind: `document.${status}`,
            expires
          });
        }
      }
    }
    if (findings.length === 0) continue;

    const grants = await db.workspaces.listMemberGrants(workspace.id);
    const editors = [
      ...new Set(
        grants.filter(grant => grant.capabilities.includes('data.edit')).map(grant => grant.user_id)
      )
    ];
    for (const userId of editors) {
      const user = await db.auth.getUser(userId);
      if (!user?.is_active) continue;
      const access = toAccess(user, await db.workspaces.listUserGrants(userId, workspace.id));
      if (!authorizeSomewhere(access, 'data.edit')) continue;
      for (const finding of findings) {
        if (
          (await rightOnRecord(db, access, workspace.id, finding.entityId, 'data.edit')) !==
          'allowed'
        ) {
          continue;
        }
        const reach = await valueReachesOf(db, access, workspace.id, [finding.entityId]);
        const record =
          (await readTitles(db, workspace.id, [finding.entityId], reach)).get(finding.entityId) ??
          finding.entityId;
        const base = { record, channel: finding.channelLabel, role: finding.roleLabel };
        const params: NotificationParams =
          finding.kind === 'document.missing'
            ? { type: finding.kind, ...base }
            : finding.kind === 'document.expiring'
              ? {
                  type: finding.kind,
                  ...base,
                  expires: finding.expires!,
                  days: Math.max(0, daysBetween(today, finding.expires!))
                }
              : { type: finding.kind, ...base, expires: finding.expires! };
        const saved = await notify(db, {
          id: randomUUID(),
          workspace_id: workspace.id,
          user_id: userId,
          kind: finding.kind,
          asset_id: null,
          change_request_id: null,
          view_id: null,
          job_run_id: null,
          release_channel: finding.channel,
          entity_id: finding.entityId,
          ...notificationText(params, english),
          params,
          dedupe_key: `${finding.kind}:${finding.entityId}:${finding.channel}:${finding.role}:${finding.expires ?? ''}`,
          read_at: null,
          created_at: now
        });
        if (saved) created += 1;
      }
    }
  }
  return created;
};
