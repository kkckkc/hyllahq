import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { WorkspaceDatabase, WorkspaceDb } from './workspaceDatabase';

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
}
