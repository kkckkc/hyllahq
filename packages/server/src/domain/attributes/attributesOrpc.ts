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
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type { AttributeDb, AttributeGroupDb, AttributeMembershipDb } from './db/attributesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(attributesContract).$context<Context>();

const requireAdmin = base.middleware(({ context, next }) => {
  if (!context.event.context.user.is_admin) {
    throw new ORPCError('FORBIDDEN', { message: 'Administrator access required' });
  }
  return next();
});

const toAttribute = ({ workspace_id, ...attribute }: AttributeDb, groupIds: string[]): Attribute =>
  ({
    ...attribute,
    workspace: workspace_id,
    group_ids: groupIds,
    created_at: attribute.created_at.toISOString(),
    updated_at: attribute.updated_at.toISOString()
  }) as Attribute;

const toGroup = ({ workspace_id, ...group }: AttributeGroupDb): AttributeGroup => ({
  ...group,
  workspace: workspace_id,
  created_at: group.created_at.toISOString(),
  updated_at: group.updated_at.toISOString()
});

const requireGroups = async (db: DatabaseAdapter, workspace: string, ids: string[]) => {
  const known = new Set((await db.attributes.listGroups(workspace)).map(group => group.id));
  if (ids.some(id => !known.has(id))) {
    throw new ORPCError('BAD_REQUEST', { message: 'Attribute group not found' });
  }
};

const groupIdsByAttribute = (memberships: AttributeMembershipDb[]) => {
  const map = new Map<string, string[]>();
  for (const { attribute_id, group_id } of memberships) {
    map.set(attribute_id, [...(map.get(attribute_id) ?? []), group_id]);
  }
  return map;
};

const groupIdsOf = async (db: DatabaseAdapter, workspace: string, attributeId: string) =>
  groupIdsByAttribute(await db.attributes.listMemberships(workspace)).get(attributeId) ?? [];

type Column = { code: string; kind: string };
const columnsOf = (config: Record<string, unknown>) => (config['columns'] ?? []) as Column[];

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
  if (current.type === 'table') {
    const kept = new Map(columnsOf(next).map(column => [column.code, column.kind]));
    for (const column of columnsOf(current.config)) {
      if (!kept.has(column.code)) {
        throw new ORPCError('BAD_REQUEST', {
          message: `Column '${column.code}' cannot be removed`
        });
      }
      if (kept.get(column.code) !== column.kind) {
        throw new ORPCError('BAD_REQUEST', {
          message: `The kind of column '${column.code}' cannot be changed`
        });
      }
    }
  }
  if (current.type === 'entity_reference' && next['multiple'] !== current.config['multiple']) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Whether several entities can be linked cannot be changed'
    });
  }
};

/** The entity types an entity reference may point to must exist. */
const requireEntityTypes = async (
  db: DatabaseAdapter,
  workspace: string,
  type: string,
  config: Record<string, unknown>
) => {
  if (type !== 'entity_reference') return;
  for (const code of config['entity_types'] as string[]) {
    if (!(await db.entities.getEntityTypeByCode(workspace, code))) {
      throw new ORPCError('BAD_REQUEST', { message: `Entity type '${code}' not found` });
    }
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
      const groupIds = groupIdsByAttribute(
        await context.db.attributes.listMemberships(input.workspace)
      );
      return list.map(attribute => toAttribute(attribute, groupIds.get(attribute.id) ?? []));
    }),

    get: attributes.get.handler(async ({ input, context }) =>
      toAttribute(
        found(
          await context.db.attributes.getAttribute(input.workspace, input.id),
          'Attribute not found'
        ),
        await groupIdsOf(context.db, input.workspace, input.id)
      )
    ),

    create: attributes.create.use(requireAdmin).handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await requireGroups(context.db, input.workspace, input.group_ids);
      await requireEntityTypes(context.db, input.workspace, input.type, input.config);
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
            sort_order:
              input.sort_order ?? (await tx.attributes.nextAttributeSortOrder(input.workspace)),
            localizable: input.localizable,
            scopable: input.scopable,
            archived: false,
            created_at: now,
            updated_at: now
          };
          await tx.attributes.createAttribute(created);
          await tx.attributes.setAttributeGroups(input.workspace, created.id, input.group_ids);
          return created;
        }),
        'Attribute'
      );
      return toAttribute(attribute, [...new Set(input.group_ids)]);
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
        await requireEntityTypes(context.db, input.workspace, current.type, config);
      }
      if (input.group_ids !== undefined) {
        await requireGroups(context.db, input.workspace, input.group_ids);
      }

      const localizable = input.localizable ?? current.localizable;
      const scopable = input.scopable ?? current.scopable;
      if (
        (localizable !== current.localizable || scopable !== current.scopable) &&
        (await context.db.values.attributeHasValues(input.workspace, current.id))
      ) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Locale and channel settings cannot change once the attribute has values'
        });
      }

      const updated: AttributeDb = {
        ...current,
        label: input.label ?? current.label,
        description: input.description ?? current.description,
        config,
        localizable,
        scopable,
        sort_order: input.sort_order ?? current.sort_order,
        archived: input.archived ?? current.archived,
        updated_at: new Date()
      };
      const groupIds = await context.db.core.transaction(async tx => {
        await tx.attributes.updateAttribute(updated);
        if (input.group_ids !== undefined) {
          await tx.attributes.setAttributeGroups(input.workspace, input.id, input.group_ids);
        }
        return groupIdsOf(tx, input.workspace, input.id);
      });
      return toAttribute(updated, groupIds);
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
      const deleted = await context.db.core
        .transaction(tx => tx.attributes.deleteGroup(input.workspace, input.id))
        .catch(error => {
          if (error instanceof DatabaseError && error.code === 'foreign') {
            throw new ORPCError('CONFLICT', {
              message: 'The group is used by an entity type or family'
            });
          }
          throw error;
        });
      if (!deleted) throw new ORPCError('NOT_FOUND', { message: 'Group not found' });
      return { ok: true };
    })
  }
});

export const createAttributesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
