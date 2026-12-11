import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { readValues } from '../values/valueService';
import { isViewable, viewableAttributes, viewableLocales } from '../workspace/recordAccess';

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
  const entities = await db.entities.listEntities(
    workspaceId,
    reach === 'all' ? {} : { in_catalogs: reach }
  );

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

    const values = await readValues(db, workspaceId, entity.id, {
      locale,
      channel: channel.code
    });
    // A user limited to attribute groups gets the attributes within reach
    const readable =
      access === undefined
        ? () => true
        : await viewableAttributes(db, access, workspaceId, entity.id);
    exported.push({
      entity_id: entity.id,
      level: depth,
      values: Object.fromEntries(
        values
          .filter(value => readable(value.attribute_id))
          .map(value => [value.attribute_id, value.value])
      )
    });
  }
  return exported;
};
