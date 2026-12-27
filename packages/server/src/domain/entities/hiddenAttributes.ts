import { RULES_APPLY_JOB_TYPE } from '@hyllahq/api-types/rulesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import { enqueueJob } from '../jobs/enqueueJob';
import { markQualityStale } from '../quality/markStale';
import { markReadinessStale } from '../readiness/markStale';
import { applyRulePayloadSchema } from '../rules/applyRulePayload';
import { familyMayMatch } from '../rules/ruleConditions';
import { familiesAskedFor } from '../rules/ruleFamilies';
import { unitsOfRule } from '../rules/ruleUnits';
import { rebuildAttributeProjections } from '../values/valueService';
import { familyHiddenAttributeIdsOf, hiddenAttributeIdsOf } from './attributeSets';
import type { EntityTypeDb, FamilyDb } from './db/entitiesDatabase';
import { primaryIdentifierOf } from './primaryIdentifier';
import { titleAttributeOf } from './titleAttribute';

/** What hides attributes: an entity type for all its records, or one of its families. */
export type HidingOwner = { entityType: EntityTypeDb; family?: FamilyDb };

const hiddenBy = (db: DatabaseAdapter, { entityType, family }: HidingOwner) =>
  family
    ? familyHiddenAttributeIdsOf(db, entityType.workspace_id, family.id)
    : hiddenAttributeIdsOf(db, entityType.workspace_id, entityType.id);

/** The attributes in the base groups, and in those of the family if it is one, hidden ones too. */
const groupedAttributeIds = async (db: DatabaseAdapter, { entityType, family }: HidingOwner) => {
  const workspace = entityType.workspace_id;
  const typeLinks = await db.entities.listEntityTypeGroups(workspace);
  const familyLinks = family ? await db.entities.listFamilyGroups(workspace) : [];
  const groups = new Set(
    [
      ...typeLinks.filter(link => link.owner_id === entityType.id),
      ...familyLinks.filter(link => link.owner_id === family?.id)
    ].map(link => link.group_id)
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
  { entityType, family }: HidingOwner,
  attributeIds: ReadonlySet<string>
) => {
  const workspace = entityType.workspace_id;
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
    (family ? [family] : await db.entities.listFamilies(workspace, entityType.id)).map(
      ({ id, label }) => [id, label]
    )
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

/** Has the rules for the records concerned that write or read one of the attributes run on its records again. */
const rerunRules = async (
  tx: DatabaseAdapter,
  { workspaceId, actor }: AuditContext,
  { entityType, family }: HidingOwner,
  attributeIds: ReadonlySet<string>
) => {
  const attributes = await tx.attributes.listAttributes(workspaceId, true);
  const rules = await tx.rules.listRules(workspaceId);
  const families = await familiesAskedFor(tx, workspaceId, rules);
  for (const rule of rules) {
    // A nightly or manual rule follows when it runs next
    if (rule.definition.runs !== 'on_change') continue;
    if (rule.status !== 'active' || rule.entity_type_id !== entityType.id) continue;
    if (family && !familyMayMatch(rule.definition.record_filter, family.id)) continue;
    const concerned = unitsOfRule(rule, attributes, families).some(({ target, inputs }) =>
      [target, ...inputs].some(({ attributeId }) => attributeIds.has(attributeId))
    );
    if (!concerned) continue;
    await enqueueJob(
      tx,
      { type: RULES_APPLY_JOB_TYPE, payloadSchema: applyRulePayloadSchema },
      { code: rule.code, remove: false },
      { workspaceId, ...(actor && { createdBy: actor }) }
    );
  }
};

const store = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  owner: HidingOwner,
  before: readonly string[],
  after: readonly string[]
) => {
  const { entityType, family } = owner;
  const workspace = entityType.workspace_id;
  const changed = new Set(before).symmetricDifference(new Set(after));
  if (changed.size === 0) return;
  if (family) await tx.entities.setFamilyHiddenAttributes(workspace, family.id, after);
  else await tx.entities.setHiddenAttributes(workspace, entityType.id, after);
  // The stored values became dormant, or active again
  await rebuildAttributeProjections(tx, workspace, [...changed], {
    entityTypeId: entityType.id,
    ...(family && { familyId: family.id })
  });
  await rerunRules(tx, audit, owner, changed);
  await markQualityStale(tx, workspace);
  await markReadinessStale(tx, workspace);
  const target = family ?? entityType;
  await recordAudit(tx, audit, [
    {
      kind: family ? 'family' : 'entity_type',
      targetId: target.id,
      label: target.code,
      action: 'update',
      old: snapshot(target, { hidden_attribute_ids: before }),
      new: snapshot(target, { hidden_attribute_ids: after })
    }
  ]);
};

/**
 * Replaces the hidden attributes of an entity type or family. Refuses to hide one that is still in
 * use, or that is not in one of its groups. Run in a transaction.
 */
export const saveHiddenAttributes = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  owner: HidingOwner,
  attributeIds: readonly string[]
) => {
  const before = await hiddenBy(tx, owner);
  const after = [...new Set(attributeIds)].sort();
  const added = new Set(after).difference(new Set(before));
  if (added.size > 0) {
    if (!added.isSubsetOf(await groupedAttributeIds(tx, owner))) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Only attributes in the attribute groups of the ${owner.family ? 'family' : 'entity type'} can be hidden`
      });
    }
    const problems = await usesOf(tx, owner, added);
    if (problems.length > 0) throw new ORPCError('CONFLICT', { message: problems.join('; ') });
  }
  await store(tx, audit, owner, before, after);
};

/** Forgets the hidden attributes that the groups, once changed, no longer have. */
export const pruneHiddenAttributes = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  owner: HidingOwner
) => {
  const before = await hiddenBy(tx, owner);
  if (before.length === 0) return;
  const grouped = await groupedAttributeIds(tx, owner);
  await store(
    tx,
    audit,
    owner,
    before,
    before.filter(id => grouped.has(id))
  );
};
