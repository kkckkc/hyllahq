import { markReadinessStale } from '../readiness/markStale';
import { recordAudit, snapshot } from '../audit/auditService';
import { openChangeSet } from '../history/historyService';
import { assignCategory, removeCategory } from './classificationService';
import { randomUUID } from 'node:crypto';
import {
  categoriesContract,
  type CategoryRule,
  categoryRuleSchema,
  type SmartCriteria
} from '@hyllahq/api-types/categoriesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import {
  fromFlatFilter,
  toFlatAlternatives,
  toFlatFilter
} from '@hyllahq/api-types/recordFilterConversion';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { requireWritableEntity } from '../merges/mergedRecords';
import { isViewable, requireRecordRight, rootOf, visibleTo } from '../workspace/recordAccess';
import {
  type Access,
  authorize,
  authorizeSomewhere,
  localesAnywhere,
  scopeOf
} from '@hyllahq/api-types/permissions';
import { asksUnreadableLocale, catalogReach, reachedSearch } from '../entities/searchReach';
import { mustPropose, requireDirectWrite } from '../changePolicy/changePolicyService';
import { isDeferred } from '../../utils/deferredRefresh';
import { createOrpcHandler } from '../../utils/orpcHandler';
import type { EntityStatus } from '@hyllahq/api-types/recordBasics';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import { filterProblems, searchFilterOf } from '../filters/filterProblems';
import { readSmartCriteria } from '../filters/storedFilters';
import { categoryPaths } from './categoryPaths';
import { placementRefusal } from './categorizable';
import {
  changeOverride,
  levelOf,
  reasonOf,
  reconcileCategory,
  settleMembership
} from './smartCategories';
import { placeAmong, wouldCreateCycle } from './categoryTree';
import type { CategoryDb, CategoryTreeDb } from './db/categoriesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

/** The most matches a preview of criteria lists. */
const RULE_PREVIEW_SAMPLE = 50;

const historyContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

type AuditAction = 'create' | 'update' | 'delete' | 'move';

/** Logs a change to a category tree in the transaction that makes it. */
const auditTree = (
  tx: DatabaseAdapter,
  context: Context,
  workspace: string,
  action: AuditAction,
  before: CategoryTreeDb | undefined,
  after: CategoryTreeDb | undefined
) => {
  const tree = (after ?? before)!;
  return recordAudit(tx, historyContext(context, workspace), [
    {
      kind: 'category_tree',
      targetId: tree.code,
      label: tree.label,
      action,
      old: before && snapshot(before),
      new: after && snapshot(after)
    }
  ]);
};

/** Logs a change to a category in the transaction that makes it. */
export const auditCategory = (
  tx: DatabaseAdapter,
  context: Context,
  workspace: string,
  action: AuditAction,
  before: CategoryDb | undefined,
  after: CategoryDb | undefined
) => {
  const category = (after ?? before)!;
  return recordAudit(tx, historyContext(context, workspace), [
    {
      kind: 'category',
      targetId: category.id,
      label: category.label,
      action,
      old: before && snapshot(before),
      new: after && snapshot(after)
    }
  ]);
};

const base = implement(categoriesContract).$context<Context>().use(enforceAccess);

const toTree = ({ workspace_id, created_at, source_hash: _, ...tree }: CategoryTreeDb) => ({
  ...tree,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

/** The criteria in the form from before there were conditions, if that can say the same. */
const oldRuleOf = ({ record_filter, ...about }: SmartCriteria) => {
  const { match, conditions } = record_filter;
  const any_of = match === 'any' && conditions.length > 1 ? toFlatAlternatives(conditions) : null;
  const flat = any_of === null ? toFlatFilter({ record_filter }) : { any_of };
  return flat === null ? undefined : categoryRuleSchema.safeParse({ ...about, ...flat }).data;
};

export const toCategory = ({
  workspace_id,
  created_at,
  retired_at,
  rule: criteria,
  ...category
}: CategoryDb) => ({
  ...category,
  criteria,
  rule: criteria && oldRuleOf(criteria),
  workspace: workspace_id,
  retired: retired_at !== null,
  created_at: created_at.toISOString()
});

/** The categories a record is in, each with why it is there. */
export const recordCategories = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const overrides = new Map(
    (await db.categories.listOverridesForEntity(workspace, id)).map(row => [
      row.category_id,
      row.kind
    ])
  );
  return (await db.categories.listForEntity(workspace, id)).map(category => ({
    ...toCategory(category),
    reason: reasonOf(category, overrides.get(category.id) ?? null)
  }));
};

/** The smart categories a record is excluded from. */
export const excludedCategories = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const excluded = (await db.categories.listOverridesForEntity(workspace, id)).filter(
    ({ kind }) => kind === 'exclude'
  );
  const categories = await Promise.all(
    excluded.map(({ category_id }) => db.categories.getCategory(workspace, category_id))
  );
  return categories.flatMap(category => (category ? [toCategory(category)] : []));
};

