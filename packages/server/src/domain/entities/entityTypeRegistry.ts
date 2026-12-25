import { isDeepStrictEqual } from 'node:util';
import { entityTypeCodeSchema } from '@hyllahq/api-types/entityTypesContract';
import type { DatabaseAdapter } from '../../db/database';
import { recordAudit, snapshot } from '../audit/auditService';
import { markReadinessStale } from '../readiness/markStale';
import { createEntityTypeWithDefaultFamily, hasOtherGroups } from './entityTypeService';

export type PluginEntityType = {
  /** The code without the plugin prefix. */
  code: string;
  label: string;
  /** Codes of the attribute groups every family of the type includes. */
  baseGroups?: string[];
  /** Whether records of the type can be placed in categories. */
  canBeCategorized?: boolean;
};

type RegisteredEntityType = Required<PluginEntityType> & {
  plugin: string;
  fullCode: string;
};

const pluginCodePattern = /^[a-z][a-z0-9_]*$/;

/** Collects the entity types plugins add. Their codes are always `<plugin>.<code>`. */
export const createEntityTypeRegistry = () => {
  const registered = new Map<string, RegisteredEntityType>();

  const register = (plugin: string, entityType: PluginEntityType) => {
    if (!pluginCodePattern.test(plugin)) throw new Error(`Invalid plugin code '${plugin}'`);
    if (!pluginCodePattern.test(entityType.code)) {
      throw new Error(`Invalid entity type code '${entityType.code}' from plugin '${plugin}'`);
    }
    const fullCode = `${plugin}.${entityType.code}`;
    if (!entityTypeCodeSchema.safeParse(fullCode).success) {
      throw new Error(`Invalid entity type code '${fullCode}'`);
    }
    if (registered.has(fullCode))
      throw new Error(`Entity type '${fullCode}' is already registered`);
    registered.set(fullCode, {
      ...entityType,
      baseGroups: entityType.baseGroups ?? [],
      canBeCategorized: entityType.canBeCategorized ?? false,
      plugin,
      fullCode
    });
  };

  const list = () => [...registered.values()];

  /**
   * Makes the database match the registry: missing types are created with a default family, and
   * existing ones follow the plugin. Safe to run on every start.
   */
  const sync = async (db: DatabaseAdapter, workspaceId = 'default') =>
    db.core.transaction(async tx => {
      const groupIds = new Map(
        (await tx.attributes.listGroups(workspaceId)).map(group => [group.code, group.id])
      );

      for (const entityType of list()) {
        const baseGroupIds = entityType.baseGroups.map(code => {
          const id = groupIds.get(code);
          if (id === undefined) {
            throw new Error(
              `Entity type '${entityType.fullCode}' needs unknown attribute group '${code}'`
            );
          }
          return id;
        });

        const existing = await tx.entities.getEntityTypeByCode(workspaceId, entityType.fullCode);
        if (existing === null) {
          const created = await createEntityTypeWithDefaultFamily(tx, {
            workspaceId,
            code: entityType.fullCode,
            label: entityType.label,
            plugin: entityType.plugin,
            baseGroupIds,
            assetRoles: (await tx.assetLinks.listRoles(workspaceId)).map(({ code }) => ({
              role: code,
              kinds: null
            })),
            canBeCategorized: entityType.canBeCategorized
          });
          await recordAudit(tx, { workspaceId }, [
            {
              kind: 'entity_type',
              targetId: created.entityType.id,
              label: entityType.fullCode,
              action: 'create',
              new: snapshot(created.entityType, { base_group_ids: baseGroupIds })
            },
            {
              kind: 'family',
              targetId: created.family.id,
              label: created.family.code,
              action: 'create',
              new: snapshot(created.family, { group_ids: [] })
            }
          ]);
        } else if (existing.plugin !== entityType.plugin) {
          throw new Error(`Entity type '${entityType.fullCode}' belongs to another owner`);
        } else {
          const before = (await tx.entities.listEntityTypeGroups(workspaceId))
            .filter(link => link.owner_id === existing.id)
            .map(link => link.group_id);
          const after = [...new Set(baseGroupIds)];
          const updated = {
            ...existing,
            label: entityType.label,
            // Never switched off here, as records may be placed already
            can_be_categorized: existing.can_be_categorized || entityType.canBeCategorized
          };
          if (isDeepStrictEqual(before, after) && isDeepStrictEqual(updated, existing)) continue;
          updated.updated_at = new Date();
          await tx.entities.updateEntityType({
            id: existing.id,
            workspace_id: workspaceId,
            label: updated.label,
            can_be_categorized: updated.can_be_categorized,
            updated_at: updated.updated_at
          });
          await tx.entities.setEntityTypeGroups(workspaceId, existing.id, after);
          // Which attributes a record has decides what is required of it and sent
          if (hasOtherGroups(before, after)) await markReadinessStale(tx, workspaceId);
          await recordAudit(tx, { workspaceId }, [
            {
              kind: 'entity_type',
              targetId: existing.id,
              label: entityType.fullCode,
              action: 'update',
              old: snapshot(existing, { base_group_ids: before }),
              new: snapshot(updated, { base_group_ids: after })
            }
          ]);
        }
      }
    });

  return { register, list, sync };
};

export type EntityTypeRegistry = ReturnType<typeof createEntityTypeRegistry>;
