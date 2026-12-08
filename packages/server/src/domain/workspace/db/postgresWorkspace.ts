import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { MemberRoleDb, WorkspaceDatabase, WorkspaceDb } from './workspaceDatabase';

export class PostgresWorkspaceDatabase extends PostgresDatabaseBase implements WorkspaceDatabase {
  async listWorkspaces() {
    return await this.sql<WorkspaceDb[]>`
      SELECT id, name, created_at FROM workspace ORDER BY name, id
    `.catch(normalizePostgresError);
  }

  async getWorkspace(id: string) {
    const rows = await this.sql<WorkspaceDb[]>`
      SELECT id, name, created_at FROM workspace WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listMemberRoles(workspaceId: string) {
    const rows = await this.sql<MemberRoleDb[]>`
      SELECT * FROM workspace_member_role WHERE workspace_id = ${workspaceId}
      ORDER BY created_at, user_id, role
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listUserRoles(userId: string) {
    const rows = await this.sql<MemberRoleDb[]>`
      SELECT * FROM workspace_member_role WHERE user_id = ${userId}
      ORDER BY workspace_id, role
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async setMemberRoles(workspaceId: string, userId: string, roles: string[], at: Date) {
    await this.sql`
      DELETE FROM workspace_member_role
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
        AND NOT (role = ANY(${roles}::text[]))
    `.catch(normalizePostgresError);
    for (const role of roles) {
      await this.sql`
        INSERT INTO workspace_member_role (workspace_id, user_id, role, created_at)
        VALUES (${workspaceId}, ${userId}, ${role}, ${at})
        ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }
}
