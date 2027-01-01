import { isFeedFormat, sendsAssetFiles, sendsAssets } from '@hyllahq/api-types/deliveriesContract';
import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { publishedLabeller } from '../locales/modelLabels';
import { loadChannelDelivery } from '../assets/channelAssetService';
import { type SentAsset, withAssets } from '../channels/exportAssets';
import { type SentLinks, withLinks } from '../channels/exportLinks';
import { publicImagePath } from '../assets/publicImages';
import { type ExportedCategories, exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import { channelText, shapeForChannel, textsForChannel } from '../channels/channelTransform';
import type { FieldTexts } from '../channels/fieldTexts';
import { templateFields } from '../deliveries/columnTemplate';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { type ChannelDb, fallbackChain } from '../locales/db/localesDatabase';
import { judge, judgedLocales, loadChecks } from '../rules/ruleChecks';
import { readValues } from '../values/valueService';
import {
  isViewable,
  type ValueReach,
  valueReachOf,
  viewableLocales
} from '../workspace/recordAccess';

export type VariantOption = { name: string; value: string };

export type ExportedEntity = ExportedCategories & {
  entity_id: string;
  level: number;
  values: Record<string, unknown>;
  /** The root of a variant, for channels with a feed, which group variants by it. */
  group_id?: string;
  /** What tells a variant apart from its siblings, for channels with a feed. */
  options?: VariantOption[];
  /** Public image links below the app's URL, the main one first, for channels that have them. */
  images?: string[];
  /** What the links in the values are to, for files that send more of them than an id. */
  links?: SentLinks;
  /** The texts that the values do not tell, for targets that have templates in their layout. */
  texts?: FieldTexts;
  /** The assets the channel delivers of the record, for files that list them. */
  assets?: SentAsset[];
  /** The checks that keep the record from the channel, by the name of the rule. */
  failed_checks?: { name: string; message: string }[];
  /**
   * What the root of a variant held when a release froze it, for targets that list the root itself.
   * Only in releases of channels with such a target.
   */
  parent?: ExportedCategories & { values: Record<string, unknown>; images?: string[] };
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
  // Feeds and Amazon group variants under their root
  const feed = targets.some(
    target =>
      isFeedFormat(target.format) ||
      target.format === 'amazon_listings' ||
      target.format === 'google_merchant'
  );
  const freezesParents = targets.some(
    target => target.format === 'amazon_listings' && target.follows === 'releases'
  );
  // Their files hold names and URLs for links, and so can templates in the other formats
  const hasFiles = targets.some(
    target =>
      target.format === 'json' ||
      target.format === 'csv' ||
      templateFields(target.output_template).size > 0
  );
  const listsAssets = targets.some(sendsAssets);
  const uploadsAssets = targets.some(sendsAssetFiles);
  const taxonomy = exportTaxonomy(db, channel);
  const checks = await loadChecks(db, workspaceId, {
    channel: channel.code,
    severity: 'blocking'
  });
  return {
    channel,
    locale,
    attributes,
    /** Names attributes in the language published */
    nameOf: await publishedLabeller(db, workspaceId, locale),
    locales,
    images,
    feed,
    freezesParents,
    hasFiles,
    listsAssets,
    uploadsAssets,
    taxonomy,
    checks
  };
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

/**
 * The values of the axes of a variant, outermost level first, as the channel reads them. Those the
 * reader cannot see are left out.
 */
const variantOptionsOf = async (
  db: DatabaseAdapter,
  { channel, locale, attributes, locales, nameOf }: ExportShaping,
  entityId: string,
  rootId: string,
  readable?: ValueReach
): Promise<VariantOption[]> => {
  const workspaceId = channel.workspace_id;
  const root = await db.entities.getEntity(workspaceId, rootId);
  if (!root?.variant_definition_id) return [];
  const definition = await db.variants.getDefinition(workspaceId, root.variant_definition_id);
  if (definition === null) return [];
  let depth = 0;
  for (let id: string | null = entityId; id !== null && id !== rootId; depth++) {
    id = (await db.entities.getEntity(workspaceId, id))?.parent_id ?? null;
  }
  const values = new Map(
    (
      await readValues(
        db,
        workspaceId,
        entityId,
        { locale, channel: channel.code },
        readable ? { readable } : {}
      )
    ).map(value => [value.attribute_id, value.value])
  );
  return definition.levels
    .slice(0, depth)
    .flatMap(level => level.axes)
    .flatMap(attributeId => {
      const attribute = attributes.get(attributeId);
      const value = values.get(attributeId);
      if (attribute === undefined || value === undefined) return [];
      const text = channelText(value, channel, attributeId, attribute, locales);
      return text === '' ? [] : [{ name: nameOf(attribute), value: text }];
    });
};

/** The blocking checks a record fails by what the channel is sent of it, whoever may read that. */
const failedChecksOf = async (
  db: DatabaseAdapter,
  { channel, locale, checks }: ExportShaping,
  entityId: string
) => {
  if (checks.length === 0) return [];
  const workspaceId = channel.workspace_id;
  const entity = await db.entities.getEntity(workspaceId, entityId);
  const judged = checks.filter(
    check =>
      check.entity_type_id === entity?.entity_type_id && judgedLocales(check, [locale]).length > 0
  );
  if (entity === null || judged.length === 0) return [];
  const values = await readValues(db, workspaceId, entityId, { locale, channel: channel.code });
  return judged
    .filter(check => judge(check, entity, values).failed.length > 0)
    .map(({ name, message }) => ({ name, message }));
};

/** What an exported record carries besides its values, on channels that ask for it. */
export const exportExtras = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  entityId: string,
  rootId: string,
  readable?: ValueReach
): Promise<
  Pick<ExportedEntity, 'group_id' | 'options' | 'images' | 'failed_checks'> & ExportedCategories
> => {
  const variant = shaping.feed && rootId !== entityId;
  const options = variant ? await variantOptionsOf(db, shaping, entityId, rootId, readable) : [];
  const images = await publicImagesOf(db, shaping, entityId);
  const failed = await failedChecksOf(db, shaping, entityId);
  return {
    ...(await shaping.taxonomy(entityId)),
    ...(variant ? { group_id: rootId } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(failed.length > 0 ? { failed_checks: failed } : {})
  };
};

/** Which texts of values to export besides them: none, all or those of these fields. */
type WantedTexts = 'none' | 'all' | ReadonlySet<string>;

/**
 * The values a channel is sent of one entity, and the texts of them that are wanted. See
 * `exportEntityValues`.
 */
export const exportEntityContent = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  entityId: string,
  wanted: WantedTexts,
  readable?: ValueReach,
  omitted?: ReadonlySet<string>
): Promise<Pick<ExportedEntity, 'values' | 'texts'>> => {
  const { channel, locale, attributes, locales } = shaping;
  const values = await readValues(
    db,
    channel.workspace_id,
    entityId,
    { locale, channel: channel.code },
    readable ? { readable } : {}
  );
  const found = Object.fromEntries(
    values
      .filter(value => !omitted?.has(value.attribute_id))
      .map(value => [value.attribute_id, value.value])
  );
  const texts =
    wanted === 'none' || (wanted !== 'all' && wanted.size === 0)
      ? {}
      : textsForChannel(found, channel, attributes, locales, wanted === 'all' ? undefined : wanted);
  return {
    values: shapeForChannel(found, channel, attributes, locales),
    ...(Object.keys(texts).length > 0 ? { texts } : {})
  };
};

/**
 * The values a channel is sent of one entity, inherited values resolved in. A limited user gets
 * the values within reach, with readable fallbacks for the rest. The values of omitted attributes
 * are left out before anything is made of them, so they are in no templated field either.
 */
export const exportEntityValues = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  entityId: string,
  readable?: ValueReach,
  omitted?: ReadonlySet<string>
) => (await exportEntityContent(db, shaping, entityId, 'none', readable, omitted)).values;

