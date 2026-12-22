import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import type { AssetRoleDb } from '../assets/db/assetLinksDatabase';
import type { EntityTypeDb } from './db/entitiesDatabase';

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
  for (const { role: code, kinds } of allowed ?? []) {
    const role = byCode.get(code);
    if (role === undefined) return `Asset role '${code}' not found`;
    if (seen.has(code)) return `Asset role '${code}' is listed more than once`;
    seen.add(code);
    const extra = kinds?.find(kind => !role.kinds.includes(kind));
    if (extra !== undefined) return `The role '${code}' does not take a ${extra}`;
  }
  return null;
};

const documentRolesOf = (roles: readonly AssetRoleDb[], allowed: TypeAssetRoles) =>
  new Set(
    narrowRoles(roles, allowed).flatMap(role => (role.kinds.includes('document') ? role.code : []))
  );

/**
 * Stops requiring documents in roles that a type has stopped taking them in, on the type and its
 * families, as no new link could meet the requirement. Returns what was dropped, for the user.
 */
export const dropUnmetDocuments = async (
  tx: DatabaseAdapter,
  before: EntityTypeDb,
  after: TypeAssetRoles
): Promise<string[]> => {
  const workspace = before.workspace_id;
  const roles = await tx.assetLinks.listRoles(workspace);
  const taken = documentRolesOf(roles, after);
  const lost = new Set(
    [...documentRolesOf(roles, before.asset_roles)].filter(code => !taken.has(code))
  );
  if (lost.size === 0) return [];
  const requirements = await tx.requirements.listDocumentRequirements(workspace);
  const owners = [
    { kind: 'entity_type' as const, id: before.id, label: before.label },
    ...(await tx.entities.listFamilies(workspace, before.id)).map(family => ({
      kind: 'family' as const,
      id: family.id,
      label: family.label
    }))
  ];
  const warnings: string[] = [];
  for (const owner of owners) {
    const own = requirements.filter(r => r.owner_kind === owner.kind && r.owner_id === owner.id);
    const kept = own.filter(r => !lost.has(r.role_code));
    if (kept.length === own.length) continue;
    await tx.requirements.setDocumentRequirements(
      workspace,
      owner.kind,
      owner.id,
      kept.map(({ channel, role_code }) => ({ channel, role_code }))
    );
    for (const code of new Set(own.map(r => r.role_code).filter(role => lost.has(role)))) {
      const label = roles.find(role => role.code === code)?.label ?? code;
      warnings.push(`'${owner.label}' no longer requires a document in the role '${label}'`);
    }
  }
  return warnings;
};

/**
 * Takes a role, or the kinds it no longer takes, out of the types that name it. A type that is
 * left without a kind for the role no longer accepts the role. Run it in the transaction that
 * changes the role.
 */
export const pruneTypeRoles = async (
  tx: DatabaseAdapter,
  audit: AuditContext,
  workspace: string,
  role: Pick<AssetRoleDb, 'code' | 'kinds'>
) => {
  for (const type of await tx.entities.listEntityTypes(workspace)) {
    if (type.asset_roles === null) continue;
    const asset_roles = type.asset_roles.flatMap(entry => {
      if (entry.role !== role.code) return [entry];
      if (entry.kinds === null) return role.kinds.length === 0 ? [] : [entry];
      const kinds = entry.kinds.filter(kind => role.kinds.includes(kind));
      return kinds.length === 0 ? [] : [{ ...entry, kinds }];
    });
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
};
