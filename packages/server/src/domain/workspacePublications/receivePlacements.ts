import { randomUUID } from 'node:crypto';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { auditCategory } from '../categories/categoriesOrpc';
import { categoryChange } from '../categories/categoryHistory';
import { assignCategory } from '../categories/classificationService';
import { changeOverride, settleMembership } from '../categories/smartCategories';
import type { CategoryDb } from '../categories/db/categoriesDatabase';
import { type ChangeSetHandle, recordChanges } from '../history/historyService';
import type {
  PublicationMappingsDb,
  PublishedCategory,
  PublishedOffer,
  PublishedPlacement,
  ReceivedPlacement
} from './db/workspacePublicationsDatabase';
import type { LinkFailure } from './receiveLinks';

type TreeMapping = PublicationMappingsDb['category_trees'][number];

/**
 * What the mapped trees lack of what is published: the categories to create, parents first, and
 * the codes they have afterwards. What a tree has had and lost was removed here, so it is not
 * created again, and an imported taxonomy only takes what its own file has.
 */
export const planCategories = async (
  db: DatabaseAdapter,
  workspace: string,
  offer: PublishedOffer | null,
  mappings: readonly TreeMapping[]
) => {
  const plan: { mapping: TreeMapping; create: PublishedCategory[]; present: string[] }[] = [];
  for (const mapping of mappings) {
    const offered = offer?.category_trees.find(tree => tree.code === mapping.source);
    const tree = await db.categories.getTree(workspace, mapping.target);
    const create: PublishedCategory[] = [];
    const present: string[] = [];
    if (offered !== undefined && tree !== null) {
      const here = new Set(
        (await db.categories.listCategories(workspace, tree.code)).map(row => row.code)
      );
      const known = new Set(mapping.known_categories);
      for (const category of offered.categories) {
        if (!here.has(category.code)) {
          if (tree.source !== null || known.has(category.code)) continue;
          if (category.parent !== null && !here.has(category.parent)) continue;
          create.push(category);
          here.add(category.code);
        }
        present.push(category.code);
      }
    }
    plan.push({ mapping, create, present });
  }
  return plan;
};

/** Creates what `planCategories` found missing and gives the mappings with what is now known. */
export const createCategories = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  workspace: string,
  plan: Awaited<ReturnType<typeof planCategories>>
): Promise<TreeMapping[]> => {
  const mappings: TreeMapping[] = [];
  for (const { mapping, create, present } of plan) {
    const ids = new Map(
      (await tx.categories.listCategories(workspace, mapping.target)).map(row => [row.code, row.id])
    );
    for (const { code, parent, label, sort_order } of create) {
      const category: CategoryDb = {
        workspace_id: workspace,
        id: randomUUID(),
        tree_code: mapping.target,
        parent_id: parent === null ? null : ids.get(parent)!,
        code,
        label,
        sort_order,
        external_id: null,
        retired_at: null,
        rule: null,
        created_at: new Date()
      };
      await tx.categories.createCategory(category);
      await auditCategory(tx, { db: tx, event }, workspace, 'create', undefined, category);
      ids.set(code, category.id);
    }
    mappings.push({
      ...mapping,
      known_categories: [...new Set([...mapping.known_categories, ...present])].sort()
    });
  }
  return mappings;
};

type PlacementTarget = { imported: boolean; categories: ReadonlyMap<string, CategoryDb> };

export type PlacementTargets = ReadonlyMap<string, PlacementTarget>;

/** The categories here that placements go into, by upstream tree code and category code. */
export const loadPlacementTargets = async (
  db: DatabaseAdapter,
  workspace: string,
  mappings: readonly TreeMapping[]
): Promise<PlacementTargets> => {
  const targets = new Map<string, PlacementTarget>();
  for (const { source, target } of mappings) {
    const tree = await db.categories.getTree(workspace, target);
    if (tree === null) continue;
    const rows = await db.categories.listCategories(workspace, tree.code);
    targets.set(source, {
      imported: tree.source !== null,
      categories: new Map(rows.map(row => [row.code, row]))
    });
  }
  return targets;
};

const keyOf = ({ tree, category }: PublishedPlacement) => JSON.stringify([tree, category]);

/**
 * Brings the placements of a record in line with what is published, in the mapped trees. Only
 * placements made from what is published are removed, when it no longer has them: one removed here
 * is not made again, and changing a mapping moves nothing out of where it was.
 */
export const receivePlacements = async (
  tx: DatabaseAdapter,
  workspace: string,
  targets: PlacementTargets,
  entityId: string,
  wanted: readonly PublishedPlacement[],
  before: readonly ReceivedPlacement[] | null,
  context: () => Promise<{ workspaceId: string; actor: string; changeSet: ChangeSetHandle }>
): Promise<{ placements: ReceivedPlacement[] | null; failures: LinkFailure[] }> => {
  const previous = before ?? [];
  const failures: LinkFailure[] = [];
  const wantedKeys = new Set(wanted.map(keyOf));
  const next = previous.filter(placement => wantedKeys.has(keyOf(placement)));

  for (const placement of previous) {
    if (wantedKeys.has(keyOf(placement))) continue;
    const category = await tx.categories.getCategory(workspace, placement.local_id);
    if (category === null) continue;
    if (category.rule !== null) {
      // Only what was received is taken back; the criteria decide whether the record stays
      const override = await tx.categories.getOverride(workspace, category.id, entityId);
      if (override?.kind !== 'pin') continue;
      const writer = await context();
      await changeOverride(tx, writer, entityId, category, null);
      await settleMembership(tx, writer, entityId, category);
      continue;
    }
    if (await tx.categories.removeFromCategory(workspace, entityId, category.id)) {
      await recordChanges(tx, await context(), [categoryChange(entityId, category, true)]);
    }
  }

  for (const placement of wanted) {
    const target = targets.get(placement.tree);
    if (target === undefined) continue;
    const category = target.categories.get(placement.category);
    if (category === undefined) {
      if (target.imported) {
        failures.push({
          code: 'missing_category',
          message: `The taxonomy here has no category '${placement.category}'`
        });
      }
      continue;
    }
    const key = keyOf(placement);
    // Received before; if it has been removed here since, it stays removed
    if (next.some(one => keyOf(one) === key && one.local_id === category.id)) continue;
    const placed = await tx.categories.listForEntity(workspace, entityId);
    if (placed.some(one => one.id === category.id)) continue;
    // An imported taxonomy takes one category, and what was chosen here stays
    if (target.imported && placed.some(one => one.tree_code === category.tree_code)) continue;
    // What was excluded here stays out
    const override = await tx.categories.getOverride(workspace, category.id, entityId);
    if (override?.kind === 'exclude') continue;
    try {
      await assignCategory(tx, await context(), entityId, category);
      next.push({ ...placement, local_id: category.id });
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error;
      failures.push({ code: 'placement_refused', message: error.message });
    }
  }
  return { placements: next.length === 0 ? null : next, failures };
};