const withParents = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  rows: readonly ExportedEntity[]
): Promise<ExportedEntity[]> => {
  if (!shaping.freezesParents) return [...rows];
  const parents = new Map<string, NonNullable<ExportedEntity['parent']>>();
  for (const { group_id: root } of rows) {
    if (root === undefined || parents.has(root)) continue;
    const { failed_checks: _failed, ...extras } = await exportExtras(db, shaping, root, root);
    parents.set(root, { ...extras, values: await exportEntityValues(db, shaping, root) });
  }
  return rows.map(row =>
    row.group_id === undefined ? row : { ...row, parent: parents.get(row.group_id)! }
  );
};

/**
 * Gives the rows of a release what only some targets need: what their links are to, their assets, and what the
 * roots of variants hold. A release is made by those who can see the whole workspace.
 */
export const withFrozen = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  rows: readonly ExportedEntity[]
) => {
  const linked = shaping.hasFiles ? await withLinks(db, shaping, rows) : rows;
  const listed = shaping.listsAssets
    ? await withAssets(db, shaping, linked, undefined, shaping.uploadsAssets)
    : linked;
  return withParents(db, shaping, listed);
};

/**
 * One entry per entity at the level the channel syndicates, with inherited values resolved in.
 * A branch that ends above that level is exported at its last level. Entities above the level
 * that have variants are left out: their values reach the export through the variants.
 */
