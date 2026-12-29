import { randomUUID } from 'node:crypto';
import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import type { AssetKind } from '@hyllahq/api-types/assetsContract';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import type { AssetRequirementKey } from '../requirements/db/requirementsDatabase';
import { channelScope } from '../channels/channelScope';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { loadChannelDelivery } from '../assets/channelAssetService';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import { readTitles } from '../variants/variantTree';
import { toAccess } from '../workspace/access';
import { rightOnRecord, valueReachesOf } from '../workspace/recordAccess';
import { type AssetEntry, assetEntriesOf, assetStatus, requiredAssets } from './assetRequirements';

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
  assetKind: AssetKind;
  kind: 'asset.missing' | 'document.missing' | 'document.expiring' | 'document.expired';
  expires: string | null;
  found: number;
  required: number;
};

/**
 * What to tell of a requirement, if anything. Documents have kinds of their own, except when some
 * but too few are linked. An image or video that expires soon is told of by `notifyAssetRights`.
 */
const findingKind = (
  { kind, min_count }: AssetRequirementKey,
  { status, found }: ReturnType<typeof assetStatus>
): Finding['kind'] | null => {
  if (status === 'ok') return null;
  if (kind !== 'document') return status === 'expiring' ? null : 'asset.missing';
  return status === 'missing' && min_count > 1 && found > 0
    ? 'asset.missing'
    : `document.${status}`;
};

/**
 * Tells the people who can edit a record when assets its family requires for a channel are
 * missing, when a document expires within the warning period, and when one expired in the past week.
 * Requirements that only count towards quality are left out. Only the root records
 * that are active and in the catalog of the channel are looked at, and a user is told once of each
 * record, channel, role and expiry date, so running it again adds nothing.
 */
export const notifyAssetRequirements = async (db: DatabaseAdapter, now = new Date()) => {
  const today = dateOf(now);
  let created = 0;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    const requirements = await db.requirements.listAssetRequirements(workspace.id);
    if (requirements.length === 0) continue;
    const channels = await db.locales.listChannels(workspace.id);
    const roles = new Map(
      (await db.assetLinks.listRoles(workspace.id)).map(role => [role.code, role.label])
    );

    const findings: Finding[] = [];
    for (const family of await db.entities.listFamilies(workspace.id)) {
      const needed = channels.flatMap(channel =>
        requiredAssets(
          requirements,
          { entity_type_id: family.entity_type_id, family_id: family.id },
          channel.code
        )
          .filter(requirement => requirement.blocking)
          .map(requirement => ({ channel, requirement }))
      );
      if (needed.length === 0) continue;
      const records = (
        await db.entities.listEntities(workspace.id, { family_id: family.id })
      ).filter(entity => entity.parent_id === null && entity.status === 'active');
      const scopes = new Map(
        await Promise.all(
          needed.map(
            async ({ channel }) =>
              [
                channel.code,
                await channelScope(
                  db,
                  channel,
                  records.map(record => record.id)
                )
              ] as const
          )
        )
      );
      for (const record of records) {
        const catalogs = (
          await db.catalogs.listEffectiveForEntities(workspace.id, [record.id])
        ).map(catalog => catalog.catalog_code);
        const deliveries = new Map<string, AssetEntry[]>();
        for (const { channel, requirement } of needed) {
          if (scopes.get(channel.code)!(record.id, catalogs) !== null) continue;
          if (!deliveries.has(channel.code)) {
            deliveries.set(
              channel.code,
              assetEntriesOf(
                (
                  await loadChannelDelivery(
                    db,
                    workspace.id,
                    record.id,
                    channel.code,
                    channel.locale_codes.toSorted()[0] ?? '',
                    'all',
                    today
                  )
                ).entries
              )
            );
          }
          const result = assetStatus(deliveries.get(channel.code)!, requirement, today);
          const kind = findingKind(requirement, result);
          if (kind === null) continue;
          if (
            result.status === 'expired' &&
            (result.expires ?? '') < addDays(today, -EXPIRED_NOTICE_DAYS)
          ) {
            continue;
          }
          findings.push({
            entityId: record.id,
            channel: channel.code,
            channelLabel: channel.label,
            role: requirement.role_code,
            roleLabel: roles.get(requirement.role_code) ?? requirement.role_code,
            assetKind: requirement.kind,
            kind,
            expires: kind === 'asset.missing' ? null : result.expires,
            found: result.found,
            required: requirement.min_count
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
          finding.kind === 'asset.missing'
            ? {
                type: finding.kind,
                ...base,
                asset_kind: finding.assetKind,
                found: finding.found,
                required: finding.required
              }
            : finding.kind === 'document.missing'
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
          dedupe_key: `${finding.kind}:${finding.entityId}:${finding.channel}:${finding.role}:${finding.kind === 'asset.missing' ? finding.assetKind : (finding.expires ?? '')}`,
          read_at: null,
          created_at: now
        });
        if (saved) created += 1;
      }
    }
  }
  return created;
};
