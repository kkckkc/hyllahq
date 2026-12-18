import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  DocumentRequirementDb,
  DocumentRequirementKey,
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

  async listDocumentRequirements(workspaceId: string) {
    return this.all<DocumentRequirementDb>(
      `SELECT * FROM document_requirement WHERE workspace_id = ?
       ORDER BY owner_kind, owner_id, channel, role_code`,
      [workspaceId],
      row => row as DocumentRequirementDb
    );
  }

  async setDocumentRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: DocumentRequirementKey[]
  ) {
    await this.deleteDocumentRequirements(workspaceId, ownerKind, ownerId);
    for (const { channel, role_code } of requirements) {
      this.run(
        `INSERT OR IGNORE INTO document_requirement
           (workspace_id, owner_kind, owner_id, channel, role_code)
         VALUES (?, ?, ?, ?, ?)`,
        [workspaceId, ownerKind, ownerId, channel, role_code]
      );
    }
  }

  async deleteDocumentRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ) {
    this.run(
      'DELETE FROM document_requirement WHERE workspace_id = ? AND owner_kind = ? AND owner_id = ?',
      [workspaceId, ownerKind, ownerId]
    );
  }
}