/** The categories of an imported taxonomy only change by importing it again. */
const requireEditable = async (db: DatabaseAdapter, workspace: string, treeCode: string) => {
  if ((await db.categories.getTree(workspace, treeCode))?.source) {
    throw new ORPCError('CONFLICT', {
      message: 'The categories of an imported taxonomy are read-only'
    });
  }
};

/** The criteria of a smart category as given, in either form. */
const givenCriteria = ({
  criteria,
  rule
}: {
  criteria?: SmartCriteria | null | undefined;
  rule?: CategoryRule | null | undefined;
}) => criteria ?? (rule ? readSmartCriteria(rule) : criteria === undefined ? rule : criteria);

/** Criteria are about a record type that exists. Categories are left out of them by their shape. */
const requireCriteria = async (db: DatabaseAdapter, workspace: string, rule: SmartCriteria) => {
  const type = await db.entities.getEntityType(workspace, rule.entity_type_id);
  if (type === null) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The record type of the criteria was not found'
    });
  }
  if (!type.can_be_categorized) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Records of this type cannot be placed in categories'
    });
  }
};

/** Criteria can be saved when every condition can be used. */
const requireUsable = async (db: DatabaseAdapter, workspace: string, criteria: SmartCriteria) => {
  await requireCriteria(db, workspace, criteria);
  const [problem] = await filterProblems(db, workspace, criteria.record_filter);
  if (problem === undefined) return;
  throw new ORPCError('BAD_REQUEST', {
    message:
      problem.kind === 'missing'
        ? `Condition ${problem.condition + 1} refers to something that does not exist`
        : `Condition ${problem.condition + 1} tests its attribute in a way it cannot be tested`
  });
};

type Exceptions = { pinned_ids: string[]; excluded_ids: string[] };

/**
 * Holds the exceptions a category is created with to what pinning and excluding afterwards takes:
 * the right to edit each record, directly, and records that can be categorized.
 */
const requireExceptions = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  rule: SmartCriteria | null,
  { pinned_ids, excluded_ids }: Exceptions
) => {
  const ids = new Set([...pinned_ids, ...excluded_ids]);
  if (ids.size === 0) return;
  if (rule === null) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Only a smart category can have records pinned or excluded'
    });
  }
  if (excluded_ids.some(id => pinned_ids.includes(id))) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'A record cannot be both pinned and excluded'
    });
  }
  if (!authorizeSomewhere(access, 'data.edit')) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to do this' });
  }
  requireDirectWrite(access);
  for (const id of ids) {
    await requireWritableEntity(db, access, workspace, id);
    await requireRecordRight(db, access, workspace, id, 'data.edit', true);
    const refusal = await placementRefusal(db, workspace, id);
    if (refusal !== null) throw new ORPCError('CONFLICT', { message: refusal });
  }
};

const requireTree = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.categories.getTree(workspace, code), 'Category tree not found');
};

const requireCategory = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.categories.getCategory(workspace, id), 'Category not found');
};

const requireEntity = async (db: DatabaseAdapter, workspace: string, id: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.entities.getEntity(workspace, id), 'Entity not found');
};

/** An unknown reference is the caller's mistake; a still referenced row is a conflict. */
const orForeign = async <T>(promise: Promise<T>, error: ORPCError<string, unknown>): Promise<T> => {
  try {
    return await promise;
  } catch (caught) {
    if (caught instanceof DatabaseError && caught.code === 'foreign') throw error;
    throw caught;
  }
};

