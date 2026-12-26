import type { ListOptions } from '@hyllahq/api-types/entitiesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityFilter } from './db/entitiesDatabase';
import { catalogReach, reachedSearch } from './searchReach';

/**
 * The catalogs the variants listed with a root must be in too: those asked for, or else those of
 * the channels asked for.
 */
const catalogsOf = async (
  db: DatabaseAdapter,
  workspace: string,
  { match, conditions }: RecordFilter
) => {
  if (match === 'any') return [];
  const asked = conditions.flatMap(one =>
    one.field === 'catalog' && one.op === 'any_of' ? [one.values] : []
  );
  if (asked.length > 0) return asked;
  const channels = await Promise.all(
    conditions.flatMap(one =>
      one.field === 'channel' ? [db.locales.getChannel(workspace, one.channel)] : []
    )
  );
  return channels.flatMap(channel => (channel?.catalog_code ? [[channel.catalog_code]] : []));
};

/**
 * The records at the top of their tree that match, with every variant below them, held to what the
 * user can read. Whether the search asks about a locale out of reach is for the caller to check.
 */
export const matchingRecords = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  search: ListOptions & { entity_type_id: string; record_filter: RecordFilter }
): Promise<EntityFilter> => ({
  ...catalogReach(access),
  within_catalogs: await catalogsOf(db, workspace, search.record_filter),
  matching_roots: await reachedSearch(db, access, workspace, search)
});
