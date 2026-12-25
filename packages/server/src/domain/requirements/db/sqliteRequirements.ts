import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AssetRequirementDb,
  AssetRequirementKey,
  RequirementDb,
  RequirementKey,
  RequirementOwnerKind,
  RequirementsDatabase
} from './requirementsDatabase';

export class SqliteRequirementsDatabase extends SqliteDatabaseBase implements RequirementsDatabase {
  async listRequirements(workspaceId: string) {
    return this.all<RequirementDb>(
      `SELECT * FROM requirement WHERE workspace_id = ?
       ORDER BY owner_kind, owner_id, channel, attribute_id`,
      [workspaceId],
      row => row as RequirementDb
    );
  }

  async setRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: RequirementKey[]
  ) {
    await this.deleteRequirements(workspaceId, ownerKind, ownerId);
    for (const { channel, attribute_id } of requirements) {
      this.run(
        `INSERT OR IGNORE INTO requirement
           (workspace_id, owner_kind, owner_id, channel, attribute_id)
         VALUES (?, ?, ?, ?, ?)`,
        [workspaceId, ownerKind, ownerId, channel, attribute_id]
      );
    }
  }

  async deleteRequirements(workspaceId: string, ownerKind: RequirementOwnerKind, ownerId: string) {
    this.run('DELETE FROM requirement WHERE workspace_id = ? AND owner_kind = ? AND owner_id = ?', [
      workspaceId,
      ownerKind,
      ownerId
    ]);
  }

  async listAssetRequirements(workspaceId: string) {
    return this.all<AssetRequirementDb>(
      `SELECT * FROM asset_requirement WHERE workspace_id = ?
       ORDER BY owner_kind, owner_id, channel, role_code, kind`,
      [workspaceId],
      row => ({ ...(row as AssetRequirementDb), blocking: Boolean(row['blocking']) })
    );
  }

  async setAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: AssetRequirementKey[]
  ) {
    await this.deleteAssetRequirements(workspaceId, ownerKind, ownerId);
    for (const { channel, role_code, kind, min_count, blocking } of requirements) {
      this.run(
        `INSERT OR IGNORE INTO asset_requirement
           (workspace_id, owner_kind, owner_id, channel, role_code, kind, min_count, blocking)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [workspaceId, ownerKind, ownerId, channel, role_code, kind, min_count, blocking ? 1 : 0]
      );
    }
  }

  async deleteAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ) {
    this.run(
      'DELETE FROM asset_requirement WHERE workspace_id = ? AND owner_kind = ? AND owner_id = ?',
      [workspaceId, ownerKind, ownerId]
    );
  }
}
