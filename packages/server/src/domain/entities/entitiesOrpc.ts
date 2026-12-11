import { refreshCompleteness } from '../completeness/completenessService';
import { randomUUID } from 'node:crypto';
import {
  type Access,
  attributeGroupsAnywhere,
  localesAnywhere,
  scopeOf
} from '@hyllahq/api-types/permissions';
import { type Entity, entitiesContract } from '@hyllahq/api-types/entitiesContract';
import {
  type EntityType,
  entityTypesContract,
  type Family
} from '@hyllahq/api-types/entityTypesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditSourceOf } from '../../middleware/auth';
import { recordAudit, snapshot } from '../audit/auditService';
import { openChangeSet, type ChangeSetHandle } from '../history/historyService';
import { insertRootEntity } from './createEntity';
import { recordEntityEvent } from './entityAudit';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type { EntityDb, EntityTypeDb, FamilyDb, GroupLinkDb } from './db/entitiesDatabase';
import { AttributeValueError } from '../attributes/attributeValues';
import { toStored } from '../values/valuesOrpc';
import { rebuildProjection, setValue, subtree, ValueError } from '../values/valueService';
import {
  moveVariant,
  orVariantError,
  parseAxisValues,
  entityDepth,
  readTree,
  VariantError
} from '../variants/variantTree';
import { checkScopeUse, toScope, type ScopeUser } from '../attributes/scopeRules';
import { attributeUsers, groupUsers } from '../attributes/scopeUsage';
import {
  isViewable,
  viewableAttributes,
  viewableAttributesAnywhere,
  viewableLocales
} from '../workspace/recordAccess';
import { appliesToType, listDisplayValue } from './entityListValues';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement({ ...entityTypesContract, ...entitiesContract })
  .$context<Context>()
  .use(enforceAccess);

const groupIdsByOwner = (links: GroupLinkDb[]) => {
  const map = new Map<string, string[]>();
  for (const { owner_id, group_id } of links) {
    map.set(owner_id, [...(map.get(owner_id) ?? []), group_id]);
  }
  return map;
};

const toEntityType = (
  { workspace_id, ...entityType }: EntityTypeDb,
  baseGroupIds: string[],
  defaultFamilyId: string,
  warnings: string[] = []
): EntityType => ({
  ...entityType,
  workspace: workspace_id,
  base_group_ids: baseGroupIds,
  default_family_id: defaultFamilyId,
  ...(warnings.length > 0 ? { warnings } : {}),
  created_at: entityType.created_at.toISOString(),
  updated_at: entityType.updated_at.toISOString()
});

const toFamily = (
  { workspace_id, ...family }: FamilyDb,
  groupIds: string[],
  warnings: string[] = []
): Family => ({
  ...family,
  ...(warnings.length > 0 ? { warnings } : {}),
  workspace: workspace_id,
  group_ids: groupIds,
  created_at: family.created_at.toISOString(),
  updated_at: family.updated_at.toISOString()
});

export const toEntity = ({ workspace_id, ...entity }: EntityDb): Entity => ({
  ...entity,
  workspace: workspace_id,
  created_at: entity.created_at.toISOString(),
  updated_at: entity.updated_at.toISOString()
});

const loadEntityType = async (db: DatabaseAdapter, workspace: string, entityType: EntityTypeDb) => {
  const [groups, defaultFamily] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.getDefaultFamily(workspace, entityType.id)
  ]);
  return toEntityType(
    entityType,
    groupIdsByOwner(groups).get(entityType.id) ?? [],
    found(defaultFamily, 'Default family not found').id
  );
};

const requireGroups = async (db: DatabaseAdapter, workspace: string, ids: string[]) => {
  const known = new Set((await db.attributes.listGroups(workspace)).map(group => group.id));
  if (ids.some(id => !known.has(id))) {
    throw new ORPCError('BAD_REQUEST', { message: 'Attribute group not found' });
  }
};

