import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import type { AssetRoleDb } from '../assets/db/assetLinksDatabase';
import type { AssetRequirementKey } from '../requirements/db/requirementsDatabase';
import type { EntityTypeDb } from './db/entitiesDatabase';

const NOUNS = { image: 'an image', video: 'a video', document: 'a document' };

/** The asset roles records of a type accept, each with only the kinds they accept in it. */
export const rolesOfType = async (db: DatabaseAdapter, workspaceId: string, typeId: string) => {
  const [roles, type] = await Promise.all([
    db.assetLinks.listRoles(workspaceId),
    db.entities.getEntityType(workspaceId, typeId)
  ]);
  return type === null ? [] : narrowRoles(roles, type.asset_roles);
};

/** The asset roles a record accepts. Variants have the type of their root, so they follow it. */
export const rolesOfEntity = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  return entity === null ? [] : rolesOfType(db, workspaceId, entity.entity_type_id);
};

/** What is wrong with the roles given for a type, or null. */
export const typeRolesProblem = (
  allowed: TypeAssetRoles,
  roles: readonly AssetRoleDb[]
): string | null => {
  const byCode = new Map(roles.map(role => [role.code, role]));
  const seen = new Set<string>();
  for (const { role: code, kinds } of allowed) {
    const role = byCode.get(code);
    if (role === undefined) return `Asset role '${code}' not found`;
    if (seen.has(code)) return `Asset role '${code}' is listed more than once`;
    seen.add(code);
    const extra = kinds?.find(kind => !role.kinds.includes(kind));
    if (extra !== undefined) return `The role '${code}' does not take a ${extra}`;
  }
  return null;
};

/**
 * Stops requiring assets that a type does not take in the role, on the type and its families, as no
 * new link could meet the requirement, and requires one where the role holds one. `roles` are those
 * the type accepts from now on. Returns what was changed, for the user.
 */
export const dropUnmetRequirements = async (
  tx: DatabaseAdapter,
  type: Pick<EntityTypeDb, 'workspace_id' | 'id' | 'label'>,
  roles: readonly AssetRoleDb[]
): Promise<string[]> => {
  const workspace = type.workspace_id;
  const requirements = await tx.requirements.listAssetRequirements(workspace);
  if (requirements.length === 0) return [];
  const accepted = new Map(roles.map(role => [role.code, role]));
  const labels = new Map(
    (await tx.assetLinks.listRoles(workspace)).map(role => [role.code, role.label])
  );
  const owners = [
    { kind: 'entity_type' as const, id: type.id, label: type.label },
    ...(await tx.entities.listFamilies(workspace, type.id)).map(family => ({
      kind: 'family' as const,
      id: family.id,
      label: family.label
    }))
  ];
  const warnings = new Set<string>();
  for (const owner of owners) {
    let changed = false;
    const kept: AssetRequirementKey[] = [];
    for (const requirement of requirements) {
      if (requirement.owner_kind !== owner.kind || requirement.owner_id !== owner.id) continue;
      const { channel, role_code, kind, min_count, blocking } = requirement;
      const role = accepted.get(role_code);
      const label = labels.get(role_code) ?? role_code;
      if (!role?.kinds.includes(kind)) {
        changed = true;
        warnings.add(`'${owner.label}' no longer requires ${NOUNS[kind]} in the role '${label}'`);
        continue;
      }
      const lowered = role.single && min_count > 1;
      if (lowered) {
        changed = true;
        warnings.add(`'${owner.label}' now requires one asset in the role '${label}'`);
      }
      kept.push({ channel, role_code, kind, min_count: lowered ? 1 : min_count, blocking });
    }
    if (changed) {
      await tx.requirements.setAssetRequirements(workspace, owner.kind, owner.id, kept);
    }
  }
  return [...warnings];
};

/**
 * Takes a role, or the kinds it no longer takes, out of the types that name it. A type that is
 * left without a kind for the role no longer accepts the role. What types and families required of it
 * and can no longer get is dropped too; returns whether anything was. Run it in the transaction that
 * changes the role, after the change.
 */
export const pruneTypeRoles = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  workspace: string,
  role: Pick<AssetRoleDb, 'code' | 'kinds'>
) => {
  const roles = await tx.assetLinks.listRoles(workspace);
  let dropped = false;
  for (const type of await tx.entities.listEntityTypes(workspace)) {
    const asset_roles = type.asset_roles.flatMap(entry => {
      if (entry.role !== role.code) return [entry];
      if (entry.kinds === null) return role.kinds.length === 0 ? [] : [entry];
      const kinds = entry.kinds.filter(kind => role.kinds.includes(kind));
      return kinds.length === 0 ? [] : [{ ...entry, kinds }];
    });
    const warnings = await dropUnmetRequirements(tx, type, narrowRoles(roles, asset_roles));
    if (warnings.length > 0) dropped = true;
    if (isDeepStrictEqual(asset_roles, type.asset_roles)) continue;
    await tx.entities.updateEntityType({
      id: type.id,
      workspace_id: workspace,
      asset_roles,
      updated_at: new Date()
    });
    await recordAudit(tx, audit, [
      {
        kind: 'entity_type',
        targetId: type.id,
        label: type.code,
        action: 'update',
        old: snapshot(type),
        new: snapshot({ ...type, asset_roles })
      }
    ]);
  }
  return dropped;
};
