import { RULES_APPLY_JOB_TYPE } from '@hyllahq/api-types/rulesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import { enqueueJob } from '../jobs/enqueueJob';
import { markQualityStale } from '../quality/markStale';
import { markReadinessStale } from '../readiness/markStale';
import { applyRulePayloadSchema } from '../rules/rulesJob';
import { unitsOfRule } from '../rules/ruleUnits';
import { rebuildAttributeProjections } from '../values/valueService';
import { hiddenAttributeIdsOf } from './attributeSets';
import type { EntityTypeDb } from './db/entitiesDatabase';
import { primaryIdentifierOf } from './primaryIdentifier';
import { titleAttributeOf } from './titleAttribute';

/** The attributes in the base groups of an entity type, hidden ones too. */
const baseAttributeIds = async (db: DatabaseAdapter, workspace: string, entityTypeId: string) => {
  const groups = new Set(
    (await db.entities.listEntityTypeGroups(workspace))
      .filter(link => link.owner_id === entityTypeId)
      .map(link => link.group_id)
  );
  return new Set(
    (await db.attributes.listMemberships(workspace))
      .filter(membership => groups.has(membership.group_id))
      .map(membership => membership.attribute_id)
  );
};

/** What still needs the attributes, as a reason for each why it cannot be hidden. */
const usesOf = async (
  db: DatabaseAdapter,
  workspace: string,
  entityType: EntityTypeDb,
  attributeIds: ReadonlySet<string>
) => {
  const names = new Map(
    (await db.attributes.listAttributes(workspace, true)).map(({ id, code }) => [id, code])
  );
  const problems = new Set<string>();
  const refuse = (attributeId: string, reason: string) => {
    if (attributeIds.has(attributeId)) {
      problems.add(`Attribute '${names.get(attributeId)}' cannot be hidden: ${reason}`);
    }
  };

  const title = await titleAttributeOf(db, workspace, entityType.id);
  if (title !== null) refuse(title, 'it is the title attribute');
  const primary = await primaryIdentifierOf(db, workspace, entityType.id);
  if (primary?.kind === 'attribute') refuse(primary.attribute_id, 'it is the primary identifier');

  const families = new Map(
    (await db.entities.listFamilies(workspace, entityType.id)).map(({ id, label }) => [id, label])
  );
  for (const { owner_kind, owner_id, attribute_id } of await db.requirements.listRequirements(
    workspace
  )) {
    if (owner_kind === 'entity_type') {
      if (owner_id === entityType.id) refuse(attribute_id, 'the entity type requires it');
    } else if (families.has(owner_id)) {
      refuse(attribute_id, `the family '${families.get(owner_id)}' requires it`);
    }
  }
  for (const { family_id, levels } of await db.variants.listDefinitions(workspace)) {
    if (!families.has(family_id)) continue;
    for (const id of levels.flatMap(level => [...level.axes, ...level.attributes])) {
      refuse(id, `the variant levels of the family '${families.get(family_id)}' use it`);
    }
  }
  return [...problems];
};

/** Has the rules of the type that write or read one of the attributes run on its records again. */
const rerunRules = async (
  tx: DatabaseAdapter,
  { workspaceId, actor }: AuditContext,
  entityTypeId: string,
  attributeIds: ReadonlySet<string>
) => {
  const attributes = await tx.attributes.listAttributes(workspaceId, true);
  for (const rule of await tx.rules.listRules(workspaceId)) {
    if (!rule.enabled || rule.entity_type_id !== entityTypeId) continue;
    const concerned = unitsOfRule(rule, attributes).some(({ target, inputs }) =>
      [target, ...inputs].some(({ attributeId }) => attributeIds.has(attributeId))
    );
    if (!concerned) continue;
    await enqueueJob(
      tx,
      { type: RULES_APPLY_JOB_TYPE, payloadSchema: applyRulePayloadSchema },
      { code: rule.code },
      { workspaceId, ...(actor && { createdBy: actor }) }
    );
  }
};

const store = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  entityType: EntityTypeDb,
  before: readonly string[],
  after: readonly string[]
) => {
  const workspace = entityType.workspace_id;
  const changed = new Set(before).symmetricDifference(new Set(after));
  if (changed.size === 0) return;
  await tx.entities.setHiddenAttributes(workspace, entityType.id, after);
  // The stored values became dormant, or active again
  await rebuildAttributeProjections(tx, workspace, [...changed], entityType.id);
  await rerunRules(tx, audit, entityType.id, changed);
  await markQualityStale(tx, workspace);
  await markReadinessStale(tx, workspace);
  await recordAudit(tx, audit, [
    {
      kind: 'entity_type',
      targetId: entityType.id,
      label: entityType.code,
      action: 'update',
      old: snapshot(entityType, { hidden_attribute_ids: before }),
      new: snapshot(entityType, { hidden_attribute_ids: after })
    }
  ]);
};

/**
 * Replaces the hidden attributes of an entity type. Refuses to hide one that is still in use, or
 * that is not in a base group of the type. Run in a transaction.
 */
export const saveHiddenAttributes = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  entityType: EntityTypeDb,
  attributeIds: readonly string[]
) => {
  const workspace = entityType.workspace_id;
  const before = await hiddenAttributeIdsOf(tx, workspace, entityType.id);
  const after = [...new Set(attributeIds)].sort();
  const added = new Set(after).difference(new Set(before));
  if (added.size > 0) {
    if (!added.isSubsetOf(await baseAttributeIds(tx, workspace, entityType.id))) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'Only attributes in the attribute groups of the entity type can be hidden'
      });
    }
    const problems = await usesOf(tx, workspace, entityType, added);
    if (problems.length > 0) throw new ORPCError('CONFLICT', { message: problems.join('; ') });
  }
  await store(tx, audit, entityType, before, after);
};

/** Forgets the hidden attributes that the base groups, once changed, no longer have. */
export const pruneHiddenAttributes = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  entityType: EntityTypeDb
) => {
  const workspace = entityType.workspace_id;
  const before = await hiddenAttributeIdsOf(tx, workspace, entityType.id);
  if (before.length === 0) return;
  const base = await baseAttributeIds(tx, workspace, entityType.id);
  await store(
    tx,
    audit,
    entityType,
    before,
    before.filter(id => base.has(id))
  );
};
