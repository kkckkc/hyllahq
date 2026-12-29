import { markBeforeDelete, markReadinessStale } from '../readiness/markStale';
import { refreshAllCompleteness, refreshCompleteness } from '../completeness/completenessService';
import { randomUUID } from 'node:crypto';
import { narrowRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { authorize } from '@hyllahq/api-types/permissions';
import {
  BUILT_IN_FACETS,
  type Entity,
  entitiesContract,
  QUICK_SEARCH_TEXT_LENGTH
} from '@hyllahq/api-types/entitiesContract';
import {
  type EntityType,
  entityTypesContract,
  type Family
} from '@hyllahq/api-types/entityTypesContract';
import type { IdentifierType, PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import { canBeTitleAttribute, compareForTitle } from '@hyllahq/api-types/titleAttribute';
import { channelOf } from '@hyllahq/api-types/recordFilter';
import { inNewSearch } from '@hyllahq/api-types/recordFilterConversion';
import { implement, ORPCError } from '@orpc/server';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { allLabels, labelsToStore, modelLabeller } from '../locales/modelLabels';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { recordAudit, snapshot } from '../audit/auditService';
import { openChangeSet } from '../history/historyService';
import { createRecord, requireEditableCatalogs } from './createEntity';
import { requireFamilyChange, saveEntityUpdate } from './changeFamily';
import { familyHiddenAttributeIdsOf, hiddenAttributeIdsOf } from './attributeSets';
import { pruneHiddenAttributes, saveHiddenAttributes } from './hiddenAttributes';
import { recordEntityEvent } from './entityAudit';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type {
  EntityDb,
  EntityTypeDb,
  FamilyDb,
  GroupLinkDb,
  IdentifierTypeDb
} from './db/entitiesDatabase';
import { applyCatalogRules, projectValues, subtree } from '../values/valueService';
import { moveVariant, orVariantError, readTree } from '../variants/variantTree';
import { checkScopeUse, toScope, type ScopeUser } from '../attributes/scopeRules';
import { attributeUsers, groupUsers } from '../attributes/scopeUsage';
import {
  requireRecordRight,
  rootOf,
  valueReachOf,
  viewableAttributesAnywhere,
  viewableValues
} from '../workspace/recordAccess';
import { archivedIdsIn, deletionRefusal } from '../listings/deletion';
import { onArchived } from '../listings/onArchived';
import { appliesToType, listDisplayValue } from './entityListValues';
import { mergeEntities, previewMerge } from '../merges/mergeService';
import { visibleMerge } from '../merges/mergedRecords';
import { asksUnreadableLocale, catalogReach, reachedSearch } from './searchReach';
import { readMainImages } from './mainImages';
import { dropUnmetRequirements, typeRolesProblem } from './typeAssetRoles';
import { familyNames } from './familyNames';
import { createEntityTypeWithDefaultFamily, hasOtherGroups } from './entityTypeService';
import { requireNotFromPlugin, requireTypeNotFromPlugin } from './pluginTypes';
import { primaryIdentifierOf, requireUsableIdentifier } from './primaryIdentifier';
import { requireUsableTitle, titleAttributeOf } from './titleAttribute';

/** The role of the main image of a record, one of the roles a workspace starts with. */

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

const toIdentifierType = ({ code, label, format }: IdentifierTypeDb): IdentifierType => ({
  code,
  label,
  format
});

const toEntityType = (
  { workspace_id, ...entityType }: EntityTypeDb,
  baseGroupIds: string[],
  hiddenAttributeIds: string[],
  defaultFamilyId: string,
  modelLanguage: string | null,
  identifierTypes: IdentifierType[],
  primaryIdentifier: PrimaryIdentifier | null,
  titleAttributeId: string | null,
  warnings: string[] = []
): EntityType => ({
  ...entityType,
  labels: allLabels(entityType, modelLanguage),
  workspace: workspace_id,
  base_group_ids: baseGroupIds,
  hidden_attribute_ids: hiddenAttributeIds,
  default_family_id: defaultFamilyId,
  identifier_types: identifierTypes,
  primary_identifier: primaryIdentifier,
  title_attribute_id: titleAttributeId,
  ...(warnings.length > 0 ? { warnings } : {}),
  created_at: entityType.created_at.toISOString(),
  updated_at: entityType.updated_at.toISOString()
});

const toFamily = (
  { workspace_id, ...family }: FamilyDb,
  groupIds: string[],
  hiddenAttributeIds: string[],
  modelLanguage: string | null,
  warnings: string[] = []
): Family => ({
  ...family,
  labels: allLabels(family, modelLanguage),
  ...(warnings.length > 0 ? { warnings } : {}),
  workspace: workspace_id,
  group_ids: groupIds,
  hidden_attribute_ids: hiddenAttributeIds,
  created_at: family.created_at.toISOString(),
  updated_at: family.updated_at.toISOString()
});

/**
 * The search in the form with conditions. A state of deletion is only about archived records, so
 * the status that could be asked with it before there were conditions means nothing beside it.
 */
const searchOf = <S extends Parameters<typeof inNewSearch>[0]>(
  search: S,
  archiveState: 'deletable' | 'pending' | undefined
) => inNewSearch(archiveState === undefined ? search : { ...search, status: undefined });

/** A search narrowed to the archived records in a state of deletion, when one is asked for. */
const withArchiveState = async <F extends { entity_type_id: string }>(
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  filter: F,
  state: 'deletable' | 'pending' | undefined
) =>
  state === undefined
    ? filter
    : {
        ...filter,
        ids: await archivedIdsIn(db, workspace, filter.entity_type_id, state, catalogReach(access))
      };

export const toEntity = ({ workspace_id, ...entity }: EntityDb): Entity => ({
  ...entity,
  workspace: workspace_id,
  created_at: entity.created_at.toISOString(),
  updated_at: entity.updated_at.toISOString()
});

const loadFamily = async (
  db: DatabaseAdapter,
  workspace: string,
  family: FamilyDb,
  warnings: string[] = []
) =>
  toFamily(
    family,
    groupIdsByOwner(await db.entities.listFamilyGroups(workspace)).get(family.id) ?? [],
    await familyHiddenAttributeIdsOf(db, workspace, family.id),
    await db.locales.getModelLanguage(workspace),
    warnings
  );

const loadEntityType = async (db: DatabaseAdapter, workspace: string, entityType: EntityTypeDb) => {
  const [groups, hidden, defaultFamily, identifierTypes, primaryIdentifier, titleAttributeId] =
    await Promise.all([
      db.entities.listEntityTypeGroups(workspace),
      hiddenAttributeIdsOf(db, workspace, entityType.id),
      db.entities.getDefaultFamily(workspace, entityType.id),
      db.entities.listIdentifierTypes(workspace, entityType.id),
      primaryIdentifierOf(db, workspace, entityType.id),
      titleAttributeOf(db, workspace, entityType.id)
    ]);
  return toEntityType(
    entityType,
    groupIdsByOwner(groups).get(entityType.id) ?? [],
    hidden,
    found(defaultFamily, 'Default family not found').id,
    await db.locales.getModelLanguage(workspace),
    identifierTypes.map(toIdentifierType),
    primaryIdentifier,
    titleAttributeId
  );
};

const requireGroups = async (db: DatabaseAdapter, workspace: string, ids: string[]) => {
  const known = new Set((await db.attributes.listGroups(workspace)).map(group => group.id));
  if (ids.some(id => !known.has(id))) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'Attribute group not found'
    });
  }
};

