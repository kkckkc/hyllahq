import { recordAudit, snapshot } from '../audit/auditService';
import { recordChanges } from '../history/historyService';
import { categoryChange } from './categoryHistory';
import { assignCategory } from './classificationService';
import { randomUUID } from 'node:crypto';
import { categoriesContract } from '@hyllahq/api-types/categoriesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { visibleTo } from '../workspace/recordAccess';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import { categoryPaths } from './categoryPaths';
import { wouldCreateCycle } from './categoryTree';
import type { CategoryDb, CategoryTreeDb } from './db/categoriesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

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

const toCategory = ({ workspace_id, created_at, retired_at, ...category }: CategoryDb) => ({
  ...category,
  workspace: workspace_id,
  retired: retired_at !== null,
  created_at: created_at.toISOString()
});

/** The categories of an imported taxonomy only change by importing it again. */
const requireEditable = async (db: DatabaseAdapter, workspace: string, treeCode: string) => {
  if ((await db.categories.getTree(workspace, treeCode))?.source) {
    throw new ORPCError('CONFLICT', {
      message: 'The categories of an imported taxonomy are read-only'
    });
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

    get: base.categories.get.handler(async ({ input, context }) => {
      const category = await requireCategory(context.db, input.workspace, input.id);
      const paths = await categoryPaths(context.db, input.workspace, [category]);
      return { ...toCategory(category), path: paths.get(category.id)! };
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
      return rows.map(row => ({ ...toCategory(row), path: paths.get(row.id)! }));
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
        created_at: new Date()
      };
      await orConflict(
        context.db.core.transaction(async tx => {
          await tx.categories.createCategory(category);
          await auditCategory(tx, context, input.workspace, 'create', undefined, category);
        }),
        'Category'
      );
      return toCategory(category);
    }),

    update: base.categories.update.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        sort_order: input.sort_order ?? existing.sort_order
      };
      await context.db.core.transaction(async tx => {
        await tx.categories.updateCategory(updated);
        await auditCategory(tx, context, input.workspace, 'update', existing, updated);
      });
      return toCategory(updated);
    }),

    move: base.categories.move.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      return context.db.core.transaction(async db => {
        const siblings = await db.categories.listCategories(input.workspace, existing.tree_code);
        if (input.parent_id !== null) {
          const parent = siblings.find(category => category.id === input.parent_id);
          if (!parent) {
            throw new ORPCError('BAD_REQUEST', {
              message: 'The parent is not in the same tree'
            });
          }
        }
        if (wouldCreateCycle(siblings, input.id, input.parent_id)) {
          throw new ORPCError('CONFLICT', {
            message: 'A category cannot be moved under itself or its descendants'
          });
        }
        await db.categories.moveCategory(input.workspace, input.id, input.parent_id);
        const moved = { ...existing, parent_id: input.parent_id };
        await auditCategory(db, context, input.workspace, 'move', existing, moved);
        return toCategory(moved);
      });
    }),

    delete: base.categories.delete.handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      await requireEditable(context.db, input.workspace, existing.tree_code);
      await orForeign(
        context.db.core.transaction(async tx => {
          await tx.categories.deleteCategory(input.workspace, input.id);
          await auditCategory(tx, context, input.workspace, 'delete', existing, undefined);
        }),
        new ORPCError('CONFLICT', {
          message: 'The category still has children or placed entities'
        })
      );
      return { ok: true };
    }),

    entities: base.categories.entities.handler(async ({ input, context }) => {
      await requireCategory(context.db, input.workspace, input.id);
      const ids = await context.db.categories.listEntityIds(input.workspace, input.id);
      const entities = await Promise.all(
        ids.map(id => context.db.entities.getEntity(input.workspace, id))
      );
      const present = entities.flatMap(entity => (entity ? [entity] : []));
      return (await visibleTo(context.db, context.event.context.access!, present)).map(toEntity);
    })
  },

  classification: {
    list: base.classification.list.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return (await context.db.categories.listForEntity(input.workspace, input.id)).map(toCategory);
    }),

    add: base.classification.add.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const category = await requireCategory(context.db, input.workspace, input.category_id);
      await context.db.core.transaction(async tx => {
        await assignCategory(tx, historyContext(context, input.workspace), input.id, category);
      });
      return toCategory(category);
    }),

    remove: base.classification.remove.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      await context.db.core.transaction(async tx => {
        const category = await tx.categories.getCategory(input.workspace, input.category_id);
        const removed = await tx.categories.removeFromCategory(
          input.workspace,
          input.id,
          input.category_id
        );
        if (!removed)
          throw new ORPCError('NOT_FOUND', {
            message: 'The entity is not in the category'
          });
        if (category) {
          await recordChanges(tx, historyContext(context, input.workspace), [
            categoryChange(input.id, category, true)
          ]);
        }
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
