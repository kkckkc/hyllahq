import { randomUUID } from 'node:crypto';
import { categoriesContract } from '@hyllahq/api-types/categoriesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { toEntity } from '../entities/entitiesOrpc';
import { wouldCreateCycle } from './categoryTree';
import type { CategoryDb, CategoryTreeDb } from './db/categoriesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(categoriesContract).$context<Context>();

const requireAdmin = base.middleware(({ context, next }) => {
  if (!context.event.context.user.is_admin) {
    throw new ORPCError('FORBIDDEN', { message: 'Administrator access required' });
  }
  return next();
});

const toTree = ({ workspace_id, created_at, ...tree }: CategoryTreeDb) => ({
  ...tree,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

const toCategory = ({ workspace_id, created_at, ...category }: CategoryDb) => ({
  ...category,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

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

const unknownChannel = () => new ORPCError('BAD_REQUEST', { message: 'Channel not found' });

const router = base.router({
  categoryTrees: {
    list: base.categoryTrees.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.categories.listTrees(input.workspace)).map(toTree);
    }),

    create: base.categoryTrees.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      if (input.kind === 'master' && input.channel_code !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The master tree does not belong to a channel'
        });
      }
      const tree: CategoryTreeDb = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        kind: input.kind,
        channel_code: input.channel_code,
        created_at: new Date()
      };
      await orForeign(
        orConflict(context.db.categories.createTree(tree), 'Category tree (or master tree)'),
        unknownChannel()
      );
      return toTree(tree);
    }),

    update: base.categoryTrees.update.use(requireAdmin).handler(async ({ input, context }) => {
      const existing = await requireTree(context.db, input.workspace, input.tree);
      const channelCode =
        input.channel_code === undefined ? existing.channel_code : input.channel_code;
      if (existing.kind === 'master' && channelCode !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The master tree does not belong to a channel'
        });
      }
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        channel_code: channelCode
      };
      await orForeign(context.db.categories.updateTree(updated), unknownChannel());
      return toTree(updated);
    }),

    delete: base.categoryTrees.delete.use(requireAdmin).handler(async ({ input, context }) => {
      const tree = await requireTree(context.db, input.workspace, input.tree);
      if (tree.kind === 'master') {
        throw new ORPCError('CONFLICT', { message: 'The master tree cannot be deleted' });
      }
      await orForeign(
        context.db.categories.deleteTree(input.workspace, input.tree),
        new ORPCError('CONFLICT', { message: 'The tree still has categories' })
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

    create: base.categories.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireTree(context.db, input.workspace, input.tree);
      if (input.parent_id !== null) {
        const parent = found(
          await context.db.categories.getCategory(input.workspace, input.parent_id),
          'Parent category not found'
        );
        if (parent.tree_code !== input.tree) {
          throw new ORPCError('BAD_REQUEST', { message: 'The parent is in another tree' });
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
        created_at: new Date()
      };
      await orConflict(context.db.categories.createCategory(category), 'Category');
      return toCategory(category);
    }),

    update: base.categories.update.use(requireAdmin).handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      const updated = {
        ...existing,
        label: input.label ?? existing.label,
        sort_order: input.sort_order ?? existing.sort_order
      };
      await context.db.categories.updateCategory(updated);
      return toCategory(updated);
    }),

    move: base.categories.move.use(requireAdmin).handler(async ({ input, context }) => {
      const existing = await requireCategory(context.db, input.workspace, input.id);
      return context.db.core.transaction(async db => {
        const siblings = await db.categories.listCategories(input.workspace, existing.tree_code);
        if (input.parent_id !== null) {
          const parent = siblings.find(category => category.id === input.parent_id);
          if (!parent) {
            throw new ORPCError('BAD_REQUEST', { message: 'The parent is not in the same tree' });
          }
        }
        if (wouldCreateCycle(siblings, input.id, input.parent_id)) {
          throw new ORPCError('CONFLICT', {
            message: 'A category cannot be moved under itself or its descendants'
          });
        }
        await db.categories.moveCategory(input.workspace, input.id, input.parent_id);
        return toCategory({ ...existing, parent_id: input.parent_id });
      });
    }),

    delete: base.categories.delete.use(requireAdmin).handler(async ({ input, context }) => {
      await requireCategory(context.db, input.workspace, input.id);
      await orForeign(
        context.db.categories.deleteCategory(input.workspace, input.id),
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
      return entities.flatMap(entity => (entity ? [toEntity(entity)] : []));
    })
  },

  classification: {
    list: base.classification.list.handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      return (await context.db.categories.listForEntity(input.workspace, input.id)).map(toCategory);
    }),

    add: base.classification.add.use(requireAdmin).handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const category = await requireCategory(context.db, input.workspace, input.category_id);
      await context.db.categories.addToCategory(
        input.workspace,
        input.id,
        input.category_id,
        new Date()
      );
      return toCategory(category);
    }),

    remove: base.classification.remove.use(requireAdmin).handler(async ({ input, context }) => {
      await requireEntity(context.db, input.workspace, input.id);
      const removed = await context.db.categories.removeFromCategory(
        input.workspace,
        input.id,
        input.category_id
      );
      if (!removed)
        throw new ORPCError('NOT_FOUND', { message: 'The entity is not in the category' });
      return { ok: true };
    })
  }
});

export const createCategoriesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
