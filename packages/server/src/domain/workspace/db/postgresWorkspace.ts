import type { SetupStep, SetupStatus } from '@hyllahq/api-types/workspacesContract';
import { randomUUID } from 'node:crypto';
import { DatabaseError } from '../../../db/databaseError';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  GrantDb,
  GrantInput,
  NewWorkspace,
  RoleChanges,
  RoleDb,
  WorkspaceChanges,
  WorkspaceDatabase,
  WorkspaceDb
} from './workspaceDatabase';

type GrantRow = Omit<GrantDb, 'capabilities' | 'catalogs' | 'locales' | 'attribute_groups'> & {
  capabilities: string[];
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
};

type RoleRow = Omit<RoleDb, 'member_count' | 'capabilities'> & {
  capabilities: string[];
  member_count: string | number;
};

const mapRole = (row: RoleRow): RoleDb => ({
  ...row,
  capabilities: [...row.capabilities].sort(),
  // COUNT comes back as a bigint string
  member_count: Number(row.member_count)
});

const mapGrant = (row: GrantRow): GrantDb => ({
  ...row,
  capabilities: [...row.capabilities].sort(),
  catalogs: [...row.catalogs].sort(),
  locales: [...row.locales].sort(),
  attribute_groups: [...row.attribute_groups].sort()
});

export class PostgresWorkspaceDatabase extends PostgresDatabaseBase implements WorkspaceDatabase {
  async listWorkspaces() {
    return await this.sql<WorkspaceDb[]>`
      SELECT id, name, created_at, environment, avatar_colour FROM workspace ORDER BY name, id
    `.catch(normalizePostgresError);
  }

  async getWorkspace(id: string) {
    const rows = await this.sql<WorkspaceDb[]>`
      SELECT id, name, created_at, environment, avatar_colour FROM workspace WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createWorkspace(workspace: NewWorkspace) {
    await this.sql`
      INSERT INTO workspace (id, name, created_at, environment, avatar_colour)
      VALUES (${workspace.id}, ${workspace.name}, ${workspace.created_at},
        ${workspace.environment ?? null}, ${workspace.avatar_colour ?? null})
    `.catch(normalizePostgresError);
  }

  async updateWorkspace(id: string, changes: WorkspaceChanges) {
    const current = await this.getWorkspace(id);
    if (current === null) return false;
    await this.sql`
      UPDATE workspace SET
        environment = ${changes.environment === undefined ? current.environment : changes.environment},
        avatar_colour = ${changes.avatar_colour === undefined ? current.avatar_colour : changes.avatar_colour}
      WHERE id = ${id}
    `.catch(normalizePostgresError);
    return true;
  }

  async listSetupSteps(workspaceId: string) {
    return await this.sql<{ step: SetupStep; status: SetupStatus }[]>`
      SELECT step, status FROM workspace_setup_step WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
  }

  async setSetupStep(workspaceId: string, step: SetupStep, status: SetupStatus) {
    await this.sql`
      INSERT INTO workspace_setup_step (workspace_id, step, status)
      VALUES (${workspaceId}, ${step}, ${status})
      ON CONFLICT (workspace_id, step) DO UPDATE SET status = excluded.status
    `.catch(normalizePostgresError);
  }

  async listRoles(workspaceId: string) {
    const rows = await this.sql<RoleRow[]>`
      SELECT r.id, r.workspace_id, r.label, r.description, r.is_system, r.created_at,
        ARRAY(SELECT rc.capability FROM role_capability rc WHERE rc.role_id = r.id) AS capabilities,
        (SELECT COUNT(*) FROM member_grant g
          WHERE g.role_id = r.id AND g.workspace_id = ${workspaceId}) AS member_count
      FROM role r
      WHERE r.workspace_id IS NULL OR r.workspace_id = ${workspaceId}
      ORDER BY r.is_system DESC, lower(r.label)
    `.catch(normalizePostgresError);
    return rows.map(mapRole);
  }

  async getRole(workspaceId: string, id: string) {
    const rows = await this.sql<RoleRow[]>`
      SELECT r.id, r.workspace_id, r.label, r.description, r.is_system, r.created_at,
        ARRAY(SELECT rc.capability FROM role_capability rc WHERE rc.role_id = r.id) AS capabilities,
        (SELECT COUNT(*) FROM member_grant g
          WHERE g.role_id = r.id AND g.workspace_id = ${workspaceId}) AS member_count
      FROM role r
      WHERE (r.workspace_id IS NULL OR r.workspace_id = ${workspaceId}) AND r.id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapRole(rows[0]) : null;
  }

  async createRole(role: RoleDb) {
    await this.sql`
      INSERT INTO role (id, workspace_id, label, description, is_system, created_at)
      VALUES (${role.id}, ${role.workspace_id}, ${role.label}, ${role.description},
        ${role.is_system}, ${role.created_at})
    `.catch(normalizePostgresError);
    await this.setRoleCapabilities(role.id, role.capabilities);
  }

  async updateRole(workspaceId: string, id: string, changes: RoleChanges) {
    const result = await this.sql`
      UPDATE role SET label = ${changes.label}, description = ${changes.description}
      WHERE id = ${id} AND workspace_id = ${workspaceId} AND NOT is_system
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.setRoleCapabilities(id, changes.capabilities);
    return true;
  }