const requireCatalog = async (db: DatabaseAdapter, workspace: string, code: string | null) => {
  if (code !== null && (await db.catalogs.getCatalog(workspace, code)) === null) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The catalog of the tree was not found'
    });
  }
};

const masterInCatalog = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'The master tree belongs to the whole workspace'
  });

/** The channels that use a tree, with the catalog each belongs to. */
const channelsUsing = async (db: DatabaseAdapter, workspace: string, tree: string) =>
  (await db.locales.listChannels(workspace)).filter(channel =>
    channel.category_trees.some(link => link.tree_code === tree)
  );

/** Records as the page of a category lists them, in the order of `ids`. */
const describeRecords = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  categoryId: string,
  ids: readonly string[]
) => {
  if (ids.length === 0) return [];
  const byId = new Map(
    (await db.entities.getEntities(workspace, [...ids])).map(entity => [entity.id, entity])
  );
  // A variant is named by the root of its tree
  const rows = await Promise.all(
    ids
      .flatMap(id => byId.get(id) ?? [])
      .map(async entity => ({ entity, rootId: (await rootOf(db, entity)).id }))
  );
  const reached = await reachedSearch(db, access, workspace, {});
  const [titles, identifiers, placements, memberships, trees] = await Promise.all([
    db.entities.entityTitles(workspace, [...new Set(rows.map(row => row.rootId))], reached),
    db.entities.primaryIdentifiersOf(workspace, ids, reached),
    db.categories.listForEntities(workspace, ids),
    db.catalogs.listEffectiveForEntities(workspace, ids),
    db.categories.listTrees(workspace)
  ]);
  const others = placements.filter(({ category }) => category.id !== categoryId);
  const paths = await categoryPaths(
    db,
    workspace,
    others.map(({ category }) => category)
  );
  const treeLabels = new Map(trees.map(tree => [tree.code, tree.label]));
  const othersOf = Map.groupBy(others, row => row.entity_id);
  const catalogsOf = Map.groupBy(memberships, row => row.entity_id);
  const proposes = mustPropose(access);
  return rows.map(({ entity, rootId }) => ({
    entity: toEntity(entity),
    title: titles.get(rootId) ?? entity.id,
    ...(identifiers.has(entity.id) ? { identifier: identifiers.get(entity.id) } : {}),
    variant: entity.parent_id !== null,
    editable:
      !proposes &&
      authorize(access, 'data.edit', {
        catalogs: (catalogsOf.get(entity.id) ?? []).map(row => row.catalog_code)
      }),
    also_in: (othersOf.get(entity.id) ?? []).map(({ category }) => ({
      id: category.id,
      tree_code: category.tree_code,
      tree_label: treeLabels.get(category.tree_code) ?? category.tree_code,
      path: paths.get(category.id)?.path ?? [category.label]
    }))
  }));
};

