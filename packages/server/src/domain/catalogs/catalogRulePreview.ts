import type {
  CatalogCriterion,
  CatalogExceptionInput,
  CatalogRulePreview
} from '@hyllahq/api-types/catalogsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';
import { catalogReach } from '../entities/searchReach';
import { previewFilter } from '../filters/previewFilter';
import { criterionFor, matchesOf } from './catalogRules';
import type { CatalogDb } from './db/catalogsDatabase';

const MAX_SAMPLE = 50;

/** The products of a type the user may see, among these. */
const visibleAmong = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  entity_type_id: string,
  ids: string[]
) => {
  const reach = catalogReach(access);
  if (ids.length === 0 || !('in_catalogs' in reach)) return ids;
  return db.entities.searchEntityIds(workspace, { entity_type_id, ids, ...reach });
};

/** What the conditions match now, and which products saving them would move; see `handOver`. */
export const previewCatalogRules = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  /** Null for a catalog that is not made yet */
  catalog: CatalogDb | null,
  criteria: readonly CatalogCriterion[],
  exceptions: readonly CatalogExceptionInput[],
  nameOf: ModelLabeller
): Promise<CatalogRulePreview> => {
  const settings = catalog === null ? [] : await db.catalogs.listSettings(workspace, catalog.code);
  const typeOf = new Map(
    (
      await db.entities.getEntities(
        workspace,
        exceptions.map(one => one.entity_id)
      )
    )
      .filter(entity => entity.parent_id === null)
      .map(entity => [entity.id, entity.entity_type_id])
  );
  const preview: CatalogRulePreview = {
    total: 0,
    joins: 0,
    leaves: 0,
    status_counts: { draft: 0, active: 0, archived: 0 },
    types: [],
    sample: []
  };
  for (const criterion of criteria) {
    const { entity_type_id, record_filter } = criterion;
    const found = await previewFilter(
      db,
      access,
      workspace,
      { entity_type_id },
      record_filter,
      nameOf
    );
    preview.total += found.total;
    preview.status_counts.draft += found.status_counts.draft;
    preview.status_counts.active += found.status_counts.active;
    preview.status_counts.archived += found.status_counts.archived;
    preview.types.push({
      entity_type_id,
      total: found.total,
      condition_counts: found.condition_counts
    });
    preview.sample.push(...found.sample);

    const products = settings.filter(row => !row.variant && row.entity_type_id === entity_type_id);
    const now = new Set(products.filter(row => row.included).map(row => row.entity_id));
    // What was added by hand is up to the conditions once the type gets any
    const followed =
      catalog !== null && criterionFor(catalog, { entity_type_id, parent_id: null }) !== undefined;
    const byHand = new Map(
      products
        .filter(row => !row.by_rule && (followed || !row.included))
        .map(row => [row.entity_id, row.included])
    );
    for (const { entity_id, mode } of exceptions) {
      if (typeOf.get(entity_id) !== entity_type_id) continue;
      if (mode === 'inherit') byHand.delete(entity_id);
      else byHand.set(entity_id, mode === 'include');
    }
    const matches =
      (await matchesOf(db, workspace, criterion)) ??
      products.filter(row => row.by_rule).map(row => row.entity_id);
    const next = new Set(matches.filter(id => byHand.get(id) !== false));
    for (const [id, included] of byHand) if (included) next.add(id);
    const seen = (ids: Set<string>) =>
      visibleAmong(db, access, workspace, entity_type_id, [...ids]);
    preview.joins += (await seen(next.difference(now))).length;
    preview.leaves += (await seen(now.difference(next))).length;
  }
  preview.sample = preview.sample.slice(0, MAX_SAMPLE);
  return preview;
};
