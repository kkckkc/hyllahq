import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { MemberRoleDb, WorkspaceDatabase, WorkspaceDb } from './workspaceDatabase';

const mapWorkspace = (row: Record<string, unknown>): WorkspaceDb => ({
  id: row['id'] as string,
  name: row['name'] as string,
  created_at: new Date(row['created_at'] as string)
});

const mapRole = (row: Record<string, unknown>): MemberRoleDb => ({
  workspace_id: row['workspace_id'] as string,
  user_id: row['user_id'] as string,
  role: row['role'] as string,
  created_at: new Date(row['created_at'] as string)
});

export class SqliteWorkspaceDatabase extends SqliteDatabaseBase implements WorkspaceDatabase {
  async listWorkspaces() {
    return this.all('SELECT * FROM workspace ORDER BY name, id', [], mapWorkspace);
  }

  async getWorkspace(id: string) {
    return this.get('SELECT * FROM workspace WHERE id = ?', [id], mapWorkspace);
  }

  async listMemberRoles(workspaceId: string) {
    return this.all(
      'SELECT * FROM workspace_member_role WHERE workspace_id = ? ORDER BY created_at, user_id, role',
      [workspaceId],
      mapRole
    );
  }

  async listUserRoles(userId: string) {
    return this.all(
      'SELECT * FROM workspace_member_role WHERE user_id = ? ORDER BY workspace_id, role',
      [userId],
      mapRole
    );
  }

  async setMemberRoles(workspaceId: string, userId: string, roles: string[], at: Date) {
    this.run(
      `DELETE FROM workspace_member_role
       WHERE workspace_id = ? AND user_id = ? AND role NOT IN (SELECT value FROM json_each(?))`,
      [workspaceId, userId, JSON.stringify(roles)]
    );
    for (const role of roles) {
      this.run(
        `INSERT INTO workspace_member_role (workspace_id, user_id, role, created_at)
         VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [workspaceId, userId, role, at.toISOString()]
      );
    }
  }
}