  async deleteRole(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM role WHERE id = ${id} AND workspace_id = ${workspaceId} AND NOT is_system
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  private async setRoleCapabilities(roleId: string, capabilities: string[]) {
    await this.sql`DELETE FROM role_capability WHERE role_id = ${roleId}`.catch(
      normalizePostgresError
    );
    for (const capability of new Set(capabilities)) {
      await this.sql`
        INSERT INTO role_capability (role_id, capability) VALUES (${roleId}, ${capability})
      `.catch(normalizePostgresError);
    }
  }

  async listMemberGrants(workspaceId: string) {
    const rows = await this.sql<GrantRow[]>`
      SELECT g.id, g.workspace_id, g.user_id, g.role_id, g.created_at,
        ARRAY(SELECT rc.capability FROM role_capability rc WHERE rc.role_id = g.role_id) AS capabilities,
        ARRAY(SELECT c.catalog_code FROM member_grant_catalog c WHERE c.grant_id = g.id) AS catalogs,
        ARRAY(SELECT l.locale_code FROM member_grant_locale l WHERE l.grant_id = g.id) AS locales,
        ARRAY(SELECT a.group_id FROM member_grant_attribute_group a WHERE a.grant_id = g.id) AS attribute_groups
      FROM member_grant g WHERE g.workspace_id = ${workspaceId}
      ORDER BY g.created_at, g.user_id, g.role_id
    `.catch(normalizePostgresError);
    return rows.map(mapGrant);
  }

  async listUserGrants(userId: string, workspaceId?: string) {
    const rows = await this.sql<GrantRow[]>`
      SELECT g.id, g.workspace_id, g.user_id, g.role_id, g.created_at,
        ARRAY(SELECT rc.capability FROM role_capability rc WHERE rc.role_id = g.role_id) AS capabilities,
        ARRAY(SELECT c.catalog_code FROM member_grant_catalog c WHERE c.grant_id = g.id) AS catalogs,
        ARRAY(SELECT l.locale_code FROM member_grant_locale l WHERE l.grant_id = g.id) AS locales,
        ARRAY(SELECT a.group_id FROM member_grant_attribute_group a WHERE a.grant_id = g.id) AS attribute_groups
      FROM member_grant g
      WHERE g.user_id = ${userId}
        AND (${workspaceId ?? null}::text IS NULL OR g.workspace_id = ${workspaceId ?? null})
      ORDER BY g.workspace_id, g.role_id
    `.catch(normalizePostgresError);
    return rows.map(mapGrant);
  }

  async setMemberGrants(workspaceId: string, userId: string, grants: GrantInput[], at: Date) {
    await this.sql`
      DELETE FROM member_grant
      WHERE workspace_id = ${workspaceId} AND user_id = ${userId}
        AND NOT (role_id = ANY(${grants.map(grant => grant.role_id)}::text[]))
    `.catch(normalizePostgresError);
    for (const grant of grants) {
      const existing = await this.sql<{ id: string }[]>`
        SELECT id FROM member_grant
        WHERE workspace_id = ${workspaceId} AND user_id = ${userId} AND role_id = ${grant.role_id}
      `.catch(normalizePostgresError);
      let id = existing[0]?.id;
      if (id === undefined) {
        id = randomUUID();
        const inserted = await this.sql`
          INSERT INTO member_grant (id, workspace_id, user_id, role_id, created_at)
          SELECT ${id}, ${workspaceId}, ${userId}, r.id, ${at} FROM role r
          WHERE r.id = ${grant.role_id} AND (r.workspace_id IS NULL OR r.workspace_id = ${workspaceId})
        `.catch(normalizePostgresError);
        if (inserted.count !== 1) throw new DatabaseError('foreign', 'Unknown role');
      }
      await this.sql`DELETE FROM member_grant_catalog WHERE grant_id = ${id}`.catch(
        normalizePostgresError
      );
      for (const code of new Set(grant.catalogs)) {
        await this.sql`
          INSERT INTO member_grant_catalog (grant_id, workspace_id, catalog_code)
          VALUES (${id}, ${workspaceId}, ${code})
        `.catch(normalizePostgresError);
      }
      await this.sql`DELETE FROM member_grant_locale WHERE grant_id = ${id}`.catch(
        normalizePostgresError
      );
      for (const code of new Set(grant.locales)) {
        await this.sql`
          INSERT INTO member_grant_locale (grant_id, workspace_id, locale_code)
          VALUES (${id}, ${workspaceId}, ${code})
        `.catch(normalizePostgresError);
      }
      await this.sql`DELETE FROM member_grant_attribute_group WHERE grant_id = ${id}`.catch(
        normalizePostgresError
      );
      for (const groupId of new Set(grant.attribute_groups)) {
        await this.sql`
          INSERT INTO member_grant_attribute_group (grant_id, workspace_id, group_id)
          VALUES (${id}, ${workspaceId}, ${groupId})
        `.catch(normalizePostgresError);
      }
    }
  }

  async setMemberRoles(workspaceId: string, userId: string, roleIds: string[], at: Date) {
    await this.setMemberGrants(
      workspaceId,
      userId,
      roleIds.map(role_id => ({
        role_id,
        catalogs: [],
        locales: [],
        attribute_groups: []
      })),
      at
    );
  }
}
