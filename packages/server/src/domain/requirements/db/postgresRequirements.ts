import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AssetRequirementDb,
  AssetRequirementKey,
  RequirementDb,
  RequirementKey,
  RequirementOwnerKind,
  RequirementsDatabase
} from './requirementsDatabase';

export class PostgresRequirementsDatabase
  extends PostgresDatabaseBase
  implements RequirementsDatabase
{
  async listRequirements(workspaceId: string) {
    return await this.sql<RequirementDb[]>`
      SELECT * FROM requirement WHERE workspace_id = ${workspaceId}
      ORDER BY owner_kind, owner_id, channel, attribute_id
    `.catch(normalizePostgresError);
  }

  async setRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: RequirementKey[]
  ) {
    await this.deleteRequirements(workspaceId, ownerKind, ownerId);
    for (const { channel, attribute_id } of requirements) {
      await this.sql`
        INSERT INTO requirement (workspace_id, owner_kind, owner_id, channel, attribute_id)
        VALUES (${workspaceId}, ${ownerKind}, ${ownerId}, ${channel}, ${attribute_id})
        ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }

  async deleteRequirements(workspaceId: string, ownerKind: RequirementOwnerKind, ownerId: string) {
    await this.sql`
      DELETE FROM requirement
      WHERE workspace_id = ${workspaceId} AND owner_kind = ${ownerKind} AND owner_id = ${ownerId}
    `.catch(normalizePostgresError);
  }

  async listAssetRequirements(workspaceId: string) {
    return await this.sql<AssetRequirementDb[]>`
      SELECT * FROM asset_requirement WHERE workspace_id = ${workspaceId}
      ORDER BY owner_kind, owner_id, channel, role_code, kind
    `.catch(normalizePostgresError);
  }

  async setAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: AssetRequirementKey[]
  ) {
    await this.deleteAssetRequirements(workspaceId, ownerKind, ownerId);
    for (const { channel, role_code, kind, min_count, blocking } of requirements) {
      await this.sql`
        INSERT INTO asset_requirement (
          workspace_id, owner_kind, owner_id, channel, role_code, kind, min_count, blocking
        )
        VALUES (
          ${workspaceId}, ${ownerKind}, ${ownerId}, ${channel}, ${role_code}, ${kind},
          ${min_count}, ${blocking}
        )
        ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }

  async deleteAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ) {
    await this.sql`
      DELETE FROM asset_requirement
      WHERE workspace_id = ${workspaceId} AND owner_kind = ${ownerKind} AND owner_id = ${ownerId}
    `.catch(normalizePostgresError);
  }
}
