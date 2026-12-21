import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { ChangePolicyDatabase, ChangePolicyDb } from './changePolicyDatabase';

export class SqliteChangePolicyDatabase extends SqliteDatabaseBase implements ChangePolicyDatabase {
  async getPolicy(workspaceId: string): Promise<ChangePolicyDb> {
    const column =
      <T extends string>(table: string, name: T) =>
      () =>
        this.all(
          `SELECT ${name} FROM ${table} WHERE workspace_id = ? ORDER BY ${name}`,
          [workspaceId],
          row => row[name] as string
        );
    return {
      role_ids: column('change_policy_role', 'role_id')(),
      user_ids: column('change_policy_user', 'user_id')(),
      attribute_group_ids: column('change_policy_attribute_group', 'group_id')()
    };
  }

  async setPolicy(workspaceId: string, policy: ChangePolicyDb) {
    const replace = (table: string, column: string, ids: string[]) => {
      this.run(`DELETE FROM ${table} WHERE workspace_id = ?`, [workspaceId]);
      for (const id of ids) {
        this.run(`INSERT INTO ${table} (workspace_id, ${column}) VALUES (?, ?)`, [workspaceId, id]);
      }
    };
    replace('change_policy_role', 'role_id', policy.role_ids);
    replace('change_policy_user', 'user_id', policy.user_ids);
    replace('change_policy_attribute_group', 'group_id', policy.attribute_group_ids);
  }
}
