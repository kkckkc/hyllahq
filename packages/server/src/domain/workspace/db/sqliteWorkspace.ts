import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { WorkspaceDatabase, WorkspaceDb } from './workspaceDatabase';

const mapWorkspace = (row: Record<string, unknown>): WorkspaceDb => ({
  id: row['id'] as string,
  name: row['name'] as string,
  created_at: new Date(row['created_at'] as string)
});

export class SqliteWorkspaceDatabase extends SqliteDatabaseBase implements WorkspaceDatabase {
  async listWorkspaces() {
    return this.all('SELECT * FROM workspace ORDER BY name, id', [], mapWorkspace);
  }

  async getWorkspace(id: string) {
    return this.get('SELECT * FROM workspace WHERE id = ?', [id], mapWorkspace);
  }
}
