import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { shapeForChannel } from '../channels/channelTransform';
import { type ChannelDb, fallbackChain } from '../locales/db/localesDatabase';
import { readValues } from '../values/valueService';
import { isViewable, valueReachOf, viewableLocales } from '../workspace/recordAccess';

export type ExportedEntity = {
  entity_id: string;
  level: number;
  values: Record<string, unknown>;
};

/**
 * One entry per entity at the level the channel syndicates, with inherited values resolved in.
 * A branch that ends above that level is exported at its last level. Entities above the level
 * that have variants are left out: their values reach the export through the variants.
 */
export const flattenToLevel = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  locale: string,
  access?: Access
): Promise<ExportedEntity[]> => {
  const workspaceId = channel.workspace_id;
  const level = channel.syndication_level ?? 0;
  const reach = access === undefined ? 'all' : scopeOf(access, 'data.view');
  const entities = await db.entities.listEntities(workspaceId, {
    root_catalog: channel.catalog_code ?? undefined,
    in_catalogs: reach === 'all' ? undefined : reach
  });

  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const parents = new Set(entities.flatMap(entity => (entity.parent_id ? [entity.parent_id] : [])));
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
  const reachFor = access === undefined ? undefined : await valueReachOf(db, access, workspaceId);
  const exported: ExportedEntity[] = [];
  for (const entity of entities) {
    const depth = depthOf(entity.id);
    if (depth !== level && !(depth < level && !parents.has(entity.id))) continue;
    // A user limited to locales gets the records for which the locale is within reach
    if (
      access !== undefined &&
      !isViewable(await viewableLocales(db, access, workspaceId, entity.id), locale)
    ) {
      continue;
    }

    // A limited user gets the values within reach, with readable fallbacks for the rest
    const readable = await reachFor?.(entity.id);
    const values = await readValues(
      db,
      workspaceId,
      entity.id,
      { locale, channel: channel.code },
      readable ? { readable } : {}
    );
    exported.push({
      entity_id: entity.id,
      level: depth,
      values: shapeForChannel(
        Object.fromEntries(values.map(value => [value.attribute_id, value.value])),
        channel,
        attributes,
        locales
      )
    });
  }
  return exported;
};