/**
 * Entity type scope is a hard constraint, family scope a soft guard. Returns the warnings for
 * groups local to another family and throws for groups scoped to another entity type.
 */
const checkGroupScopes = async (
  db: DatabaseAdapter,
  workspace: string,
  groupIds: string[],
  user: ScopeUser
) => {
  const wanted = new Set(groupIds);
  const warnings: string[] = [];
  for (const group of await db.attributes.listGroups(workspace)) {
    if (!wanted.has(group.id)) continue;
    const { error, warning } = checkScopeUse(toScope(group), user, `Group '${group.code}'`);
    if (error) throw new ORPCError('BAD_REQUEST', { message: error });
    if (warning) warnings.push(warning);
  }
  return warnings;
};

/**
 * Items local to a family go with it when nothing else uses them (groups are deleted, attributes
 * archived) and are promoted to the entity type otherwise, so a scope never points at something
 * that is gone. Returns what to remove once the family itself is deleted. Run in a transaction.
 */
const settleLocalItems = async (tx: DatabaseAdapter, workspace: string, familyId: string) => {
  const family = found(await tx.entities.getFamily(workspace, familyId), 'Family not found');
  const now = new Date();
  const promoted = { scope_kind: 'entity_type' as const, scope_id: family.entity_type_id };
  const isOwn = (item: { scope_kind: string; scope_id: string | null }) =>
    item.scope_kind === 'family' && item.scope_id === familyId;
  const usedElsewhere = (users: { family_id: string | null }[]) =>
    users.some(u => u.family_id !== familyId);

  for (const attribute of (await tx.attributes.listAttributes(workspace, true)).filter(isOwn)) {
    if (usedElsewhere(await attributeUsers(tx, workspace, attribute.id))) {
      await tx.attributes.setAttributeScope(workspace, attribute.id, promoted, now);
    } else {
      // Attributes are archived, not deleted; the scope stays valid by moving to the type
      await tx.attributes.updateAttribute({ ...attribute, archived: true, updated_at: now });
      await tx.attributes.setAttributeScope(workspace, attribute.id, promoted, now);
    }
  }
  const unused: string[] = [];
  for (const group of (await tx.attributes.listGroups(workspace)).filter(isOwn)) {
    if (usedElsewhere(await groupUsers(tx, workspace, group.id))) {
      await tx.attributes.setGroupScope(workspace, group.id, promoted, now);
    } else {
      unused.push(group.id);
    }
  }
  return unused;
};

/** The family must belong to the type; the database enforces this too. */
const requireFamilyOfType = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  familyId: string
) => {
  const family = await db.entities.getFamily(workspace, familyId);
  if (family === null || family.entity_type_id !== entityTypeId) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The family does not belong to the entity type'
    });
  }
  return family;
};

const auditContext = (context: Context, workspaceId: string) => ({
  workspaceId,
  actor: context.event.context.user.id,
  source: auditSourceOf(context.event)
});

const entityTypes = base.entityTypes;
const families = base.families;
const entities = base.entities;

/** The catalogs a user who may only see some of them is held to; nothing for the rest. */
const catalogReach = (access: Access) => {
  const reach = scopeOf(access, 'data.view');
  return reach === 'all' ? {} : { in_catalogs: reach };
};

/** A user whose editing is limited to catalogs adds a new record to one of them, and only those. */
const requireEditableCatalogs = (access: Access, input: { catalog_codes?: string[] }) => {
  const reach = scopeOf(access, 'data.edit');
  if (reach === 'all') return;
  const codes = input.catalog_codes ?? [];
  if (codes.length === 0) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Choose a catalog for the record; you can only add records to some catalogs'
    });
  }
  if (codes.some(code => !reach.includes(code))) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to that catalog' });
  }
};

