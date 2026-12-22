import { dateOf } from '@hyllahq/api-types/assetRights';
import type { AssetRule, RuleResult } from '@hyllahq/api-types/assetDeliveryContract';
import type { DatabaseAdapter } from '../../db/database';
import { fallbackChain } from '../locales/db/localesDatabase';
import { isViewable } from '../workspace/recordAccess';
import { type CountedAsset, evaluateRules } from './channelAssetRules';
import type { ChannelAssetConfigDb, ChannelAssetRuleDb } from './db/assetDeliveryDatabase';
import type { AssetRowDb } from './db/assetsDatabase';
import { type ResolvedLink, resolveAssets } from './resolveAssets';
import { type ChannelAssetEntry, resolveChannelAssets } from './resolveChannelAssets';

type DeliveredLink = {
  id: string;
  entity_id: string;
  role_code: string;
  asset_id: string;
};

export type ChannelDelivery = {
  config: ChannelAssetConfigDb;
  entries: ChannelAssetEntry<AssetRowDb, DeliveredLink>[];
  rules: RuleResult[];
};

export const toRule = (rule: ChannelAssetRuleDb): AssetRule => ({
  id: rule.id,
  type: rule.type,
  role: rule.role_code,
  count: rule.count
});

/** The record followed by its ancestors. */
const chainOf = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const chain = [entityId];
  let parent = (await db.entities.getEntity(workspaceId, entityId))?.parent_id ?? null;
  while (parent !== null && !chain.includes(parent)) {
    chain.push(parent);
    parent = (await db.entities.getEntity(workspaceId, parent))?.parent_id ?? null;
  }
  return chain;
};

/** The assets a record counts as delivered to a channel: held back only for want of a rendition. */
export const countedAssets = (entries: ChannelDelivery['entries']): CountedAsset[] =>
  entries
    .filter(entry => entry.reason === null || entry.reason === 'rendition_pending')
    .map(entry => ({
      asset_id: entry.asset.id,
      kind: entry.asset.kind,
      role: entry.link.role_code
    }));

/**
 * What a channel receives of a record's assets in a locale, and how its rules fare. The record's
 * assets are those of `resolveAssets`; this adds the channel's say on top, as `resolveChannelAssets`
 * and `evaluateRules` decide it.
 */
export const loadChannelDelivery = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  channel: string,
  locale: string,
  altLocales: 'all' | string[] = 'all',
  today = dateOf(new Date())
): Promise<ChannelDelivery> => {
  const chain = await chainOf(db, workspaceId, entityId);
  const [links, hidden, roles, config, locales] = await Promise.all([
    db.assetLinks.listLinks(workspaceId, chain),
    db.assetLinks.listHidden(workspaceId, chain),
    db.assetLinks.listRoles(workspaceId),
    db.assetDelivery.getChannelConfig(workspaceId, channel),
    db.locales.listLocales(workspaceId)
  ]);
  const roleOrder = new Map(roles.map((role, index) => [role.code, index]));
  const resolved: ResolvedLink<DeliveredLink>[] = resolveAssets({
    chain,
    links,
    hidden,
    singleRoles: new Set(roles.filter(role => role.single).map(role => role.code))
  }).toSorted(
    (a, b) =>
      a.depth - b.depth ||
      (roleOrder.get(a.link.role_code) ?? 0) - (roleOrder.get(b.link.role_code) ?? 0)
  );

  const assets = new Map<string, AssetRowDb>();
  for (const assetId of new Set(resolved.map(entry => entry.link.asset_id))) {
    const asset = await db.assets.getAsset(workspaceId, assetId);
    if (asset !== null) assets.set(assetId, asset);
  }
  const linkIds = resolved.map(entry => entry.link.id);
  const [channels, altRows, defaultAltRows, renditions, localeFiles] = await Promise.all([
    db.assetDelivery.listLinkChannels(workspaceId, linkIds),
    db.assetLinks.listAlt(workspaceId, linkIds),
    db.assets.listDefaultAlt(workspaceId, [...assets.keys()]),
    db.assetDelivery.listRenditions(workspaceId, { assetIds: [...assets.keys()], channel }),
    db.assets.listLocaleFiles(workspaceId, [...assets.keys()])
  ]);
  const linkChannels = new Map<string, Set<string>>();
  for (const row of channels) {
    linkChannels.set(
      row.link_id,
      (linkChannels.get(row.link_id) ?? new Set()).add(row.channel_code)
    );
  }
  const alt = new Map<string, Record<string, string>>();
  for (const row of altRows) {
    if (!isViewable(altLocales, row.locale)) continue;
    alt.set(row.link_id, { ...alt.get(row.link_id), [row.locale]: row.text });
  }
  const defaultAlt = new Map<string, Record<string, string>>();
  for (const row of defaultAltRows) {
    if (!isViewable(altLocales, row.locale)) continue;
    defaultAlt.set(row.asset_id, { ...defaultAlt.get(row.asset_id), [row.locale]: row.text });
  }

  const entries = resolveChannelAssets({
    channel,
    locale,
    today,
    fallbacks: fallbackChain(locales, locale),
    resolved,
    assets,
    linkChannels,
    config,
    renditions,
    alt,
    defaultAlt,
    localeFiles
  });
  const delivered = countedAssets(entries);
  const white = await db.assetDelivery.listWhiteBackground(
    workspaceId,
    delivered.filter(asset => asset.kind === 'image').map(asset => asset.asset_id)
  );
  return { config, entries, rules: evaluateRules(config.rules.map(toRule), delivered, white) };
};
