import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { ChangePolicyDatabase, ChangePolicyDb } from './changePolicyDatabase';

export class PostgresChangePolicyDatabase
  extends PostgresDatabaseBase
  implements ChangePolicyDatabase
{
  async getPolicy(workspaceId: string): Promise<ChangePolicyDb> {
    const [roles, users, groups] = await Promise.all([
      this.sql<{ id: string }[]>`
        SELECT role_id AS id FROM change_policy_role
        WHERE workspace_id = ${workspaceId} ORDER BY role_id COLLATE "C"
      `,
      this.sql<{ id: string }[]>`
        SELECT user_id AS id FROM change_policy_user
        WHERE workspace_id = ${workspaceId} ORDER BY user_id COLLATE "C"
      `,
      this.sql<{ id: string }[]>`
        SELECT group_id AS id FROM change_policy_attribute_group
        WHERE workspace_id = ${workspaceId} ORDER BY group_id COLLATE "C"
      `
    ]).catch(normalizePostgresError);
    return {
      role_ids: roles.map(row => row.id),
      user_ids: users.map(row => row.id),
      attribute_group_ids: groups.map(row => row.id)
    };
  }

  async setPolicy(workspaceId: string, policy: ChangePolicyDb) {
    await this.sql`DELETE FROM change_policy_role WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
    await this.sql`DELETE FROM change_policy_user WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
    await this
      .sql`DELETE FROM change_policy_attribute_group WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
    for (const id of policy.role_ids) {
      await this.sql`
        INSERT INTO change_policy_role (workspace_id, role_id) VALUES (${workspaceId}, ${id})
      `.catch(normalizePostgresError);
    }
    for (const id of policy.user_ids) {
      await this.sql`
        INSERT INTO change_policy_user (workspace_id, user_id) VALUES (${workspaceId}, ${id})
      `.catch(normalizePostgresError);
    }
    for (const id of policy.attribute_group_ids) {
      await this.sql`
        INSERT INTO change_policy_attribute_group (workspace_id, group_id)
        VALUES (${workspaceId}, ${id})
      `.catch(normalizePostgresError);
    }
  }
}
