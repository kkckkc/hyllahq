import { dateOf } from '@hyllahq/api-types/assetRights';
import type { AssetRule, RuleResult } from '@hyllahq/api-types/assetDeliveryContract';
import type { DatabaseAdapter } from '../../db/database';
import { readBatches } from '../../utils/batches';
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

/** Each record followed by its ancestors. */
const chainsOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityIds: readonly string[]
): Promise<Map<string, string[]>> => {
  const parents = new Map<string, string | null>();
  let level = [...new Set(entityIds)];
  while (level.length > 0) {
    const found = await readBatches(level, ids => db.entities.getEntities(workspaceId, ids));
    for (const { id, parent_id } of found) parents.set(id, parent_id);
    level = [...new Set(found.flatMap(({ parent_id }) => parent_id ?? []))].filter(
      id => !parents.has(id)
    );
  }
  return new Map(
    entityIds.map(id => {
      const chain = [id];
      let parent = parents.get(id) ?? null;
      while (parent !== null && !chain.includes(parent)) {
        chain.push(parent);
        parent = parents.get(parent) ?? null;
      }
      return [id, chain];
    })
  );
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

const textsBy = <T extends { locale: string; text: string }>(
  rows: readonly T[],
  keyOf: (row: T) => string
) => {
  const texts = new Map<string, Record<string, string>>();
  for (const row of rows) {
    const key = keyOf(row);
    const known = texts.get(key) ?? {};
    known[row.locale] = row.text;
    texts.set(key, known);
  }
  return texts;
};

const within = (reach: 'all' | string[], texts: Record<string, string> | undefined) =>
  reach === 'all' || texts === undefined
    ? texts
    : Object.fromEntries(Object.entries(texts).filter(([locale]) => isViewable(reach, locale)));

/**
 * What a channel receives of the assets of each record in a locale. Everything is asked for at once,
 * however many records there are. A record's assets are those of `resolveAssets`; this adds the
 * channel's say on top, as `resolveChannelAssets` decides it.
 */
export const loadChannelEntries = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityIds: readonly string[],
  channel: string,
  locale: string,
  /** The locales alt text may be taken from, for a record */
  altLocalesOf: (entityId: string) => 'all' | string[] = () => 'all',
  today = dateOf(new Date())
) => {
  const chains = await chainsOf(db, workspaceId, entityIds);
  const inChains = new Set([...chains.values()].flat());
  const [links, hidden, roles, config, locales] = await Promise.all([
    readBatches(inChains, ids => db.assetLinks.listLinks(workspaceId, ids)),
    readBatches(inChains, ids => db.assetLinks.listHidden(workspaceId, ids)),
    db.assetLinks.listRoles(workspaceId),
    db.assetDelivery.getChannelConfig(workspaceId, channel),
    db.locales.listLocales(workspaceId)
  ]);
  const linkIds = links.map(link => link.id);
  const assetIds = new Set(links.map(link => link.asset_id));
  const [assetRows, channels, altRows, defaultAltRows, renditionRows, localeFiles] =
    await Promise.all([
      readBatches(assetIds, ids => db.assets.getAssets(workspaceId, ids)),
      readBatches(linkIds, ids => db.assetDelivery.listLinkChannels(workspaceId, ids)),
      readBatches(linkIds, ids => db.assetLinks.listAlt(workspaceId, ids)),
      readBatches(assetIds, ids => db.assets.listDefaultAlt(workspaceId, ids)),
      readBatches(assetIds, ids =>
        db.assetDelivery.listRenditions(workspaceId, { assetIds: ids, channel })
      ),
      readBatches(assetIds, ids => db.assets.listLocaleFiles(workspaceId, ids))
    ]);

  const roleOrder = new Map(roles.map((role, index) => [role.code, index]));
  const singleRoles = new Set(roles.filter(role => role.single).map(role => role.code));
  const fallbacks = fallbackChain(locales, locale);
  const assets = new Map(assetRows.map(asset => [asset.id, asset]));
  const linksOn = Map.groupBy(links, link => link.entity_id);
  const hiddenOn = Map.groupBy(hidden, row => row.entity_id);
  const renditions = Map.groupBy(renditionRows, row => row.asset_id);
  const files = Map.groupBy(localeFiles, file => file.asset_id);
  const alt = textsBy(altRows, row => row.link_id);
  const defaultAlt = textsBy(defaultAltRows, row => row.asset_id);
  const linkChannels = new Map(
    [...Map.groupBy(channels, row => row.link_id)].map(([id, rows]) => [
      id,
      new Set(rows.map(row => row.channel_code))
    ])
  );

  const entries = new Map<string, ChannelDelivery['entries']>();
  for (const [entityId, chain] of chains) {
    const resolved: ResolvedLink<DeliveredLink>[] = resolveAssets({
      chain,
      links: chain.flatMap(id => linksOn.get(id) ?? []),
      hidden: chain.flatMap(id => hiddenOn.get(id) ?? []),
      singleRoles
    }).toSorted(
      (a, b) =>
        a.depth - b.depth ||
        (roleOrder.get(a.link.role_code) ?? 0) - (roleOrder.get(b.link.role_code) ?? 0)
    );
    const own = [...new Set(resolved.map(entry => entry.link.asset_id))];
    const reach = altLocalesOf(entityId);
    entries.set(
      entityId,
      resolveChannelAssets({
        channel,
        locale,
        today,
        fallbacks,
        resolved,
        assets,
        linkChannels,
        config,
        renditions: own.flatMap(id => renditions.get(id) ?? []),
        alt: new Map(resolved.map(({ link }) => [link.id, within(reach, alt.get(link.id)) ?? {}])),
        defaultAlt: new Map(own.map(id => [id, within(reach, defaultAlt.get(id)) ?? {}])),
        localeFiles: own.flatMap(id => files.get(id) ?? [])
      })
    );
  }
  return { config, roleOrder, renditions, files, entries };
};

/**
 * What a channel receives of a record's assets in a locale, as `loadChannelEntries` tells, and how
 * its rules fare, as `evaluateRules` decides it.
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
  const loaded = await loadChannelEntries(
    db,
    workspaceId,
    [entityId],
    channel,
    locale,
    () => altLocales,
    today
  );
  const { config } = loaded;
  const entries = loaded.entries.get(entityId)!;
  const delivered = countedAssets(entries);
  const white = await db.assetDelivery.listWhiteBackground(
    workspaceId,
    delivered.filter(asset => asset.kind === 'image').map(asset => asset.asset_id)
  );
  return { config, entries, rules: evaluateRules(config.rules.map(toRule), delivered, white) };
};