const router = base.router({
  categoryTrees: {
    list: base.categoryTrees.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.categories.listTrees(input.workspace)).map(toTree);
    }),

    create: base.categoryTrees.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      if (input.kind === 'master' && input.catalog_code !== null) throw masterInCatalog();
      if (input.source !== null && (input.kind === 'master' || input.catalog_code !== null)) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'An imported taxonomy belongs to the whole workspace and is not the master'
        });
      }
      await requireCatalog(context.db, input.workspace, input.catalog_code);
      const tree: CategoryTreeDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        kind: input.kind,
        catalog_code: input.catalog_code,
        source: input.source,
        source_version: null,
        source_hash: null,
        retire_old_ids_on: null,
        created_at: new Date()
      };
      await orConflict(
        context.db.core.transaction(async tx => {
          await tx.categories.createTree(tree);
          await auditTree(tx, context, input.workspace, 'create', undefined, tree);
        }),
        'Category tree (or master tree)'
      );
      return toTree(tree);
    }),

    update: base.categoryTrees.update.handler(async ({ input, context }) => {
      const existing = await requireTree(context.db, input.workspace, input.tree);
      const catalogCode =
        input.catalog_code === undefined ? existing.catalog_code : input.catalog_code;
      if (existing.kind === 'master' && catalogCode !== null) throw masterInCatalog();
      if (catalogCode !== existing.catalog_code) {
        await requireCatalog(context.db, input.workspace, catalogCode);
        // A catalog's tree can only be used by that catalog's channels
        const foreign = (await channelsUsing(context.db, input.workspace, input.tree)).find(
          channel => catalogCode !== null && channel.catalog_code !== catalogCode
        );
        if (foreign) {
          throw new ORPCError('CONFLICT', {
            message: `The channel ${foreign.code} uses the tree and belongs to another catalog`
          });
        }
      }
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        catalog_code: catalogCode
      };
      await context.db.core.transaction(async tx => {
        await tx.categories.updateTree(updated);
        await auditTree(tx, context, input.workspace, 'update', existing, updated);
      });
      return toTree(updated);
    }),

    delete: base.categoryTrees.delete.handler(async ({ input, context }) => {
      const tree = await requireTree(context.db, input.workspace, input.tree);
      if (tree.kind === 'master') {
        throw new ORPCError('CONFLICT', {
          message: 'The master tree cannot be deleted'
        });
      }
      if ((await channelsUsing(context.db, input.workspace, input.tree)).length > 0) {
        throw new ORPCError('CONFLICT', {
          message: 'A channel still uses the tree'
        });
      }
      await orForeign(
        context.db.core.transaction(async tx => {
          // An imported taxonomy goes with its categories, unless a record is placed in one
          if (tree.source) await tx.categories.deleteTreeCategories(input.workspace, input.tree);
          await tx.categories.deleteTree(input.workspace, input.tree);
          await auditTree(tx, context, input.workspace, 'delete', tree, undefined);
        }),
        new ORPCError('CONFLICT', {
          message: tree.source
            ? 'Records are still placed in the taxonomy'
            : 'The tree still has categories'
        })
      );
      return { ok: true };
    })
  },

  categories: {
    list: base.categories.list.handler(async ({ input, context }) => {
      await requireTree(context.db, input.workspace, input.tree);
      return (await context.db.categories.listCategories(input.workspace, input.tree)).map(
        toCategory
      );
    }),

    children: base.categories.children.handler(async ({ input, context }) => {
      await requireTree(context.db, input.workspace, input.tree);
      const rows = await context.db.categories.listChildren(
        input.workspace,
        input.tree,
        input.parent_id ?? null
      );
      return rows.map(({ has_children, ...row }) => ({ ...toCategory(row), has_children }));
    }),

    counts: base.categories.counts.handler(async ({ input, context }) => {
      const tree = await requireTree(context.db, input.workspace, input.tree);
      if (tree.source !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Records are not counted in an imported taxonomy'
        });
      }
      return context.db.categories.countByCategory(
        input.workspace,
        input.tree,
        catalogReach(context.event.context.access!)
      );
    }),

    get: base.categories.get.handler(async ({ input, context }) => {
      const category = await requireCategory(context.db, input.workspace, input.id);
      const paths = await categoryPaths(context.db, input.workspace, [category]);
      const problems =
        category.rule === null
          ? []
          : await filterProblems(context.db, input.workspace, category.rule.record_filter);
      return {
        ...toCategory(category),
        ...paths.get(category.id)!,
        ...(problems.length === 0 ? {} : { problems })
      };
    }),

    search: base.categories.search.handler(async ({ input, context }) => {
      await requireTree(context.db, input.workspace, input.tree);
      const rows = await context.db.categories.searchCategories(
        input.workspace,
        input.tree,
        input.query,
        input.limit
      );
      const paths = await categoryPaths(context.db, input.workspace, rows);
      return rows.map(row => ({ ...toCategory(row), ...paths.get(row.id)! }));
    }),

    create: base.categories.create.handler(async ({ input, context }) => {
      await requireTree(context.db, input.workspace, input.tree);
      await requireEditable(context.db, input.workspace, input.tree);
      if (input.parent_id !== null) {
        const parent = found(
          await context.db.categories.getCategory(input.workspace, input.parent_id),
          'Parent category not found'
        );
        if (parent.tree_code !== input.tree) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'The parent is in another tree'
          });
        }
      }
      const criteria = givenCriteria(input) ?? null;
      if (criteria !== null) await requireUsable(context.db, input.workspace, criteria);
      await requireExceptions(
        context.db,
        context.event.context.access!,
        input.workspace,
        criteria,
        input
      );
      const exceptions = [
        ...[...new Set(input.pinned_ids)].map(id => ({ id, kind: 'pin' as const })),
        ...[...new Set(input.excluded_ids)].map(id => ({ id, kind: 'exclude' as const }))
      ];
      const category: CategoryDb = {
        workspace_id: input.workspace,
        id: randomUUID(),
        tree_code: input.tree,
        parent_id: input.parent_id,
        code: input.code,
        label: input.label,
        sort_order: input.sort_order,
        external_id: null,
        retired_at: null,
        rule: criteria,
        created_at: new Date()
      };
      await orConflict(
        context.db.core.transaction(async tx => {
          await tx.categories.createCategory(category);
          await auditCategory(tx, context, input.workspace, 'create', undefined, category);
          if (exceptions.length > 0) {
            const writer = historyContext(context, input.workspace);
            const changeSet = await openChangeSet(tx, writer);
            for (const { id, kind } of exceptions) {
              await changeOverride(tx, { ...writer, changeSet }, id, category, kind);
              await settleMembership(tx, { ...writer, changeSet }, id, category);
            }
          }
          await reconcileCategory(
            tx,
            input.workspace,
            category,
            historyContext(context, input.workspace).actor
          );
        }),
        'Category'
      );
      return toCategory(category);
    }),

    update: base.categories.update.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      const criteria = givenCriteria(input);
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        sort_order: input.sort_order ?? existing.sort_order,
        rule: criteria === undefined ? existing.rule : criteria
      };
      if (criteria) await requireUsable(context.db, input.workspace, criteria);
      await context.db.core.transaction(async tx => {
        await tx.categories.updateCategory(updated);
        await auditCategory(tx, context, input.workspace, 'update', existing, updated);
        // A changed rule moves records in or out at once, unless the values it looks at are still to
        // be rebuilt; a manual category keeps its records
        if (criteria === null || (criteria && !isDeferred('smart_categories'))) {
          await reconcileCategory(
            tx,
            input.workspace,
            updated,
            historyContext(context, input.workspace).actor
          );
        }
      });
      return toCategory(updated);
    }),

    move: base.categories.move.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      return context.db.core.transaction(async db => {
        const categories = await db.categories.listCategories(input.workspace, existing.tree_code);
        if (input.parent_id !== null) {
          const parent = categories.find(category => category.id === input.parent_id);
          if (!parent) {
            throw new ORPCError('BAD_REQUEST', {
              message: 'The parent is not in the same tree'
            });
          }
        }
        if (wouldCreateCycle(categories, input.id, input.parent_id)) {
          throw new ORPCError('CONFLICT', {
            message: 'A category cannot be moved under itself or its descendants'
          });
        }
        await db.categories.moveCategory(input.workspace, input.id, input.parent_id);
        let moved = { ...existing, parent_id: input.parent_id };
        if (input.position !== undefined) {
          // Siblings may share an order, so all of them are numbered by where they are now
          const siblings = categories.filter(category => category.parent_id === input.parent_id);
          const placed = placeAmong(siblings, moved, input.position);
          for (const [sort_order, category] of placed.entries()) {
            if (category.id === moved.id) moved = { ...moved, sort_order };
            if (category.sort_order !== sort_order) {
              await db.categories.updateCategory({ ...category, sort_order });
            }
          }
        }
        // The siblings only made room, so the log holds the category that was moved
        if (moved.parent_id !== existing.parent_id || moved.sort_order !== existing.sort_order) {
          await auditCategory(db, context, input.workspace, 'move', existing, moved);
        }
        // A category without a mapping of its own uses that of the one above it
        if (moved.parent_id !== existing.parent_id) await markReadinessStale(db, input.workspace);
        return toCategory(moved);
      });
    }),

    delete: base.categories.delete.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      await orForeign(
        context.db.core.transaction(async tx => {
          // The records a rule placed go with it; a manual placement still blocks the delete
          if (existing.rule !== null) {
            for (const entityId of await tx.categories.listEntityIds(input.workspace, input.id)) {
              await tx.categories.removeFromCategory(input.workspace, entityId, input.id);
            }
          }
          await tx.categories.deleteCategory(input.workspace, input.id);
          await markReadinessStale(tx, input.workspace);
          await auditCategory(tx, context, input.workspace, 'delete', existing, undefined);
        }),
        new ORPCError('CONFLICT', {
          message: 'The category still has children or placed entities'
        })
      );
      return { ok: true };
    }),

    stats: base.categories.stats.handler(async ({ input, context }) => {
      await requireCategory(context.db, input.workspace, input.id);
      const { db } = context;
      const access = context.event.context.access!;
      const category_ids = [input.id];
      const inCategory = { field: 'category', op: 'any_of', values: category_ids } as const;
      // Held to the records the user may see, as the list they are sent to is
      const types = await db.entities.listEntityTypes(input.workspace);
      const searched = await Promise.all(
        types.map(async type => {
          const filter = await reachedSearch(db, access, input.workspace, {
            entity_type_id: type.id,
            record_filter: { match: 'all', conditions: [inCategory] }
          });
          const { total } = await db.entities.searchEntities(input.workspace, {
            ...filter,
            limit: 1,
            offset: 0
          });
          return { type, filter, total };
        })
      );
      const products = searched.reduce((sum, { total }) => sum + total, 0);
      const variants = await db.entities.countVariantsInCategories(input.workspace, {
        category_ids,
        ...catalogReach(access)
      });
      // Incomplete in any channel and locale that may be read; the list takes one pair at a time
      const readable = localesAnywhere(access, 'data.view');
      const reach = scopeOf(access, 'data.view');
      const pairs = (
        await db.completeness.overview(
          input.workspace,
          reach === 'all' ? {} : { in_catalogs: reach }
        )
      ).filter(row => isViewable(readable, row.locale));
      const incompleteIds = new Set<string>();
      let worst: { channel: string; locale: string; count: number } | null = null;
      for (const { channel, locale } of pairs) {
        const here = new Set<string>();
        for (const { filter, total } of searched) {
          if (total === 0) continue;
          const ids = await db.entities.searchEntityIds(input.workspace, {
            ...filter,
            filter: {
              match: 'all',
              conditions: [
                { ...inCategory, values: [...category_ids] },
                { field: 'completeness', channel, locale, max: 99 }
              ]
            }
          });
          for (const id of ids) here.add(id);
        }
        for (const id of here) incompleteIds.add(id);
        if (here.size > 0 && here.size > (worst?.count ?? 0)) {
          worst = { channel, locale, count: here.size };
        }
      }
      const biggest = searched.reduce<(typeof searched)[number] | undefined>(
        (best, one) => (best === undefined || one.total > best.total ? one : best),
        undefined
      );
      return {
        products,
        variants,
        incomplete: incompleteIds.size,
        entity_type_id: biggest?.type.id ?? null,
        incomplete_channel: worst?.channel ?? null,
        incomplete_locale: worst?.locale ?? null
      };
    }),

    previewRule: base.categories.previewRule.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const criteria = givenCriteria(input)!;
      await requireCriteria(context.db, input.workspace, criteria);
      const access = context.event.context.access!;
      const { record_filter } = criteria;
      // The old form lists what to count apart, as its criteria are not a list
      const counted: RecordFilter[] =
        input.criteria === undefined
          ? input.conditions.map(one => fromFlatFilter(one).record_filter)
          : record_filter.conditions.map(one => ({ match: 'all', conditions: [one] }));
      if (
        [record_filter, ...counted].some(one =>
          asksUnreadableLocale(access, { record_filter: one })
        )
      ) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      const { entities } = context.db;
      const level = levelOf(criteria);
      const reached = await reachedSearch(context.db, access, input.workspace, {
        ...level,
        record_filter
      });
      const { items, total } = await entities.searchEntities(input.workspace, {
        ...reached,
        limit: RULE_PREVIEW_SAMPLE,
        offset: 0
      });
      // A variant is named by the root of its tree, as on the page of the category
      const roots = new Map(
        await Promise.all(
          items
            .filter(({ entity }) => entity.parent_id !== null)
            .map(async ({ entity }) => [entity.id, (await rootOf(context.db, entity)).id] as const)
        )
      );
      const [conditionCounts, rootTitles, facets, identifiers] = await Promise.all([
        Promise.all(
          counted.map(
            async one =>
              (
                await entities.searchEntities(input.workspace, {
                  ...reached,
                  filter: await searchFilterOf(context.db, input.workspace, one),
                  limit: 1,
                  offset: 0
                })
              ).total
          )
        ),
        entities.entityTitles(input.workspace, [...new Set(roots.values())], reached),
        entities.countFacets(input.workspace, reached, ['status']),
        entities.primaryIdentifiersOf(
          input.workspace,
          items.map(({ entity }) => entity.id),
          reached
        )
      ]);
      // Records the user may not see are not counted, as in the total
      const matching = async (ids: string[]) =>
        ids.length === 0 ? [] : entities.searchEntityIds(input.workspace, { ...reached, ids });
      const pinnedIds = [...new Set(input.pinned_ids)];
      const pinned =
        pinnedIds.length === 0
          ? []
          : await visibleTo(
              context.db,
              access,
              await entities.getEntities(input.workspace, pinnedIds)
            );
      const pinnedMatches = await matching(pinned.map(({ id }) => id));
      const excludedMatches = await matching([...new Set(input.excluded_ids)]);
      // The facet leaves out what the criteria ask of the status itself, where all must hold
      const canHave = (value: EntityStatus) =>
        record_filter.match === 'any' ||
        record_filter.conditions.every(
          one => one.field !== 'status' || one.values.includes(value) === (one.op === 'any_of')
        );
      const countOf = (value: EntityStatus) =>
        canHave(value) ? (facets['status']?.find(one => one.value === value)?.count ?? 0) : 0;
      return {
        total,
        pinned_extra: pinned.length - pinnedMatches.length,
        excluded_matches: excludedMatches.length,
        condition_counts: conditionCounts,
        status_counts: {
          draft: countOf('draft'),
          active: countOf('active'),
          archived: countOf('archived')
        },
        sample: items.map(({ entity, title, family_label }) => ({
          id: entity.id,
          title: roots.has(entity.id) ? (rootTitles.get(roots.get(entity.id)!) ?? title) : title,
          ...(identifiers.has(entity.id) ? { identifier: identifiers.get(entity.id) } : {}),
          family_label
        }))
      };
    }),

    entities: base.categories.entities.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, id, limit, offset } = input;
      await requireCategory(db, workspace, id);
      const access = context.event.context.access!;
      const { ids, total } = await db.categories.pageEntityIds(workspace, id, {
        ...catalogReach(access),
        limit,
        offset
      });
      return { items: await describeRecords(db, access, workspace, id, ids), total };
    }),

    members: base.categories.members.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, id, state, limit, offset } = input;
      const category = await requireCategory(db, workspace, id);
      const access = context.event.context.access!;
      const { items, total } = await db.categories.listMembers(workspace, id, {
        ...catalogReach(access),
        state,
        limit,
        offset
      });
      const members = new Map(items.map(item => [item.entity_id, item]));
      const records = await describeRecords(db, access, workspace, id, [...members.keys()]);
      return {
        total,
        items: records.map(record => {
          const { override, overridden_at, overridden_by } = members.get(record.entity.id)!;
          return {
            ...record,
            reason: state === 'excluded' ? ('excluded' as const) : reasonOf(category, override),
            overridden_at: overridden_at?.toISOString() ?? null,
            overridden_by
          };
        })
      };
    })
  },

  classification: {
    list: base.classification.list.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return recordCategories(context.db, input.workspace, input.id);
    }),

    exclusions: base.classification.exclusions.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return excludedCategories(context.db, input.workspace, input.id);
    }),

    add: base.classification.add.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const category = await requireCategory(context.db, input.workspace, input.category_id);
      await context.db.core.transaction(async tx => {
        const writer = historyContext(context, input.workspace);
        const changeSet = await openChangeSet(tx, writer);
        await assignCategory(tx, { ...writer, changeSet }, input.id, category);
      });
      return toCategory(category);
    }),

    remove: base.classification.remove.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await requireCategory(context.db, input.workspace, input.category_id);
      await context.db.core.transaction(async tx => {
        const writer = historyContext(context, input.workspace);
        const changeSet = await openChangeSet(tx, writer);
        await removeCategory(tx, { ...writer, changeSet }, input.id, input.category_id);
      });
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as categoriesRouter };

export const createCategoriesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