const requireAssetRoles = async (
  db: DatabaseAdapter,
  workspace: string,
  allowed: EntityTypeDb['asset_roles']
) => {
  const problem = typeRolesProblem(allowed, await db.assetLinks.listRoles(workspace));
  if (problem !== null) throw new ORPCError('BAD_REQUEST', { message: problem });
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
  const promoted = {
    scope_kind: 'entity_type' as const,
    scope_id: family.entity_type_id
  };
  const isOwn = (item: { scope_kind: string; scope_id: string | null }) =>
    item.scope_kind === 'family' && item.scope_id === familyId;
  const usedElsewhere = (users: { family_id: string | null }[]) =>
    users.some(u => u.family_id !== familyId);

  for (const attribute of (await tx.attributes.listAttributes(workspace, true)).filter(isOwn)) {
    if (usedElsewhere(await attributeUsers(tx, workspace, attribute.id))) {
      await tx.attributes.setAttributeScope(workspace, attribute.id, promoted, now);
    } else {
      // Attributes are archived, not deleted; the scope stays valid by moving to the type
      await tx.attributes.updateAttribute({
        ...attribute,
        archived: true,
        updated_at: now
      });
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

/** The part of a long text around the match, so that the match is in what is shown. */
const excerpt = (text: string, q: string) => {
  if (text.length <= QUICK_SEARCH_TEXT_LENGTH) return text;
  const lead = QUICK_SEARCH_TEXT_LENGTH / 4;
  const start = Math.max(0, text.toLowerCase().indexOf(q.toLowerCase()) - lead);
  const end = start + QUICK_SEARCH_TEXT_LENGTH - 2;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
};

const auditContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

/** Changes the identifier types of an entity type and logs what came of it. */
const changeIdentifierTypes = async <T>(
  context: Context,
  { workspace, entity_type_id }: { workspace: string; entity_type_id: string },
  change: (tx: DatabaseAdapter) => Promise<T>
) =>
  context.db.core.transaction(async tx => {
    const entityType = found(
      await tx.entities.getEntityType(workspace, entity_type_id),
      'Entity type not found'
    );
    requireNotFromPlugin(entityType);
    const types = async () =>
      (await tx.entities.listIdentifierTypes(workspace, entity_type_id)).map(toIdentifierType);
    const before = await types();
    const result = await change(tx);
    await recordAudit(tx, auditContext(context, workspace), [
      {
        kind: 'entity_type',
        targetId: entityType.id,
        label: entityType.code,
        action: 'update',
        old: snapshot(entityType, { identifier_types: before }),
        new: snapshot(entityType, { identifier_types: await types() })
      }
    ]);
    return result;
  });

const entityTypes = base.entityTypes;
const identifierTypes = base.identifierTypes;
const families = base.families;
const entities = base.entities;

const router = base.router({
  entityTypes: {
    list: entityTypes.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const [
        list,
        groups,
        hidden,
        allFamilies,
        identifierTypes,
        primaryIdentifiers,
        titleAttributes
      ] = await Promise.all([
        context.db.entities.listEntityTypes(input.workspace),
        context.db.entities.listEntityTypeGroups(input.workspace),
        context.db.entities.listHiddenAttributes(input.workspace),
        context.db.entities.listFamilies(input.workspace),
        context.db.entities.listIdentifierTypes(input.workspace),
        context.db.entities.listPrimaryIdentifiers(input.workspace),
        context.db.entities.listTitleAttributes(input.workspace)
      ]);
      const groupIds = groupIdsByOwner(groups);
      const hiddenByOwner = Map.groupBy(hidden, row => row.entity_type_id);
      const typesByOwner = Map.groupBy(identifierTypes, type => type.entity_type_id);
      const primaryByOwner = new Map(
        primaryIdentifiers.map(({ entity_type_id, identifier }) => [entity_type_id, identifier])
      );
      const titleByOwner = new Map(
        titleAttributes.map(({ entity_type_id, attribute_id }) => [entity_type_id, attribute_id])
      );
      const defaults = new Map(
        allFamilies.filter(family => family.is_default).map(f => [f.entity_type_id, f.id])
      );
      const modelLanguage = await context.db.locales.getModelLanguage(input.workspace);
      return list.map(entityType =>
        toEntityType(
          entityType,
          groupIds.get(entityType.id) ?? [],
          (hiddenByOwner.get(entityType.id) ?? []).map(row => row.attribute_id),
          defaults.get(entityType.id) ?? '',
          modelLanguage,
          (typesByOwner.get(entityType.id) ?? []).map(toIdentifierType),
          primaryByOwner.get(entityType.id) ?? null,
          titleByOwner.get(entityType.id) ?? null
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
      if (
        new Set(input.identifier_types.map(({ code }) => code)).size < input.identifier_types.length
      ) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'Each identifier type needs its own code'
        });
      }
      // The type does not exist yet, so only unscoped and plugin groups can pass
      const warnings = await checkGroupScopes(context.db, input.workspace, input.base_group_ids, {
        entity_type_id: '',
        family_id: null
      });

      const { entityType, family } = await orConflict(
        context.db.core.transaction(async tx => {
          // Opened first, as it takes the write lock under which a role cannot change meanwhile
          const audit = auditContext(context, input.workspace);
          const changeSet = await openChangeSet(tx, audit);
          await requireAssetRoles(tx, input.workspace, input.asset_roles);
          const result = await createEntityTypeWithDefaultFamily(tx, {
            workspaceId: input.workspace,
            code: input.code,
            label: input.label,
            labels: await labelsToStore(tx, input.workspace, input.label, input.labels),
            icon: input.icon,
            plugin: null,
            baseGroupIds: input.base_group_ids,
            assetRoles: input.asset_roles,
            canBeCategorized: input.can_be_categorized,
            identifierTypes: input.identifier_types,
            ...(input.sort_order === undefined ? {} : { sortOrder: input.sort_order })
          });
          await recordAudit(tx, { ...audit, changeSet }, [
            {
              kind: 'entity_type',
              targetId: result.entityType.id,
              label: result.entityType.code,
              action: 'create',
              new: snapshot(result.entityType, {
                base_group_ids: [...new Set(input.base_group_ids)],
                identifier_types: input.identifier_types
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
      return toEntityType(
        entityType,
        [...new Set(input.base_group_ids)],
        [],
        family.id,
        await context.db.locales.getModelLanguage(input.workspace),
        input.identifier_types,
        null,
        null,
        warnings
      );
    }),

    update: entityTypes.update.handler(async ({ input, context }) => {
      const { workspace, id, asset_roles } = input;
      return context.db.core.transaction(async tx => {
        // Take the workspace write lock before reading the current roles.
        const audit = auditContext(context, workspace);
        const changeSet = await openChangeSet(tx, audit);
        const current = found(
          await tx.entities.getEntityType(workspace, id),
          'Entity type not found'
        );
        requireNotFromPlugin(current);
        let warnings: string[] = [];
        if (input.base_group_ids !== undefined) {
          await requireGroups(tx, workspace, input.base_group_ids);
          warnings = await checkGroupScopes(tx, workspace, input.base_group_ids, {
            entity_type_id: id,
            family_id: null
          });
        }
        if (asset_roles !== undefined) {
          await requireAssetRoles(tx, workspace, asset_roles);
          const dropped = await dropUnmetRequirements(
            tx,
            current,
            narrowRoles(await tx.assetLinks.listRoles(workspace), asset_roles)
          );
          if (dropped.length > 0) await refreshAllCompleteness(tx, workspace);
          warnings.push(...dropped);
        }
        if (input.can_be_categorized === false) {
          const placed = await tx.categories.countPlaced(input.workspace, current.id);
          if (placed > 0) {
            throw new ORPCError('CONFLICT', {
              message: `${placed} ${placed === 1 ? 'record of the type is' : 'records of the type are'} still placed in categories`
            });
          }
        }
        const typeGroups = async () =>
          groupIdsByOwner(await tx.entities.listEntityTypeGroups(input.workspace)).get(
            current.id
          ) ?? [];
        const before = await typeGroups();
        const regrouped =
          input.base_group_ids !== undefined && hasOtherGroups(before, input.base_group_ids);
        await tx.entities.updateEntityType({
          id: current.id,
          workspace_id: input.workspace,
          label: input.label,
          labels: await labelsToStore(
            tx,
            input.workspace,
            input.label ?? current.label,
            input.labels
          ),
          sort_order: input.sort_order,
          icon: input.icon,
          asset_roles: input.asset_roles,
          can_be_categorized: input.can_be_categorized,
          updated_at: new Date()
        });
        if (input.base_group_ids !== undefined) {
          await tx.entities.setEntityTypeGroups(input.workspace, current.id, input.base_group_ids);
          // Which attributes a record has decides what is required of it and sent
          if (regrouped) await markReadinessStale(tx, input.workspace);
        }
        const updated = found(
          await tx.entities.getEntityType(input.workspace, current.id),
          'Entity type not found'
        );
        if (regrouped) {
          await pruneHiddenAttributes(tx, { ...audit, changeSet }, { entityType: updated });
          for (const family of await tx.entities.listFamilies(workspace, updated.id)) {
            await pruneHiddenAttributes(
              tx,
              { ...audit, changeSet },
              { entityType: updated, family }
            );
          }
        }
        await recordAudit(tx, { ...audit, changeSet }, [
          {
            kind: 'entity_type',
            targetId: current.id,
            label: current.code,
            action: 'update',
            old: snapshot(current, { base_group_ids: before }),
            new: snapshot(updated, { base_group_ids: await typeGroups() })
          }
        ]);
        const reloaded = await loadEntityType(tx, workspace, updated);
        return warnings.length > 0 ? { ...reloaded, warnings } : reloaded;
      });
    }),

    setPrimaryIdentifier: entityTypes.setPrimaryIdentifier.handler(async ({ input, context }) => {
      const { workspace, id, primary_identifier } = input;
      return context.db.core.transaction(async tx => {
        const entityType = found(
          await tx.entities.getEntityType(workspace, id),
          'Entity type not found'
        );
        requireNotFromPlugin(entityType);
        const before = await primaryIdentifierOf(tx, workspace, id);
        if (primary_identifier !== null) {
          await requireUsableIdentifier(tx, workspace, id, primary_identifier);
        }
        await tx.entities.setPrimaryIdentifier(workspace, id, primary_identifier);
        await recordAudit(tx, auditContext(context, workspace), [
          {
            kind: 'entity_type',
            targetId: entityType.id,
            label: entityType.code,
            action: 'update',
            old: snapshot(entityType, { primary_identifier: before }),
            new: snapshot(entityType, { primary_identifier })
          }
        ]);
        return loadEntityType(tx, workspace, entityType);
      });
    }),

    setHiddenAttributes: entityTypes.setHiddenAttributes.handler(async ({ input, context }) => {
      const { workspace, id, hidden_attribute_ids } = input;
      return context.db.core.transaction(async tx => {
        // Opened first, as it takes the write lock under which nothing starts to use an attribute
        const audit = auditContext(context, workspace);
        const changeSet = await openChangeSet(tx, audit);
        const entityType = found(
          await tx.entities.getEntityType(workspace, id),
          'Entity type not found'
        );
        requireNotFromPlugin(entityType);
        await saveHiddenAttributes(
          tx,
          { ...audit, changeSet },
          { entityType },
          hidden_attribute_ids
        );
        return loadEntityType(tx, workspace, entityType);
      });
    }),

    setTitleAttribute: entityTypes.setTitleAttribute.handler(async ({ input, context }) => {
      const { workspace, id, title_attribute_id } = input;
      return context.db.core.transaction(async tx => {
        const entityType = found(
          await tx.entities.getEntityType(workspace, id),
          'Entity type not found'
        );
        requireNotFromPlugin(entityType);
        const before = await titleAttributeOf(tx, workspace, id);
        if (title_attribute_id !== null) {
          await requireUsableTitle(tx, workspace, id, title_attribute_id);
        }
        await tx.entities.setTitleAttribute(workspace, id, title_attribute_id);
        await recordAudit(tx, auditContext(context, workspace), [
          {
            kind: 'entity_type',
            targetId: entityType.id,
            label: entityType.code,
            action: 'update',
            old: snapshot(entityType, { title_attribute_id: before }),
            new: snapshot(entityType, { title_attribute_id })
          }
        ]);
        return loadEntityType(tx, workspace, entityType);
      });
    })
  },

  identifierTypes: {
    list: identifierTypes.list.handler(async ({ input, context }) => {
      const { workspace, entity_type_id } = input;
      found(
        await context.db.entities.getEntityType(workspace, entity_type_id),
        'Entity type not found'
      );
      const [types, use] = await Promise.all([
        context.db.entities.listIdentifierTypes(workspace, entity_type_id),
        context.db.entities.countIdentifierUse(workspace, entity_type_id)
      ]);
      return types.map(type => ({
        ...toIdentifierType(type),
        usage_count: use.get(type.code) ?? 0
      }));
    }),

    create: identifierTypes.create.handler(async ({ input, context }) => {
      const { workspace, entity_type_id, code, label, format } = input;
      return orConflict(
        changeIdentifierTypes(context, input, async tx => {
          await tx.entities.createIdentifierType({
            workspace_id: workspace,
            entity_type_id,
            code,
            label,
            format
          });
          return { code, label, format };
        }),
        'Identifier type'
      );
    }),

    update: identifierTypes.update.handler(async ({ input, context }) =>
      changeIdentifierTypes(context, input, async tx => {
        const { workspace, entity_type_id, code } = input;
        const current = found(
          await tx.entities.lockIdentifierType(workspace, entity_type_id, code),
          'Identifier type not found'
        );
        const updated = {
          ...current,
          label: input.label ?? current.label,
          format: input.format ?? current.format
        };
        await tx.entities.updateIdentifierType(updated);
        return toIdentifierType(updated);
      })
    ),

    delete: identifierTypes.delete.handler(async ({ input, context }) =>
      changeIdentifierTypes(context, input, async tx => {
        const { workspace, entity_type_id, code } = input;
        // Deleted before use is counted: this waits for identifiers being added, and stops more
        const deleted = await tx.entities
          .deleteIdentifierType(workspace, entity_type_id, code)
          .catch(error => {
            if (error instanceof DatabaseError && error.code === 'foreign') {
              throw new ORPCError('CONFLICT', {
                message: `The identifier type ${code} is the primary identifier of the entity type`
              });
            }
            throw error;
          });
        if (!deleted) throw new ORPCError('NOT_FOUND', { message: 'Identifier type not found' });
        const used = (await tx.entities.countIdentifierUse(workspace, entity_type_id)).get(code);
        if (used !== undefined) {
          throw new ORPCError('CONFLICT', {
            message: `The identifier type ${code} is in use on ${used} ${used === 1 ? 'record' : 'records'}`
          });
        }
        return { ok: true };
      })
    )
  },

  families: {
    list: families.list.handler(async ({ input, context }) => {
      found(
        await context.db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );
      const [list, groups, hidden] = await Promise.all([
        context.db.entities.listFamilies(input.workspace, input.entity_type_id),
        context.db.entities.listFamilyGroups(input.workspace),
        context.db.entities.listFamilyHiddenAttributes(input.workspace)
      ]);
      const groupIds = groupIdsByOwner(groups);
      const hiddenByFamily = Map.groupBy(hidden, row => row.family_id);
      const modelLanguage = await context.db.locales.getModelLanguage(input.workspace);
      return list.map(family =>
        toFamily(
          family,
          groupIds.get(family.id) ?? [],
          (hiddenByFamily.get(family.id) ?? []).map(row => row.attribute_id),
          modelLanguage
        )
      );
    }),

    create: families.create.handler(async ({ input, context }) => {
      const entityType = found(
        await context.db.entities.getEntityType(input.workspace, input.entity_type_id),
        'Entity type not found'
      );
      requireNotFromPlugin(entityType);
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
            labels: (await labelsToStore(tx, input.workspace, input.label, input.labels)) ?? {},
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
              new: snapshot(created, {
                group_ids: [...new Set(input.group_ids)]
              })
            }
          ]);
          return created;
        }),
        'Family'
      );
      return toFamily(
        family,
        [...new Set(input.group_ids)],
        [],
        await context.db.locales.getModelLanguage(input.workspace),
        warnings
      );
    }),

    update: families.update.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      await requireTypeNotFromPlugin(context.db, input.workspace, current.entity_type_id);
      let warnings: string[] = [];
      if (input.group_ids !== undefined) {
        await requireGroups(context.db, input.workspace, input.group_ids);
        warnings = await checkGroupScopes(context.db, input.workspace, input.group_ids, {
          entity_type_id: current.entity_type_id,
          family_id: current.id
        });
      }

      const label = input.label ?? current.label;
      const updated: FamilyDb = {
        ...current,
        label,
        labels:
          (await labelsToStore(context.db, input.workspace, label, input.labels)) ?? current.labels,
        sort_order: input.sort_order ?? current.sort_order,
        updated_at: new Date()
      };
      await context.db.core.transaction(async tx => {
        const audit = auditContext(context, input.workspace);
        const changeSet = await openChangeSet(tx, audit);
        const familyGroups = async () =>
          groupIdsByOwner(await tx.entities.listFamilyGroups(input.workspace)).get(current.id) ??
          [];
        const before = await familyGroups();
        await tx.entities.updateFamily(updated);
        if (input.group_ids !== undefined) {
          await tx.entities.setFamilyGroups(input.workspace, current.id, input.group_ids);
        }
        if (input.group_ids !== undefined && hasOtherGroups(before, input.group_ids)) {
          await markReadinessStale(tx, input.workspace);
          const entityType = found(
            await tx.entities.getEntityType(input.workspace, current.entity_type_id),
            'Entity type not found'
          );
          await pruneHiddenAttributes(tx, { ...audit, changeSet }, { entityType, family: updated });
        }
        await recordAudit(tx, { ...audit, changeSet }, [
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
      return loadFamily(context.db, input.workspace, updated, warnings);
    }),

    setHiddenAttributes: families.setHiddenAttributes.handler(async ({ input, context }) => {
      const { workspace, id, hidden_attribute_ids } = input;
      return context.db.core.transaction(async tx => {
        // Opened first, as it takes the write lock under which nothing starts to use an attribute
        const audit = auditContext(context, workspace);
        const changeSet = await openChangeSet(tx, audit);
        const family = found(await tx.entities.getFamily(workspace, id), 'Family not found');
        const entityType = found(
          await tx.entities.getEntityType(workspace, family.entity_type_id),
          'Entity type not found'
        );
        requireNotFromPlugin(entityType);
        await saveHiddenAttributes(
          tx,
          { ...audit, changeSet },
          { entityType, family },
          hidden_attribute_ids
        );
        return loadFamily(tx, workspace, family);
      });
    }),

    delete: families.delete.handler(async ({ input, context }) => {
      const current = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      await requireTypeNotFromPlugin(context.db, input.workspace, current.entity_type_id);
      if (current.is_default) {
        throw new ORPCError('BAD_REQUEST', {
          message: 'The default family cannot be deleted'
        });
      }
      try {
        await context.db.core.transaction(async tx => {
          const groupIds =
            groupIdsByOwner(await tx.entities.listFamilyGroups(input.workspace)).get(input.id) ??
            [];
          await tx.requirements.deleteRequirements(input.workspace, 'family', input.id);
          await tx.requirements.deleteAssetRequirements(input.workspace, 'family', input.id);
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
          throw new ORPCError('CONFLICT', {
            message: 'Entities still belong to the family'
          });
        }
        throw error;
      }
      return { ok: true };
    })
  },

  entities: {
    quickSearch: entities.quickSearch.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, q, limit } = input;
      const { db } = context;
      // One more than asked, to tell whether there is more
      const reached = await reachedSearch(db, context.event.context.access!, workspace, {
        q,
        limit: limit + 1
      });
      const rows = await db.entities.quickSearchEntities(workspace, reached);
      const [types, attributes, identifiers] = await Promise.all([
        db.entities.listEntityTypes(workspace),
        db.attributes.listAttributes(workspace, true),
        db.entities.primaryIdentifiersOf(
          workspace,
          rows.map(row => row.id),
          reached
        )
      ]);
      const nameOf = await modelLabeller(db, workspace, context.event);
      const typeLabels = new Map(types.map(type => [type.id, nameOf(type)]));
      const attributeLabels = new Map(attributes.map(one => [one.id, nameOf(one)]));
      return {
        more: rows.length > limit,
        items: rows.slice(0, limit).map(({ title, match, ...row }) => ({
          ...row,
          entity_type_label: typeLabels.get(row.entity_type_id) ?? '',
          title: title ?? row.root_id,
          ...(identifiers.has(row.id) ? { identifier: identifiers.get(row.id) } : {}),
          variant: row.id !== row.root_id,
          match: {
            kind: match.kind,
            label:
              match.kind === 'value'
                ? (attributeLabels.get(match.source!) ?? '')
                : (match.source ?? 'Id'),
            text: excerpt(match.text, q),
            ...(match.locale === '' ? {} : { locale: match.locale })
          }
        }))
      };
    }),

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
      const { workspace, attribute_ids, archive_state, ...unnarrowed } = input;
      const { db } = context;
      const access = context.event.context.access!;
      const filter = await withArchiveState(
        db,
        access,
        workspace,
        searchOf(unnarrowed, archive_state),
        archive_state
      );
      if (asksUnreadableLocale(access, filter)) {
        throw new ORPCError('FORBIDDEN', {
          message: 'You do not have access to this locale'
        });
      }
      // Attributes out of reach are left out of matching, titles and the key columns
      const attributeReach = await viewableAttributesAnywhere(db, access, workspace);
      const hidden = new Set(await hiddenAttributeIdsOf(db, workspace, filter.entity_type_id));
      const everyAttribute = (await db.attributes.listAttributes(workspace, true)).filter(
        attribute => !hidden.has(attribute.id)
      );
      const reached = await reachedSearch(db, access, workspace, filter);
      const { items, total } = await db.entities.searchEntities(workspace, reached);
      const [identifiers, primary, chosenTitleId] = await Promise.all([
        db.entities.primaryIdentifiersOf(
          workspace,
          items.map(({ entity }) => entity.id),
          reached
        ),
        primaryIdentifierOf(db, workspace, filter.entity_type_id),
        titleAttributeOf(db, workspace, filter.entity_type_id)
      ]);
      // It is shown with the title, like the title attribute
      const identifierAttributeId =
        primary?.kind === 'attribute' ? primary.attribute_id : undefined;
      const asked = attribute_ids === undefined ? undefined : new Set(attribute_ids);
      // The chosen or else the first key text attribute names the records, so it is not repeated as a
      // column unless asked for
      const titleAttribute = everyAttribute
        .filter(
          attribute =>
            canBeTitleAttribute(attribute) &&
            (attribute.key_attribute || attribute.id === chosenTitleId) &&
            appliesToType(attribute, filter.entity_type_id) &&
            attributeReach(attribute.id)
        )
        .sort(compareForTitle(chosenTitleId))[0];
      const columnAttributes = everyAttribute.filter(
        attribute =>
          !attribute.archived &&
          (asked?.has(attribute.id) ??
            (attribute.key_attribute &&
              attribute.id !== titleAttribute?.id &&
              attribute.id !== identifierAttributeId &&
              appliesToType(attribute, filter.entity_type_id))) &&
          attributeReach(attribute.id)
      );
      const reachFor = authorize(access, 'data.view')
        ? undefined
        : await valueReachOf(db, access, workspace);
      const resolved = await Promise.all(
        items.map(async ({ entity }) => {
          if (columnAttributes.length === 0) return null;
          if (reachFor === undefined) return db.values.getResolved(workspace, entity.id);
          // The stored projection may hold a fallback from a locale out of reach
          return projectValues(db, workspace, entity.id, {
            readable: await reachFor(entity.id)
          });
        })
      );
      // The main image of each record, as its own link in the role: a listed record is a root
      const mainImages = await readMainImages(
        db,
        workspace,
        items.map(({ entity }) => entity.id)
      );
      const nameOf = await modelLabeller(db, workspace, context.event);
      const families = await familyNames(db, workspace, filter.entity_type_id, nameOf);
      return {
        total,
        columns: columnAttributes.map(attribute => ({
          attribute_id: attribute.id,
          label: nameOf(attribute)
        })),
        items: items.map(({ entity, title, completeness, signal }, index) => ({
          entity: toEntity(entity),
          family_label: families.get(entity.family_id) ?? '',
          title: title ?? entity.id,
          ...(identifiers.has(entity.id) ? { identifier: identifiers.get(entity.id) } : {}),
          ...(mainImages.has(entity.id) ? { main_image: mainImages.get(entity.id) } : {}),
          ...(completeness === null ? {} : { completeness }),
          ...(signal === null ? {} : { signal }),
          values: Object.fromEntries(
            columnAttributes.flatMap(attribute => {
              const text = listDisplayValue(attribute, resolved[index]?.[attribute.id], {
                locale: filter.locale,
                channel: channelOf(filter.record_filter)
              });
              return text === null ? [] : [[attribute.id, text]];
            })
          )
        }))
      };
    }),

    facets: entities.facets.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { workspace, facet_ids, archive_state, ...unnarrowed } = input;
      const { db } = context;
      const access = context.event.context.access!;
      const filter = await withArchiveState(
        db,
        access,
        workspace,
        searchOf(unnarrowed, archive_state),
        archive_state
      );
      if (asksUnreadableLocale(access, filter)) {
        throw new ORPCError('FORBIDDEN', {
          message: 'You do not have access to this locale'
        });
      }
      const attributeReach = await viewableAttributesAnywhere(db, access, workspace);
      const builtIn: readonly string[] = BUILT_IN_FACETS;
      const reached = await reachedSearch(db, access, workspace, filter);
      const counted = await db.entities.countFacets(
        workspace,
        reached,
        [...new Set(facet_ids)].filter(id => builtIn.includes(id) || attributeReach(id))
      );
      // The values of a reference attribute are record ids, which are named by their titles
      const references = new Set(
        (await db.attributes.listAttributes(workspace, true))
          .filter(attribute => attribute.type === 'entity_reference')
          .map(attribute => attribute.id)
      );
      const referenced = Object.entries(counted).filter(([id]) => references.has(id));
      if (referenced.length === 0) return { facets: counted };
      const titles = await db.entities.entityTitles(
        workspace,
        [...new Set(referenced.flatMap(([, values]) => values.map(({ value }) => value)))],
        reached
      );
      return {
        facets: {
          ...counted,
          ...Object.fromEntries(
            referenced.map(([id, values]) => [
              id,
              values.map(entry => {
                const label = titles.get(entry.value);
                return label === undefined ? entry : { ...entry, label };
              })
            ])
          )
        }
      };
    }),

    get: entities.get.handler(async ({ input, context }) => {
      const { db } = context;
      const access = context.event.context.access!;
      const identified = async (shown: EntityDb) => {
        const identifier = (
          await db.entities.primaryIdentifiersOf(
            input.workspace,
            [shown.id],
            await reachedSearch(db, access, input.workspace, {})
          )
        ).get(shown.id);
        return { ...toEntity(shown), ...(identifier === undefined ? {} : { identifier }) };
      };
      const entity = await db.entities.getEntity(input.workspace, input.id);
      if (entity !== null) return identified(entity);
      const merge = await visibleMerge(db, access, input.workspace, input.id);
      const survivor = merge && (await db.entities.getEntity(input.workspace, merge.into_id));
      return {
        ...(await identified(found(survivor, 'Entity not found'))),
        merged_from: {
          id: input.id,
          label: merge!.label,
          merged_by: merge!.merged_by,
          merged_by_name: merge!.merged_by_name,
          merged_at: merge!.merged_at.toISOString()
        }
      };
    }),

    mergePreview: entities.mergePreview.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return previewMerge(context.db, context.event.context.access!, {
        workspaceId: input.workspace,
        mergedId: input.id,
        intoId: input.into
      });
    }),

    merge: entities.merge.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return toEntity(
        await orVariantError(
          mergeEntities(
            context.db,
            context.event.context.access!,
            auditContext(context, input.workspace),
            { mergedId: input.id, intoId: input.into },
            input.revision,
            input.choices
          )
        )
      );
    }),

    tree: entities.tree.handler(async ({ input, context }) => {
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Entity not found');
      const readable = await viewableValues(
        context.db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return await readTree(
        context.db,
        input.workspace,
        input.id,
        readable,
        context.event.context.access!
      );
    }),

    create: entities.create.handler(async ({ input, context }) => {
      const { db } = context;
      if (input.parent_id === null || input.catalog_codes.length > 0)
        requireEditableCatalogs(context.event.context.access!, input);
      const { workspace, ...record } = input;
      const created = await createRecord(
        db,
        auditContext(context, workspace),
        record,
        undefined,
        context.event.context.access!
      );
      await refreshCompleteness(db, workspace, created.id);
      return toEntity(created);
    }),

    update: entities.update.handler(async ({ input, context }) => {
      const updated = await context.db.core.transaction(async tx => {
        const current = found(
          await tx.entities.getEntityForUpdate(input.workspace, input.id),
          'Entity not found'
        );
        if (
          (input.family_id !== undefined && input.family_id !== current.family_id) ||
          (input.status === 'archived' && current.status !== 'archived')
        ) {
          for (const id of await subtree(tx, input.workspace, current.id)) {
            await requireRecordRight(
              tx,
              context.event.context.access!,
              input.workspace,
              id,
              'data.edit',
              true
            );
          }
        }
        if (input.family_id !== undefined) {
          await requireFamilyChange(tx, current, input.family_id);
        }
        const updated: EntityDb = {
          ...current,
          family_id: input.family_id ?? current.family_id,
          status: input.status ?? current.status,
          updated_at: new Date()
        };
        await saveEntityUpdate(
          tx,
          auditContext(context, input.workspace),
          current,
          updated,
          async () => {
            if (updated.status === 'archived' && current.status !== 'archived') {
              await onArchived(tx, input.workspace, current.id, context.event.context.user!.id);
            }
          }
        );
        return updated;
      });
      return toEntity(updated);
    }),

    delete: entities.delete.handler(async ({ input, context }) => {
      try {
        await context.db.core.transaction(async tx => {
          const current = found(
            await tx.entities.getEntity(input.workspace, input.id),
            'Entity not found'
          );
          const root = await rootOf(tx, current);
          await tx.catalogs.lockAssortment(input.workspace, root.id);
          await requireRecordRight(
            tx,
            context.event.context.access!,
            input.workspace,
            input.id,
            'data.edit',
            true
          );
          const refusal = await deletionRefusal(tx, input.workspace, current);
          if (refusal !== null) throw new ORPCError('CONFLICT', { message: refusal });
          const overrides = await tx.catalogs.listOverrides(input.workspace, [input.id]);
          const catalogs = (
            await tx.catalogs.listEffectiveForEntities(input.workspace, [input.id])
          ).map(row => row.catalog_code);
          await markBeforeDelete(tx, input.workspace, input.id);
          await tx.entities.deleteEntity(input.workspace, input.id);
          await recordEntityEvent(
            tx,
            auditContext(context, input.workspace),
            'delete',
            current,
            undefined,
            { before: catalogs, overridesBefore: overrides }
          );
          // It may have been what kept those above it in a catalog
          if (root.id !== current.id) {
            await applyCatalogRules(tx, { workspaceId: input.workspace }, root.id);
          }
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
      const moved = await orVariantError(
        context.db.core.transaction(async tx => {
          const before = found(
            await tx.entities.getEntityForUpdate(input.workspace, input.id),
            'Entity not found'
          );
          for (const id of await subtree(tx, input.workspace, input.id)) {
            await requireRecordRight(
              tx,
              context.event.context.access!,
              input.workspace,
              id,
              'data.edit',
              true
            );
          }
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

/** For importing a model, which makes the same changes as these procedures. */
export { router as entitiesRouter };

export const createEntitiesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
