import { markReadinessStale } from '../readiness/markStale';
import { randomUUID } from 'node:crypto';
import type { EtimActivation } from '@hyllahq/api-types/etimContract';
import { measurementOfAbbreviation } from '@hyllahq/api-types/etimUnits';
import { attributeConfigSchemas } from '@hyllahq/api-types/attributesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import type { ChangeSetHandle } from '../history/historyService';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { EtimClassFeatureDb } from './db/etimDatabase';
import type { FamilyDb } from '../entities/db/entitiesDatabase';
import { requireFamilyChange, saveEntityUpdate } from '../entities/changeFamily';

type Option = { code: string; label: string; retired: boolean };
type Part = 'value' | 'from' | 'to';

/** What an attribute of a feature is made like. */
type Wanted = {
  part: Part;
  code: string;
  label: string;
  type: 'select' | 'measurement' | 'number' | 'boolean' | 'text';
  config: Record<string, unknown>;
};

const lower = (code: string) => code.toLowerCase();
export const etimGroupCode = (classCode: string) => `etim_${lower(classCode)}`;
export const etimFamilyCode = etimGroupCode;

const PART_LABELS: Record<Part, string> = { value: '', from: ' (min)', to: ' (max)' };

/** The attributes a feature of a class needs: one, or two for a range. */
export const wantedAttributes = (feature: EtimClassFeatureDb): Wanted[] => {
  const base = `etim_${lower(feature.feature_code)}${feature.unit ? `_${lower(feature.unit.code)}` : ''}`;
  const parts: Part[] = feature.type === 'R' ? ['from', 'to'] : ['value'];
  return parts.map(part => {
    const code = part === 'value' ? base : `${base}_${part}`;
    const label = `${feature.label}${PART_LABELS[part]}`;
    if (feature.type === 'L') {
      return {
        part,
        code,
        label,
        type: 'boolean',
        config: attributeConfigSchemas.boolean.parse({})
      };
    }
    if (feature.type === 'A') {
      if (feature.values.length === 0) {
        return { part, code, label, type: 'text', config: attributeConfigSchemas.text.parse({}) };
      }
      const options: Option[] = feature.values.map(value => ({
        code: lower(value.code),
        label: value.label,
        retired: false
      }));
      return { part, code, label, type: 'select', config: { options } };
    }
    const measurement = feature.unit ? measurementOfAbbreviation(feature.unit.abbreviation) : null;
    if (measurement) {
      return {
        part,
        code,
        label,
        type: 'measurement',
        config: attributeConfigSchemas.measurement.parse({
          family: measurement.family,
          default_unit: measurement.unit
        })
      };
    }
    return {
      part,
      code,
      label: feature.unit ? `${label} (${feature.unit.abbreviation})` : label,
      type: 'number',
      config: attributeConfigSchemas.number.parse({ decimals: 4 })
    };
  });
};

/** The options an existing select attribute lacks, which a class adds. */
const missingOptions = (existing: Record<string, unknown>, wanted: Record<string, unknown>) => {
  const have = new Set(((existing['options'] as Option[] | undefined) ?? []).map(o => o.code));
  return ((wanted['options'] as Option[] | undefined) ?? []).filter(o => !have.has(o.code));
};

/**
 * Makes the features of an ETIM class usable on records: an attribute for each feature (shared with
 * the other classes that hold the feature), a group of them and a family of the entity type with the
 * group. Safe to repeat; a repeat adds what is missing. Call within a transaction.
 */
