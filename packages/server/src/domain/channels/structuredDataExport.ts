import type { Access } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import {
  channelEntities,
  entitiesAtLevel,
  exportEntityValues,
  loadExportShaping,
  publicImagesOf
} from '../variants/flattenExport';
import { isViewable, viewableLocales, viewableValues } from '../workspace/recordAccess';
import { toStructuredData } from './structuredData';

/** JSON-LD for a single product page, with the same reach and levels as the channel's export. */
export const exportStructuredData = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  rootId: string,
  locale: string,
  access: Access,
  publicAppUrl?: string
) => {
  const workspace = channel.workspace_id;
  const entities = await channelEntities(db, channel, access, [rootId]);
  const root = entities.find(entity => entity.id === rootId);
  const exported = entitiesAtLevel(entities, channel.syndication_level ?? 0);
  if (root === undefined || exported.length === 0) {
    throw new ORPCError('NOT_FOUND', { message: 'Product not found in the channel export' });
  }
  if (!isViewable(await viewableLocales(db, access, workspace, rootId), locale)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }

  const shaping = await loadExportShaping(db, channel, locale);
  const definition =
    root.variant_definition_id === null
      ? null
      : await db.variants.getDefinition(workspace, root.variant_definition_id);
  const fields = new Map(
    channel.attribute_mappings.map(mapping => [mapping.attribute_id, mapping.target_field])
  );
  const sourceOf = async (id: string, depth: number) => ({
    entity_id: id,
    values: await exportEntityValues(
      db,
      shaping,
      id,
      await viewableValues(db, access, workspace, id)
    ),
    images:
      publicAppUrl === undefined
        ? []
        : (await publicImagesOf(db, shaping, id)).map(path => `${publicAppUrl}${path}`),
    axes: (definition?.levels.slice(0, depth) ?? []).flatMap(level =>
      level.axes.flatMap(attribute => fields.get(attribute) ?? [])
    )
  });
  const rootSource = await sourceOf(rootId, 0);
  const sources = [];
  for (const { entity, depth } of exported) {
    if (isViewable(await viewableLocales(db, access, workspace, entity.id), locale))
      sources.push(entity.id === rootId ? rootSource : await sourceOf(entity.id, depth));
  }
  return toStructuredData(rootSource, sources, channel.currency_codes);
};
