import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';
import type { ChannelCriteriaPreview } from '@hyllahq/api-types/channelsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';
import { matchesOf } from '../catalogs/catalogRules';
import { reachedSearch } from '../entities/searchReach';
import { previewFilter } from '../filters/previewFilter';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { markReadinessStale } from '../readiness/markStale';

const MAX_SAMPLE = 50;

/**
 * Stores which products meet the conditions of a channel now, so that the rest is not sent. Which
 * are in its catalog does not matter here, as that is asked for besides. Call in a transaction.
 * Returns how many joined and left.
 */
export const reconcileChannel = async (
  tx: DatabaseAdapter,
  workspace: string,
  { code, criteria }: Pick<ChannelDb, 'code' | 'criteria'>
) => {
  const stored = await tx.channels.listProducts(workspace, code);
  const members = new Set<string>();
  const unknown = new Set<string>();
  for (const criterion of criteria ?? []) {
    const matches = await matchesOf(tx, workspace, criterion);
    if (matches === null) unknown.add(criterion.entity_type_id);
    else for (const id of matches) members.add(id);
  }
  if (unknown.size > 0) {
    // With conditions that cannot be used, the products of the type stay as they are
    for (const { id, entity_type_id } of await tx.entities.getEntities(workspace, stored)) {
      if (unknown.has(entity_type_id)) members.add(id);
    }
  }
  const known = new Set(stored);
  const added = [...members.difference(known)];
  const removed = [...known.difference(members)];
  if (added.length > 0) await tx.channels.addProducts(workspace, code, added);
  if (removed.length > 0) await tx.channels.removeProducts(workspace, code, removed);
  await markReadinessStale(tx, workspace, { entityIds: [...added, ...removed] });
  return { added: added.length, removed: removed.length };
};

/** How many records of a catalog the conditions match now, among those the user may see. */
export const previewChannelCriteria = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  catalog: string | null,
  criteria: readonly CatalogCriterion[],
  nameOf: ModelLabeller
): Promise<ChannelCriteriaPreview> => {
  const within = catalog === null ? {} : { within_catalogs: [[catalog]] };
  const preview: ChannelCriteriaPreview = {
    in_catalog: 0,
    matching: 0,
    products: 0,
    status_counts: { draft: 0, active: 0, archived: 0 },
    types: [],
    sample: []
  };
  for (const { entity_type_id, record_filter } of criteria) {
    const among = { entity_type_id, ...within };
    const found = await previewFilter(db, access, workspace, among, record_filter, nameOf);
    // Variants count when they are in the catalog themselves, below a product that matches
    const countBelow = async (search: Parameters<typeof reachedSearch>[3]) => {
      const matching_roots = await reachedSearch(db, access, workspace, { ...among, ...search });
      const { in_catalogs } = matching_roots;
      return db.entities.countEntities(workspace, {
        matching_roots,
        ...within,
        ...(in_catalogs === undefined ? {} : { in_catalogs })
      });
    };
    preview.in_catalog += await countBelow({});
    preview.matching += await countBelow({ record_filter });
    preview.products += found.total;
    preview.status_counts.draft += found.status_counts.draft;
    preview.status_counts.active += found.status_counts.active;
    preview.status_counts.archived += found.status_counts.archived;
    preview.types.push({
      entity_type_id,
      total: found.total,
      condition_counts: found.condition_counts
    });
    preview.sample.push(...found.sample);
  }
  preview.sample = preview.sample.slice(0, MAX_SAMPLE);
  return preview;
};