const router = base.router({
  entityTypes: {
    list: entityTypes.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const [list, groups, allFamilies] = await Promise.all([
        context.db.entities.listEntityTypes(input.workspace),
        context.db.entities.listEntityTypeGroups(input.workspace),
        context.db.entities.listFamilies(input.workspace)
      ]);
      const groupIds = groupIdsByOwner(groups);
      const defaults = new Map(
        allFamilies.filter(family => family.is_default).map(f => [f.entity_type_id, f.id])
      );
      return list.map(entityType =>
        toEntityType(
          entityType,
          groupIds.get(entityType.id) ?? [],
          defaults.get(entityType.id) ?? ''
        )
      );
    }),

    get: entityTypes.get.handler(async ({ input, context }) =>
      loadEntityType(
        context.db,
        input.workspace,
        found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        )
      )
    ),

    create: entityTypes.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      // Namespaced codes tell where a type comes from, so only plugins may use them
      if (input.code.includes('.')) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Codes with a dot are reserved for plugin entity types'
        });
      }
      await requireGroups(context.db, input.workspace, input.base_group_ids);
      // The type does not exist yet, so only unscoped and plugin groups can pass
      const warnings = await checkGroupScopes(context.db, input.workspace, input.base_group_ids, {
        entity_type_id: '',
        family_id: null
      });

      const { entityType, family } = await orConflict(
        context.db.core.transaction(async tx => {
          const result = await createEntityTypeWithDefaultFamily(tx, {
            workspaceId: input.workspace,
            code: input.code,
            label: input.label,
            plugin: null,
            baseGroupIds: input.base_group_ids,
            ...(input.sort_order === undefined ? {} : { sortOrder: input.sort_order })
          });
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'entity_type',
              targetId: result.entityType.id,
              label: result.entityType.code,
              action: 'create',
              new: snapshot(result.entityType, {
                base_group_ids: [...new Set(input.base_group_ids)]
              })
            },
            {
              kind: 'family',
              targetId: result.family.id,
              label: result.family.code,
              action: 'create',
              new: snapshot(result.family, { group_ids: [] })
            }
          ]);
          return result;
        }),
        'Entity type'
      );
      return toEntityType(entityType, [...new Set(input.base_group_ids)], family.id, warnings);
    }),

    update: entityTypes.update.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getEntityType(input.workspace, input.id),
        'Entity type not found'
      );
      if (current.plugin !== null) {
        throw new ORPCError('FORBIDDEN', {
          message: `The entity type belongs to plugin '${current.plugin}' and cannot be changed`
        });
      }
      let warnings: string[] = [];
      if (input.base_group_ids !== undefined) {
        await requireGroups(context.db, input.workspace, input.base_group_ids);
        warnings = await checkGroupScopes(context.db, input.workspace, input.base_group_ids, {
          entity_type_id: current.id,
          family_id: null
        });
      }

      await context.db.core.transaction(async tx => {
        const typeGroups = async () =>
          groupIdsByOwner(await tx.entities.listEntityTypeGroups(input.workspace)).get(
            current.id
          ) ?? [];
        const before = await typeGroups();
        const updated = {
          ...current,
          label: input.label ?? current.label,
          sort_order: input.sort_order ?? current.sort_order,
          updated_at: new Date()
        };
        await tx.entities.updateEntityType(updated);
        if (input.base_group_ids !== undefined) {
          await tx.entities.setEntityTypeGroups(input.workspace, current.id, input.base_group_ids);
        }
        await recordAudit(tx, auditContext(context, input.workspace), [
          {
            kind: 'entity_type',
            targetId: current.id,
            label: current.code,
            action: 'update',
            old: snapshot(current, { base_group_ids: before }),
            new: snapshot(updated, { base_group_ids: await typeGroups() })
          }
        ]);
      });
      const reloaded = await loadEntityType(
        context.db,
        input.workspace,
        found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        )
      );
      return warnings.length > 0 ? { ...reloaded, warnings } : reloaded;
    })
  },

  families: {
    list: families.list.handler(async ({ input, context }) => {
      found(
        await context.db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );
      const [list, groups] = await Promise.all([
        context.db.entities.listFamilies(input.workspace, input.entity_type_id),
        context.db.entities.listFamilyGroups(input.workspace)
      ]);
      const groupIds = groupIdsByOwner(groups);
      return list.map(family => toFamily(family, groupIds.get(family.id) ?? []));
    }),

    create: families.create.handler(async ({ input, context }) => {
      const entityType = found(
        await context.db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );
      if (entityType.plugin !== null) {
        throw new ORPCError('FORBIDDEN', {
          message: `The entity type belongs to plugin '${entityType.plugin}' and cannot be changed`
        });
      }
      await requireGroups(context.db, input.workspace, input.group_ids);
      const warnings = await checkGroupScopes(context.db, input.workspace, input.group_ids, {
        entity_type_id: entityType.id,
        family_id: ''
      });
      const now = new Date();

      const family = await orConflict(
        context.db.core.transaction(async tx => {
          const created: FamilyDb = {
            id: randomUUID(),
            workspace_id: input.workspace,
            entity_type_id: input.entity_type_id,
            code: input.code,
            label: input.label,
            is_default: false,
            sort_order:
              input.sort_order ??
              (await tx.entities.nextFamilySortOrder(input.workspace, input.entity_type_id)),
            created_at: now,
            updated_at: now
          };
          await tx.entities.createFamily(created);
          await tx.entities.setFamilyGroups(input.workspace, created.id, input.group_ids);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'family',
              targetId: created.id,
              label: created.code,
              action: 'create',
              new: snapshot(created, { group_ids: [...new Set(input.group_ids)] })
            }
          ]);
          return created;
        }),
        'Family'
      );
      return toFamily(family, [...new Set(input.group_ids)], warnings);
    }),

    update: families.update.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      let warnings: string[] = [];
      if (input.group_ids !== undefined) {
        await requireGroups(context.db, input.workspace, input.group_ids);
        warnings = await checkGroupScopes(context.db, input.workspace, input.group_ids, {
          entity_type_id: current.entity_type_id,
          family_id: current.id
        });
      }

      const updated: FamilyDb = {
        ...current,
        label: input.label ?? current.label,
        sort_order: input.sort_order ?? current.sort_order,
        updated_at: new Date()
      };
      await context.db.core.transaction(async tx => {
        const familyGroups = async () =>
          groupIdsByOwner(await tx.entities.listFamilyGroups(input.workspace)).get(current.id) ??
          [];
        const before = await familyGroups();
        await tx.entities.updateFamily(updated);
        if (input.group_ids !== undefined) {
          await tx.entities.setFamilyGroups(input.workspace, current.id, input.group_ids);
        }
        await recordAudit(tx, auditContext(context, input.workspace), [
          {
            kind: 'family',
            targetId: current.id,
            label: current.code,
            action: 'update',
            old: snapshot(current, { group_ids: before }),
            new: snapshot(updated, { group_ids: await familyGroups() })
          }
        ]);
      });
      const groups = await context.db.entities.listFamilyGroups(input.workspace);
      return toFamily(updated, groupIdsByOwner(groups).get(current.id) ?? [], warnings);
    }),

    delete: families.delete.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      if (current.is_default) {
        throw new ORPCError('BAD_REQUEST', { message: 'The default family cannot be deleted' });
      }
      try {
        await context.db.core.transaction(async tx => {
          const groupIds =
            groupIdsByOwner(await tx.entities.listFamilyGroups(input.workspace)).get(input.id) ??
            [];
          await tx.requirements.deleteRequirements(input.workspace, 'family', input.id);
          const unusedGroups = await settleLocalItems(tx, input.workspace, input.id);
          await tx.entities.deleteFamily(input.workspace, input.id);
          const removedGroups = [];
          for (const groupId of unusedGroups) {
            const group = await tx.attributes.getGroup(input.workspace, groupId);
            await tx.attributes.deleteGroup(input.workspace, groupId);
            if (group) removedGroups.push(group);
          }
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'family',
              targetId: current.id,
              label: current.code,
              action: 'delete',
              old: snapshot(current, { group_ids: groupIds })
            },
            ...removedGroups.map(group => ({
              kind: 'attribute_group' as const,
              targetId: group.id,
              label: group.code,
              action: 'delete' as const,
              old: snapshot(group)
            }))
          ]);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('CONFLICT', { message: 'Entities still belong to the family' });
        }
        throw error;
      }
      return { ok: true };
    })
  },

  entities: {
    list: entities.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...filter } = input;
      return (
        await context.db.entities.listEntities(workspace, {
          ...filter,
          ...catalogReach(context.event.context.access!)
        })
      ).map(toEntity);
    }),

    search: entities.search.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, ...filter } = input;
      const { db } = context;
      const access = context.event.context.access!;
      const readable = localesAnywhere(access, 'data.view');
      if (filter.outdated_locale !== undefined && !isViewable(readable, filter.outdated_locale)) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      if (
        filter.completeness_locale !== undefined &&
        !isViewable(readable, filter.completeness_locale)
      ) {
        throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
      }
      // Attributes out of reach are left out of matching, titles and the key columns
      const attributeReach = await viewableAttributesAnywhere(db, access, workspace);
      const limitedAttributes = attributeGroupsAnywhere(access, 'data.view') !== 'all';
      const everyAttribute = await db.attributes.listAttributes(workspace, true);
      const { items, total } = await db.entities.searchEntities(workspace, {
        ...filter,
        ...catalogReach(access),
        ...(readable === 'all' ? {} : { value_locales: readable }),
        ...(limitedAttributes
          ? { value_attributes: everyAttribute.map(a => a.id).filter(attributeReach) }
          : {})
      });
      const keyAttributes = everyAttribute.filter(
        attribute =>
          !attribute.archived &&
          attribute.key_attribute &&
          appliesToType(attribute, filter.entity_type_id) &&
          attributeReach(attribute.id)
      );
      const resolved = await Promise.all(
        items.map(async ({ entity }) => {
          if (keyAttributes.length === 0) return null;
          const values = await db.values.getResolved(workspace, entity.id);
          if ((readable === 'all' && !limitedAttributes) || values === null) return values;
          // Keep what is at the locales and of the attributes the user can read for this record;
          // keys are 'locale|channel'
          const reach = await viewableLocales(db, access, workspace, entity.id);
          const attributes = await viewableAttributes(db, access, workspace, entity.id);
          return Object.fromEntries(
            Object.entries(values)
              .filter(([attributeId]) => attributes(attributeId))
              .map(([attributeId, cells]) => [
                attributeId,
                Object.fromEntries(
                  Object.entries(cells as Record<string, unknown>).filter(([key]) =>
                    isViewable(reach, key.split('|')[0] ?? '')
                  )
                )
              ])
          );
        })
      );
      return {
        total,
        columns: keyAttributes.map(({ id, label }) => ({ attribute_id: id, label })),
        items: items.map(({ entity, family_label, title, completeness }, index) => ({
          entity: toEntity(entity),
          family_label,
          title: title ?? entity.id,
          ...(completeness === null ? {} : { completeness }),
          values: Object.fromEntries(
            keyAttributes.flatMap(attribute => {
              const text = listDisplayValue(attribute, resolved[index]?.[attribute.id]);
              return text === null ? [] : [[attribute.id, text]];
            })
          )
        }))
      };
    }),

    get: entities.get.handler(async ({ input, context }) =>
      toEntity(
        found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found')
      )
    ),

    tree: entities.tree.handler(async ({ input, context }) => {
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const reach = await viewableLocales(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      const attributes = await viewableAttributes(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return await readTree(context.db, input.workspace, input.id, reach, attributes);
    }),

    create: entities.create.handler(async ({ input, context }) => {
      const { db } = context;
      if (input.parent_id === null) requireEditableCatalogs(context.event.context.access!, input);
      found(
        await db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );

      let parentFamilyId: string | undefined;
      let parent: EntityDb | null = null;
      if (input.parent_id !== null) {
        parent = await db.entities.getEntity(input.workspace, input.parent_id);
        if (parent === null || parent.entity_type_id !== input.entity_type_id) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'The parent must exist and be of the same entity type'
          });
        }
        parentFamilyId = parent.family_id;
      }

      // A root picks a definition; a variant belongs to the tree of its parent
      let definitionId: string | null = null;
      if (parent === null && input.variant_definition_id !== undefined) {
        definitionId = found(
          await db.variants.getDefinition(input.workspace, input.variant_definition_id),
          'Variant definition not found'
        ).id;
      } else if (parent !== null) {
        definitionId = parent.variant_definition_id;
        if (definitionId === null) {
          throw new ORPCError('BAD_REQUEST', {
            message: 'The parent has no variant definition, so it cannot have variants'
          });
        }
      }
      const definition =
        definitionId === null
          ? null
          : await db.variants.getDefinition(input.workspace, definitionId);

      const familyId =
        input.family_id ??
        parentFamilyId ??
        definition?.family_id ??
        found(
          await db.entities.getDefaultFamily(input.workspace, input.entity_type_id),
          'Default family not found'
        ).id;
      await requireFamilyOfType(db, input.workspace, input.entity_type_id, familyId);
      if (definition && definition.family_id !== familyId) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The variant definition belongs to another family'
        });
      }

      const catalogCodes = [...new Set(input.catalog_codes)];
      if (catalogCodes.length > 0 && parent !== null) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'A variant is in the catalogs of its root, so it cannot be added to catalogs'
        });
      }
      for (const code of catalogCodes) {
        if ((await db.catalogs.getCatalog(input.workspace, code)) === null) {
          throw new ORPCError('BAD_REQUEST', { message: `Catalog ${code} not found` });
        }
      }

      // Every rejected value is reported; throwing rolls the whole create back
      const writeInitialValues = async (
        tx: DatabaseAdapter,
        changeSet: ChangeSetHandle,
        entityId: string
      ) => {
        const fieldErrors: Record<string, string> = {};
        for (const { attribute_id, locale, channel, value } of input.values) {
          try {
            await setValue(
              tx,
              { workspaceId: input.workspace, actor: context.event.context.user.id, changeSet },
              {
                entityId,
                attributeId: attribute_id,
                locale: toStored(locale),
                channel: toStored(channel),
                source: 'ui'
              },
              value
            );
          } catch (error) {
            if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
            fieldErrors[`${attribute_id}:${locale}:${channel}`] = error.message;
          }
        }
        const messages = Object.values(fieldErrors);
        if (messages.length > 0) {
          throw new ORPCError('BAD_REQUEST', {
            message: messages.join('. '),
            data: { field_errors: fieldErrors }
          });
        }
      };

      const recordEntity = (
        tx: DatabaseAdapter,
        changeSet: ChangeSetHandle,
        action: 'create' | 'update' | 'delete' | 'move',
        before: EntityDb | undefined,
        after: EntityDb | undefined
      ) =>
        recordEntityEvent(
          tx,
          { ...auditContext(context, input.workspace), changeSet },
          action,
          before,
          after,
          // Only roots have catalogs, so a variant's audit state leaves them out
          parent === null ? { after: catalogCodes } : {}
        );

      const now = new Date();
      const created: EntityDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        entity_type_id: input.entity_type_id,
        family_id: familyId,
        parent_id: input.parent_id,
        variant_definition_id: definitionId,
        axis_key: null,
        status: input.status,
        created_at: now,
        updated_at: now
      };
      await orVariantError(
        db.core.transaction(async tx => {
          // The record, its catalogs and its first values are one version
          const changeSet = await openChangeSet(tx, auditContext(context, input.workspace));
          if (parent === null || definition === null) {
            if (Object.keys(input.axis_values).length > 0) {
              throw new VariantError('Only a variant has axis values');
            }
            await insertRootEntity(
              tx,
              { ...auditContext(context, input.workspace), changeSet },
              created,
              catalogCodes
            );
            await writeInitialValues(tx, changeSet, created.id);
            return;
          }

          const depth = (await entityDepth(tx, input.workspace, parent.id)) + 1;
          const level = definition.levels[depth - 1];
          if (!level) {
            throw new VariantError(`The definition has no level ${depth}`);
          }
          const axes = await parseAxisValues(tx, input.workspace, level, input.axis_values);
          created.axis_key = axes.key;
          await tx.entities.createEntity(created);
          await recordEntity(tx, changeSet, 'create', undefined, created);
          for (const [attributeId, value] of axes.values) {
            await setValue(
              tx,
              { workspaceId: input.workspace, actor: context.event.context.user.id, changeSet },
              { entityId: created.id, attributeId, source: 'ui' },
              value,
              // Axis values name the variant, so they are set whoever owns the attribute
              { allowAxis: true, enforceOwnership: false }
            );
          }
          await writeInitialValues(tx, changeSet, created.id);
        })
      );
      await refreshCompleteness(db, input.workspace, created.id);
      return toEntity(created);
    }),

    update: entities.update.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getEntity(input.workspace, input.id),
        'Entity not found'
      );
      if (input.family_id !== undefined) {
        await requireFamilyOfType(
          context.db,
          input.workspace,
          current.entity_type_id,
          input.family_id
        );
      }
      if (
        input.family_id !== undefined &&
        input.family_id !== current.family_id &&
        current.variant_definition_id !== null
      ) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The family of a tree with a variant definition cannot be changed'
        });
      }
      const updated: EntityDb = {
        ...current,
        family_id: input.family_id ?? current.family_id,
        status: input.status ?? current.status,
        updated_at: new Date()
      };
      await context.db.core.transaction(async tx => {
        await tx.entities.updateEntity(updated);
        await recordEntityEvent(
          tx,
          auditContext(context, input.workspace),
          'update',
          current,
          updated
        );
        if (updated.family_id !== current.family_id) {
          // Nothing is deleted: values outside the new family go dormant and come back if the
          // family is changed back
          for (const id of await subtree(tx, input.workspace, current.id)) {
            await rebuildProjection(tx, input.workspace, id);
          }
        }
      });
      return toEntity(updated);
    }),

    delete: entities.delete.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getEntity(input.workspace, input.id),
        'Entity not found'
      );
      try {
        await context.db.core.transaction(async tx => {
          const catalogs =
            current.parent_id === null
              ? (await tx.catalogs.listForEntity(input.workspace, input.id)).map(c => c.code)
              : undefined;
          await tx.entities.deleteEntity(input.workspace, input.id);
          await recordEntityEvent(
            tx,
            auditContext(context, input.workspace),
            'delete',
            current,
            undefined,
            { before: catalogs }
          );
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('CONFLICT', {
            message: 'Delete the variants of this record first'
          });
        }
        throw error;
      }
      return { ok: true };
    }),

    move: entities.move.handler(async ({ input, context }) => {
      const before = found(
        await context.db.entities.getEntity(input.workspace, input.id),
        'Entity not found'
      );
      const moved = await orVariantError(
        context.db.core.transaction(async tx => {
          const result = await moveVariant(tx, input.workspace, input.id, input.parent_id);
          await recordEntityEvent(
            tx,
            auditContext(context, input.workspace),
            'move',
            before,
            result
          );
          return result;
        })
      );
      return toEntity(moved);
    })
  }
});

export const createEntitiesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
