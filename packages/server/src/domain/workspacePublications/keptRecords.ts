import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { DatabaseAdapter } from '../../db/database';
import type { WorkspacePublicationDb } from './db/workspacePublicationsDatabase';
import type { EntityReader } from './publishedRecords';

/** What the latest captured version published by selection, and what it left as it was before. */
export const previousRecords = async (db: DatabaseAdapter, publicationId: string) => {
  const latest = await db.workspacePublications.capturedVersion(publicationId);
  if (latest === null) return { latest, items: [], kept: [], ids: [] };
  const items = await db.workspacePublications.listItemIds(publicationId, latest);
  const kept = await db.workspacePublications.getKeptIds(publicationId, latest);
  const selected = items.filter(item => item.role === 'selected').map(item => item.source_id);
  return { latest, items, kept, ids: [...new Set([...selected, ...kept])] };
};

/**
 * The records that were published and only stopped matching, which stay in the receiving workspace
 * as last received. Those that are gone, archived or held back are withdrawn, as are those of a
 * type that is not published by criteria.
 */
export const keptRecords = async (
  reader: EntityReader,
  publication: Pick<WorkspacePublicationDb, 'withdraw_unmatched' | 'excluded_ids'>,
  selections: readonly BulkSelection[],
  previous: readonly string[],
  published: { has(id: string): boolean }
) => {
  if (publication.withdraw_unmatched) return [];
  const byCriteria = new Set(
    selections.filter(one => one.ids === undefined).map(one => one.entity_type_id)
  );
  const excluded = new Set(publication.excluded_ids);
  const kept: string[] = [];
  for (const id of previous) {
    if (published.has(id)) continue;
    const chain = await reader.chain(id);
    if (
      chain !== null &&
      byCriteria.has(chain[0]!.entity_type_id) &&
      chain.every(one => one.status !== 'archived' && !excluded.has(one.id))
    ) {
      kept.push(id);
    }
  }
  return kept;
};
