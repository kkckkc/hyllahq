import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { loadChannelDelivery } from '../assets/channelAssetService';
import { publicImagePath } from '../assets/publicImages';
import { type ExportedCategory, exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import { shapeForChannel } from '../channels/channelTransform';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { type ChannelDb, fallbackChain } from '../locales/db/localesDatabase';
import { readValues } from '../values/valueService';
import {
  isViewable,
  type ValueReach,
  valueReachOf,
  viewableLocales
} from '../workspace/recordAccess';

export type ExportedEntity = {
  entity_id: string;
  level: number;
  values: Record<string, unknown>;
  /** The root of a variant, for channels with a feed, which group variants by it. */
  group_id?: string;
  /** Public image links below the app's URL, the main one first, for channels that have them. */
  images?: string[];
  /** The category in the imported taxonomy the channel classifies by. */
  category?: ExportedCategory;
};

/**
 * Whether an entity is exported by a channel that syndicates the level: an entity at the level,
 * or one above it that has no variants, as its branch ends there.
 */
export const isExportedAt = (depth: number, level: number, hasVariants: boolean) =>
  depth === level || (depth < level && !hasVariants);

/** What shaping a channel's export needs, loaded once for all of its records. */
export type ExportShaping = Awaited<ReturnType<typeof loadExportShaping>>;

export const loadExportShaping = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  locale: string
) => {
  const workspaceId = channel.workspace_id;
  const attributes = new Map(
    (await db.attributes.listAttributes(workspaceId, true)).map(attribute => [
      attribute.id,
      attribute
    ])
  );
  // Where a channel's overrides are looked for, in the order values are
  const locales =
    locale === ''
      ? []
      : [locale, ...fallbackChain(await db.locales.listLocales(workspaceId), locale)];
  const [config, targets] = await Promise.all([
    db.assetDelivery.getChannelConfig(workspaceId, channel.code),
    db.deliveries.listTargets(workspaceId, channel.code)
  ]);
  // The first rendition of the channel is the one linked to
  const rendition = config.public_images ? config.renditions[0]?.code : undefined;
  const images =
    rendition === undefined
      ? null
      : {
          rendition,
          roles: (await db.assetLinks.listRoles(workspaceId)).map(role => role.code)
        };
  const feed = targets.some(target => target.format === 'google_xml');
  const taxonomy = exportTaxonomy(db, channel);
  return { channel, locale, attributes, locales, images, feed, taxonomy };
};

export const publicImagesOf = async (
  db: DatabaseAdapter,
  { channel, locale, images }: ExportShaping,
  entityId: string
) => {
  if (images === null) return [];
  const workspaceId = channel.workspace_id;
  const { entries } = await loadChannelDelivery(db, workspaceId, entityId, channel.code, locale);
  // By role before depth, so that an inherited main image comes before a variant's gallery
  const delivered = entries
    .filter(entry => entry.delivered && entry.asset.kind === 'image')
    .toSorted(
      (a, b) => images.roles.indexOf(a.link.role_code) - images.roles.indexOf(b.link.role_code)
    );
  const assetIds = [...new Set(delivered.map(entry => entry.asset.id))];
  const renditions = new Map(
    (await db.assetDelivery.listRenditions(workspaceId, { assetIds, channel: channel.code }))
      .filter(row => row.rendition_code === images.rendition)
      .map(row => [row.asset_id, row])
  );
  return assetIds.flatMap(id => {
    const row = renditions.get(id);
    return row === undefined ? [] : [publicImagePath(workspaceId, row)];
  });
};

/** What an exported record carries besides its values, on channels that ask for it. */
export const exportExtras = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  entityId: string,
  rootId: string
): Promise<Pick<ExportedEntity, 'group_id' | 'images' | 'category'>> => {
  const images = await publicImagesOf(db, shaping, entityId);
  const category = await shaping.taxonomy(entityId);
  return {
    ...(category ? { category } : {}),
    ...(shaping.feed && rootId !== entityId ? { group_id: rootId } : {}),
    ...(images.length > 0 ? { images } : {})
  };
};

/**
 * The values a channel is sent of one entity, inherited values resolved in. A limited user gets
 * the values within reach, with readable fallbacks for the rest.
 */
export const exportEntityValues = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  entityId: string,
  readable?: ValueReach
) => {
  const { channel, locale, attributes, locales } = shaping;
  const values = await readValues(
    db,
    channel.workspace_id,
    entityId,
    { locale, channel: channel.code },
    readable ? { readable } : {}
  );
  return shapeForChannel(
    Object.fromEntries(values.map(value => [value.attribute_id, value.value])),
    channel,
    attributes,
    locales
  );
};

/**
 * One entry per entity at the level the channel syndicates, with inherited values resolved in.
 * A branch that ends above that level is exported at its last level. Entities above the level
 * that have variants are left out: their values reach the export through the variants.
 */
export const entitiesAtLevel = (entities: readonly EntityDb[], level: number) => {
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const parents = new Set(entities.flatMap(entity => (entity.parent_id ? [entity.parent_id] : [])));
  const rootOf = (id: string) => {
    let root = id;
    for (
      let parent = byId.get(root)?.parent_id;
      parent != null;
      parent = byId.get(root)?.parent_id
    ) {
      root = parent;
    }
    return root;
  };
  const depthOf = (id: string): number => {
    let depth = 0;
    for (
      let parent = byId.get(id)?.parent_id ?? null;
      parent !== null;
      parent = byId.get(parent)?.parent_id ?? null
    ) {
      depth++;
    }
    return depth;
  };

  // Archived records, and everything below them, are off every channel
  const isArchived = (id: string) => {
    for (
      let entity = byId.get(id);
      entity !== undefined;
      entity = byId.get(entity.parent_id ?? '')
    ) {
      if (entity.status === 'archived') return true;
    }
    return false;
  };

  return entities.flatMap(entity => {
    const depth = depthOf(entity.id);
    return isArchived(entity.id) || !isExportedAt(depth, level, parents.has(entity.id))
      ? []
      : [{ entity, depth, rootId: rootOf(entity.id) }];
  });
};

/** The channel's catalog and the caller's reach both apply to the root of each tree. */
export const channelEntities = (
  db: DatabaseAdapter,
  channel: ChannelDb,
  access?: Access,
  rootIds?: readonly string[]
) => {
  const reach = access === undefined ? 'all' : scopeOf(access, 'data.view');
  return db.entities.listEntities(channel.workspace_id, {
    root_catalog: channel.catalog_code ?? undefined,
    in_catalogs: reach === 'all' ? undefined : reach,
    root_ids: rootIds
  });
};

export const flattenToLevel = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  locale: string,
  access?: Access
): Promise<ExportedEntity[]> => {
  const workspaceId = channel.workspace_id;
  const entities = await channelEntities(db, channel, access);
  const shaping = await loadExportShaping(db, channel, locale);
  const reachFor = access === undefined ? undefined : await valueReachOf(db, access, workspaceId);
  const exported: ExportedEntity[] = [];
  for (const { entity, depth, rootId } of entitiesAtLevel(
    entities,
    channel.syndication_level ?? 0
  )) {
    // A user limited to locales gets the records for which the locale is within reach
    if (
      access !== undefined &&
      !isViewable(await viewableLocales(db, access, workspaceId, entity.id), locale)
    ) {
      continue;
    }
    exported.push({
      entity_id: entity.id,
      level: depth,
      values: await exportEntityValues(db, shaping, entity.id, await reachFor?.(entity.id)),
      ...(await exportExtras(db, shaping, entity.id, rootId))
    });
  }
  return exported;
};
