import { randomUUID } from 'node:crypto';
import {
  type Attribute,
  type AttributeGroup,
  attributeConfigSchemas,
  attributesContract
} from '@hyllahq/api-types/attributesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';
import type { AttributeDb, AttributeGroupDb } from './db/attributesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(attributesContract).$context<Context>();

const requireAdmin = base.middleware(({ context, next }) => {
  if (!context.event.context.user.is_admin) {
    throw new ORPCError('FORBIDDEN', { message: 'Administrator access required' });
  }
  return next();
});

const toAttribute = ({ workspace_id, ...attribute }: AttributeDb): Attribute =>
  ({
    ...attribute,
    workspace: workspace_id,
    created_at: attribute.created_at.toISOString(),
    updated_at: attribute.updated_at.toISOString()
  }) as Attribute;

const toGroup = ({ workspace_id, ...group }: AttributeGroupDb): AttributeGroup => ({
  ...group,
  workspace: workspace_id,
  created_at: group.created_at.toISOString(),
  updated_at: group.updated_at.toISOString()
});

const found = <T>(value: T | null, message: string): T => {
  if (value === null) throw new ORPCError('NOT_FOUND', { message });
  return value;
};

const requireWorkspace = async (db: DatabaseAdapter, id: string) => {
  found(await db.workspaces.getWorkspace(id), 'Workspace not found');
};

const requireGroup = async (db: DatabaseAdapter, workspace: string, id: string | null) => {
  if (id === null) return;
  if (!(await db.attributes.getGroup(workspace, id))) {
    throw new ORPCError('BAD_REQUEST', { message: 'Attribute group not found' });
  }
};

/** A code that is already taken is the caller's conflict, not a server error. */
const orConflict = async <T>(promise: Promise<T>, what: string): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', { message: `${what} code is already in use` });
    }
    throw error;
  }
};

type Option = { code: string; retired: boolean };
const optionsOf = (config: Record<string, unknown>) => (config['options'] ?? []) as Option[];

/**
 * Changes that would invalidate or reinterpret stored values are refused: options can be retired
 * but not removed, and a measurement keeps its unit family.
 */
const checkConfigChange = (current: AttributeDb, next: Record<string, unknown>) => {
  if (current.type === 'select' || current.type === 'multi_select') {
    const kept = new Set(optionsOf(next).map(option => option.code));
    const removed = optionsOf(current.config).filter(option => !kept.has(option.code));
    if (removed.length > 0) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Options cannot be removed, retire them instead: ${removed.map(o => o.code).join(', ')}`
      });
    }
  }
  if (current.type === 'measurement' && next['family'] !== current.config['family']) {
    throw new ORPCError('BAD_REQUEST', { message: 'The unit family cannot be changed' });
  }
};

const attributes = base.attributes;
const groups = base.attributeGroups;

const router = base.router({
  attributes: {
    list: attributes.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const list = await context.db.attributes.listAttributes(
        input.workspace,
        input.include_archived === 'true'
      );
      return list.map(toAttribute);
    }),

    get: attributes.get.handler(async ({ input, context }) =>
      toAttribute(
        found(
          await context.db.attributes.getAttribute(input.workspace, input.id),
          'Attribute not found'
        )
      )
    ),

    create: attributes.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await requireGroup(context.db, input.workspace, input.group_id);
      const now = new Date();

      const attribute = await orConflict(
        context.db.core.transaction(async tx => {
          const created: AttributeDb = {
            id: randomUUID(),
            workspace_id: input.workspace,
            code: input.code,
            label: input.label,
            description: input.description,
            type: input.type,
            config: input.config,
            group_id: input.group_id,
            sort_order:
              input.sort_order ?? (await tx.attributes.nextAttributeSortOrder(input.workspace)),
            archived: false,
            created_at: now,
            updated_at: now
          };
          await tx.attributes.createAttribute(created);
          return created;
        }),
        'Attribute'
      );
      return toAttribute(attribute);
    }),

    update: attributes.update.use(requireAdmin).handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getAttribute(input.workspace, input.id),
        'Attribute not found'
      );

      let config = current.config;
      if (input.config !== undefined) {
        const parsed = attributeConfigSchemas[current.type].safeParse(input.config);
        if (!parsed.success) {
          throw new ORPCError('BAD_REQUEST', {
            message: parsed.error.issues.map(issue => issue.message).join('; ')
          });
        }
        config = parsed.data as Record<string, unknown>;
        checkConfigChange(current, config);
      }
      if (input.group_id !== undefined) {
        await requireGroup(context.db, input.workspace, input.group_id);
      }

      const updated: AttributeDb = {
        ...current,
        label: input.label ?? current.label,
        description: input.description ?? current.description,
        config,
        group_id: input.group_id === undefined ? current.group_id : input.group_id,
        sort_order: input.sort_order ?? current.sort_order,
        archived: input.archived ?? current.archived,
        updated_at: new Date()
      };
      await context.db.attributes.updateAttribute(updated);
      return toAttribute(updated);
    })
  },

  attributeGroups: {
    list: groups.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.attributes.listGroups(input.workspace)).map(toGroup);
    }),

    create: groups.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const now = new Date();
      const group = await orConflict(
        context.db.core.transaction(async tx => {
          const created: AttributeGroupDb = {
            id: randomUUID(),
            workspace_id: input.workspace,
            code: input.code,
            label: input.label,
            sort_order:
              input.sort_order ?? (await tx.attributes.nextGroupSortOrder(input.workspace)),
            created_at: now,
            updated_at: now
          };
          await tx.attributes.createGroup(created);
          return created;
        }),
        'Group'
      );
      return toGroup(group);
    }),

    update: groups.update.use(requireAdmin).handler(async ({ input, context }) => {
      const current = found(
        await context.db.attributes.getGroup(input.workspace, input.id),
        'Group not found'
      );
      const updated = {
        ...current,
        label: input.label ?? current.label,
        sort_order: input.sort_order ?? current.sort_order,
        updated_at: new Date()
      };
      await context.db.attributes.updateGroup(updated);
      return toGroup(updated);
    }),

    delete: groups.delete.use(requireAdmin).handler(async ({ input, context }) => {
      const deleted = await context.db.core.transaction(tx =>
        tx.attributes.deleteGroup(input.workspace, input.id)
      );
      if (!deleted) throw new ORPCError('NOT_FOUND', { message: 'Group not found' });
      return { ok: true };
    })
  }
});

export const createAttributesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