export const activateEtimClass = async (
  tx: DatabaseAdapter,
  context: AuditContext,
  input: { treeCode: string; classCode: string; entityTypeId: string }
): Promise<EtimActivation> => {
  const workspace = context.workspaceId;
  const tree = await tx.categories.getTree(workspace, input.treeCode);
  if (tree?.source !== 'etim') {
    throw new ORPCError('NOT_FOUND', { message: 'The tree does not hold an ETIM release' });
  }
  const category = (await tx.categories.listCategories(workspace, input.treeCode)).find(
    item => item.external_id === input.classCode
  );
  if (!category) throw new ORPCError('NOT_FOUND', { message: 'Class not found in the release' });
  const entityType = await tx.entities.getEntityType(workspace, input.entityTypeId);
  if (!entityType) throw new ORPCError('NOT_FOUND', { message: 'Entity type not found' });
  if (entityType.plugin !== null) {
    throw new ORPCError('FORBIDDEN', {
      message: `The entity type belongs to plugin '${entityType.plugin}' and cannot be changed`
    });
  }
  const features = await tx.etim.getClassFeatures(workspace, input.treeCode, input.classCode);
  if (features.length === 0) {
    throw new ORPCError('BAD_REQUEST', { message: 'The class holds no features' });
  }
  const now = new Date();
  const groupCode = etimGroupCode(input.classCode);

  let group = (await tx.attributes.listGroups(workspace)).find(item => item.code === groupCode);
  if (!group) {
    group = {
      id: randomUUID(),
      workspace_id: workspace,
      code: groupCode,
      label: `ETIM ${category.label}`.slice(0, 200),
      scope_kind: 'global',
      scope_id: null,
      sort_order: await tx.attributes.nextGroupSortOrder(workspace),
      sources: null,
      created_at: now,
      updated_at: now
    };
    await tx.attributes.createGroup(group);
    await recordAudit(tx, context, [
      {
        kind: 'attribute_group',
        targetId: group.id,
        label: group.code,
        action: 'create',
        new: snapshot(group)
      }
    ]);
  }

  const byCode = new Map(
    (await tx.attributes.listAttributes(workspace, true)).map(attribute => [
      attribute.code,
      attribute
    ])
  );
  const memberships = await tx.attributes.listMemberships(workspace);
  const groupsOf = (attributeId: string) =>
    memberships.filter(m => m.attribute_id === attributeId).map(m => m.group_id);

  const result: EtimActivation['attributes'] = [];
  for (const feature of features) {
    for (const wanted of wantedAttributes(feature)) {
      let attribute: AttributeDb | undefined = byCode.get(wanted.code);
      let created = false;
      if (!attribute) {
        created = true;
        attribute = {
          id: randomUUID(),
          workspace_id: workspace,
          code: wanted.code,
          label: wanted.label.slice(0, 200),
          description: '',
          type: wanted.type,
          config: wanted.config,
          scope_kind: 'global',
          scope_id: null,
          sort_order: await tx.attributes.nextAttributeSortOrder(workspace),
          localizable: false,
          scopable: false,
          key_attribute: false,
          overridable: false,
          sources: null,
          archived: false,
          created_at: now,
          updated_at: now
        };
        await tx.attributes.createAttribute(attribute);
        byCode.set(wanted.code, attribute);
        await tx.attributes.setAttributeGroups(workspace, attribute.id, [group.id]);
        await recordAudit(tx, context, [
          {
            kind: 'attribute',
            targetId: attribute.id,
            label: attribute.code,
            action: 'create',
            new: snapshot(attribute, { group_ids: [group.id] })
          }
        ]);
      } else {
        if (attribute.type !== wanted.type) {
          throw new ORPCError('CONFLICT', {
            message: `The attribute ${wanted.code} exists as ${attribute.type}, not ${wanted.type}`
          });
        }
        const groupIds = groupsOf(attribute.id);
        if (!groupIds.includes(group.id)) {
          await tx.attributes.setAttributeGroups(workspace, attribute.id, [...groupIds, group.id]);
        }
        const added =
          wanted.type === 'select' ? missingOptions(attribute.config, wanted.config) : [];
        if (added.length > 0) {
          const config = {
            ...attribute.config,
            options: [...((attribute.config['options'] as Option[]) ?? []), ...added]
          };
          await tx.attributes.updateAttribute({ ...attribute, config, updated_at: now });
          await recordAudit(tx, context, [
            {
              kind: 'attribute',
              targetId: attribute.id,
              label: attribute.code,
              action: 'update',
              old: snapshot(attribute),
              new: snapshot({ ...attribute, config })
            }
          ]);
        }
      }
      result.push({
        feature_code: feature.feature_code,
        part: wanted.part,
        id: attribute.id,
        code: attribute.code,
        created
      });
    }
  }

  let family: FamilyDb | undefined = (
    await tx.entities.listFamilies(workspace, entityType.id)
  ).find(item => item.code === etimFamilyCode(input.classCode));
  if (!family) {
    family = {
      id: randomUUID(),
      workspace_id: workspace,
      entity_type_id: entityType.id,
      code: etimFamilyCode(input.classCode),
      label: `ETIM ${category.label}`.slice(0, 200),
      is_default: false,
      sort_order: await tx.entities.nextFamilySortOrder(workspace, entityType.id),
      created_at: now,
      updated_at: now
    };
    await tx.entities.createFamily(family);
    await tx.entities.setFamilyGroups(workspace, family.id, [group.id]);
    await recordAudit(tx, context, [
      {
        kind: 'family',
        targetId: family.id,
        label: family.code,
        action: 'create',
        new: snapshot(family, { group_ids: [group.id] })
      }
    ]);
  }
  // Attributes that existed can have more options or be in one more group
  await markReadinessStale(tx, workspace);
  return {
    class_code: input.classCode,
    group_id: group.id,
    family_id: family.id,
    attributes: result
  };
};

/**
 * Gives a record the family of the ETIM class it is classified in. Call within a transaction.
 */
export const applyEtimFamily = async (
  tx: DatabaseAdapter,
  context: AuditContext & { actor: string; changeSet?: ChangeSetHandle },
  entityId: string
) => {
  const workspace = context.workspaceId;
  const entity = await tx.entities.getEntity(workspace, entityId);
  if (!entity) throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  let classCode: string | null = null;
  for (const category of await tx.categories.listForEntity(workspace, entityId)) {
    if (category.external_id === null) continue;
    if ((await tx.categories.getTree(workspace, category.tree_code))?.source === 'etim') {
      classCode = category.external_id;
      break;
    }
  }
  if (classCode === null || !classCode.startsWith('EC')) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The record is not classified in an ETIM class'
    });
  }
  const family = (await tx.entities.listFamilies(workspace, entity.entity_type_id)).find(
    item => item.code === etimFamilyCode(classCode!)
  );
  if (!family) {
    throw new ORPCError('CONFLICT', {
      message: `The features of ${classCode} are not activated for this type of record`
    });
  }
  if (family.id === entity.family_id) {
    return { class_code: classCode, family_id: family.id, changed: false };
  }
  await requireFamilyChange(tx, entity, family.id);
  await saveEntityUpdate(tx, context, entity, {
    ...entity,
    family_id: family.id,
    updated_at: new Date()
  });
  return { class_code: classCode, family_id: family.id, changed: true };
};
