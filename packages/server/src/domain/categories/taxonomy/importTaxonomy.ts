import { markReadinessStale } from '../../readiness/markStale';
import { randomUUID } from 'node:crypto';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import type { DatabaseAdapter } from '../../../db/database';
import { type AuditContext, recordAudit } from '../../audit/auditService';
import type { CategoryDb, CategoryTreeDb } from '../db/categoriesDatabase';
import { diffTaxonomy } from './diffTaxonomy';
import type { ParsedTaxonomy } from './parsedTaxonomy';
import type { IndexedCategory } from './taxonomyIndex';

export type TaxonomyImport = {
  workspaceId: string;
  treeCode: string;
  label: string;
  source: TaxonomySource;
  parsed: ParsedTaxonomy;
  /** A hash of the file the taxonomy was read from. */
  hash: string;
  retireOldIdsOn: string | null;
  now: Date;
};

export type TaxonomyImportResult = {
  unchanged: boolean;
  categories: number;
  added: number;
  retired: number;
  duplicates: number;
  /** The record of what a new version changed; null for a first import. */
  update_id: string | null;
};

const SOURCE_NAMES: Record<TaxonomySource, string> = {
  google: 'Google',
  amazon: 'Amazon',
  etim: 'ETIM',
  gpc: 'GS1 GPC'
};

/** Why a tree cannot take an import of the source, or null when it can. */
export const importProblem = (tree: CategoryTreeDb | null, source: TaxonomySource) =>
  tree !== null && tree.source !== source
    ? `The tree ${tree.code} does not hold a ${SOURCE_NAMES[source]} taxonomy`
    : null;

const indexed = (category: CategoryDb, externalOf: Map<string, string>): IndexedCategory => ({
  id: category.id,
  externalId: externalOf.get(category.id)!,
  parentId: category.parent_id,
  label: category.label
});

/**
 * Writes a version of a taxonomy into its tree. Categories the version no longer holds are
 * retired, not deleted, so what points to them keeps working. Call within a transaction.
 */
export const importTaxonomy = async (
  tx: DatabaseAdapter,
  context: AuditContext,
  input: TaxonomyImport
): Promise<TaxonomyImportResult> => {
  const { workspaceId, treeCode, parsed, now } = input;
  const existingTree = await tx.categories.getTree(workspaceId, treeCode);
  const problem = importProblem(existingTree, input.source);
  if (problem !== null) throw new Error(problem);
  if (existingTree?.source_hash === input.hash) {
    return {
      unchanged: true,
      categories: parsed.categories.length,
      added: 0,
      retired: 0,
      duplicates: parsed.duplicates,
      update_id: null
    };
  }

  const version = parsed.version ?? now.toISOString().slice(0, 10);
  const tree: CategoryTreeDb = existingTree
    ? {
        ...existingTree,
        source_version: version,
        source_hash: input.hash,
        retire_old_ids_on: input.retireOldIdsOn
      }
    : {
        workspace_id: workspaceId,
        code: treeCode,
        label: input.label,
        kind: 'channel',
        catalog_code: null,
        source: input.source,
        source_version: version,
        source_hash: input.hash,
        retire_old_ids_on: input.retireOldIdsOn,
        created_at: now
      };
  if (existingTree) await tx.categories.updateTree(tree);
  else await tx.categories.createTree(tree);

  const existing = await tx.categories.listCategories(workspaceId, treeCode);
  const byExternal = new Map(existing.map(category => [category.external_id!, category]));
  const ids = new Map(
    parsed.categories.map(({ externalId }) => [
      externalId,
      byExternal.get(externalId)?.id ?? randomUUID()
    ])
  );
  const current: CategoryDb[] = parsed.categories.map(category => ({
    workspace_id: workspaceId,
    id: ids.get(category.externalId)!,
    tree_code: treeCode,
    parent_id: category.parentId === null ? null : ids.get(category.parentId)!,
    code: `c${category.externalId}`,
    label: category.label,
    sort_order: 0,
    external_id: category.externalId,
    retired_at: null,
    rule: null,
    created_at: byExternal.get(category.externalId)?.created_at ?? now
  }));
  const retired = existing
    .filter(category => category.retired_at === null && !ids.has(category.external_id!))
    .map(category => ({ ...category, retired_at: now }));
  // Retired categories come last: their parents exist by then
  await tx.categories.saveImportedCategories([...current, ...retired]);
  await markReadinessStale(tx, workspaceId);
  if (parsed.etim) await tx.etim.replaceCatalog(workspaceId, treeCode, parsed.etim);

  let updateId: string | null = null;
  // A tree created empty, such as by a model import, has no version to compare with
  if (existingTree && existing.length > 0) {
    const externalOf = new Map(
      [...existing, ...current].map(category => [category.id, category.external_id!])
    );
    const changes = diffTaxonomy(
      existing
        .filter(category => category.retired_at === null)
        .map(category => indexed(category, externalOf)),
      current.map(category => indexed(category, externalOf))
    );
    if (changes.length > 0) {
      updateId = randomUUID();
      await tx.categories.createUpdate({
        workspace_id: workspaceId,
        id: updateId,
        tree_code: treeCode,
        from_version: existingTree.source_version ?? '',
        to_version: version,
        changes,
        change_list: null,
        kept: [],
        created_at: now
      });
    }
  }

  const added = current.filter(category => !byExternal.has(category.external_id!)).length;
  // One entry for the whole version: an entry per category would flood the change events
  await recordAudit(tx, context, [
    {
      kind: 'category_tree',
      targetId: treeCode,
      label: tree.label,
      action: existingTree ? 'update' : 'create',
      old: existingTree ? { source_version: existingTree.source_version } : undefined,
      new: {
        source: tree.source,
        source_version: version,
        categories: current.length,
        added,
        retired: retired.length
      }
    }
  ]);
  return {
    unchanged: false,
    categories: current.length,
    added,
    retired: retired.length,
    duplicates: parsed.duplicates,
    update_id: updateId
  };
};