export const entitiesAtLevel = (
  entities: readonly (EntityDb & { has_variants?: boolean })[],
  level: number
) => {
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
    return isArchived(entity.id) ||
      !isExportedAt(depth, level, entity.has_variants ?? parents.has(entity.id))
      ? []
      : [{ entity, depth, rootId: rootOf(entity.id) }];
  });
};

/** The channel's catalog and conditions and the caller's reach apply to each record. */
export const channelEntities = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  access?: Access,
  rootIds?: readonly string[]
) => {
  const reach = access === undefined ? 'all' : scopeOf(access, 'data.view');
  const entities = await db.entities.listEntities(channel.workspace_id, {
    root_catalog: channel.catalog_code ?? undefined,
    channel_conditions: channel.criteria ? channel.code : undefined,
    in_catalogs: reach === 'all' ? undefined : reach,
    root_ids: rootIds
  });
  if (channel.catalog_code === null && reach === 'all') return entities;
  const roots = entities.filter(entity => entity.parent_id === null).map(entity => entity.id);
  if (roots.length === 0) return [];
  const fullTree = await db.entities.listEntities(channel.workspace_id, { root_ids: roots });
  const parents = new Set(fullTree.map(entity => entity.parent_id));
  return entities.map(entity => ({ ...entity, has_variants: parents.has(entity.id) }));
};

/** What is told of the exported values besides them. */
export type ExportOptions = {
  /** What the links are to: of all fields, or of these */
  links?: boolean | ReadonlySet<string>;
  /** The fields to tell the texts of */
  texts?: ReadonlySet<string>;
  /** Whether to tell which assets each record has, and with `files` what there is to upload of them */
  assets?: boolean;
  files?: boolean;
};

/**
 * What the channel exports. A record without the category the channel requires is marked with
 * `missing_category`, and one that fails a check that blocks with `failed_checks`: a delivery
 * reports it as rejected, and other readers leave it out.
 */
export const flattenToLevel = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  locale: string,
  access?: Access,
  rootIds?: readonly string[],
  { links = false, texts, assets = false, files = false }: ExportOptions = {}
): Promise<ExportedEntity[]> => {
  const workspaceId = channel.workspace_id;
  const entities = await channelEntities(db, channel, access, rootIds);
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
    const readable = await reachFor?.(entity.id);
    exported.push({
      entity_id: entity.id,
      level: depth,
      ...(await exportEntityContent(db, shaping, entity.id, texts ?? 'none', readable)),
      ...(await exportExtras(db, shaping, entity.id, rootId, readable))
    });
  }
  const linked =
    links === false
      ? exported
      : await withLinks(db, shaping, exported, access, links === true ? undefined : links);
  return assets ? withAssets(db, shaping, linked, access, files) : linked;
};
