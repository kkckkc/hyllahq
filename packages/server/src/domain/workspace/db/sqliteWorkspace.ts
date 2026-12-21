import type { SetupStep, SetupStatus } from '@hyllahq/api-types/workspacesContract';
import { randomUUID } from 'node:crypto';
import { DatabaseError } from '../../../db/databaseError';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const mapWorkspace = (row: Record<string, unknown>): WorkspaceDb => ({
  id: row['id'] as string,
  name: row['name'] as string,
  created_at: new Date(row['created_at'] as string),
  environment: row['environment'] as WorkspaceDb['environment'],
  avatar_colour: row['avatar_colour'] as WorkspaceDb['avatar_colour']
});

const sorted = (json: unknown) => (JSON.parse(json as string) as string[]).sort();

const mapGrant = (row: Record<string, unknown>): GrantDb => ({
  id: row['id'] as string,
  workspace_id: row['workspace_id'] as string,
  user_id: row['user_id'] as string,
  role_id: row['role_id'] as string,
  capabilities: sorted(row['capabilities']),
  catalogs: sorted(row['catalogs']),
  locales: sorted(row['locales']),
  attribute_groups: sorted(row['attribute_groups']),
  created_at: new Date(row['created_at'] as string)
});

const mapRole = (row: Record<string, unknown>): RoleDb => ({
  id: row['id'] as string,
  workspace_id: row['workspace_id'] as string | null,
  label: row['label'] as string,
  description: row['description'] as string,
  is_system: row['is_system'] === 1,
  capabilities: sorted(row['capabilities']),
  member_count: row['member_count'] as number,
  created_at: new Date(row['created_at'] as string)
});

const ROLES = `
  SELECT r.id, r.workspace_id, r.label, r.description, r.is_system, r.created_at,
    (SELECT json_group_array(rc.capability) FROM role_capability rc
      WHERE rc.role_id = r.id) AS capabilities,
    (SELECT COUNT(*) FROM member_grant g
      WHERE g.role_id = r.id AND g.workspace_id = ?) AS member_count
  FROM role r
  WHERE (r.workspace_id IS NULL OR r.workspace_id = ?)`;

const GRANTS = `
  SELECT g.id, g.workspace_id, g.user_id, g.role_id, g.created_at,
    (SELECT json_group_array(rc.capability) FROM role_capability rc
      WHERE rc.role_id = g.role_id) AS capabilities,
    (SELECT json_group_array(c.catalog_code) FROM member_grant_catalog c
      WHERE c.grant_id = g.id) AS catalogs,
    (SELECT json_group_array(l.locale_code) FROM member_grant_locale l
      WHERE l.grant_id = g.id) AS locales,
    (SELECT json_group_array(a.group_id) FROM member_grant_attribute_group a
      WHERE a.grant_id = g.id) AS attribute_groups
  FROM member_grant g`;

export class SqliteWorkspaceDatabase extends SqliteDatabaseBase implements WorkspaceDatabase {
  async listWorkspaces() {
    return this.all('SELECT * FROM workspace ORDER BY name, id', [], mapWorkspace);
  }

  async getWorkspace(id: string) {
    return this.get('SELECT * FROM workspace WHERE id = ?', [id], mapWorkspace);
  }

  async createWorkspace(workspace: NewWorkspace) {
    this.run(
      'INSERT INTO workspace (id, name, created_at, environment, avatar_colour) VALUES (?, ?, ?, ?, ?)',
      [
        workspace.id,
        workspace.name,
        workspace.created_at.toISOString(),
        workspace.environment ?? null,
        workspace.avatar_colour ?? null
      ]
    );
  }

  async updateWorkspace(id: string, changes: WorkspaceChanges) {
    const current = await this.getWorkspace(id);
    if (current === null) return false;
    this.run('UPDATE workspace SET environment = ?, avatar_colour = ? WHERE id = ?', [
      changes.environment === undefined ? current.environment : changes.environment,
      changes.avatar_colour === undefined ? current.avatar_colour : changes.avatar_colour,
      id
    ]);
    return true;
  }

  async listSetupSteps(workspaceId: string) {
    return this.all(
      'SELECT step, status FROM workspace_setup_step WHERE workspace_id = ?',
      [workspaceId],
      row => ({ step: row['step'] as SetupStep, status: row['status'] as SetupStatus })
    );
  }

  async setSetupStep(workspaceId: string, step: SetupStep, status: SetupStatus) {
    this.run(
      `INSERT INTO workspace_setup_step (workspace_id, step, status) VALUES (?, ?, ?)
       ON CONFLICT (workspace_id, step) DO UPDATE SET status = excluded.status`,
      [workspaceId, step, status]
    );
  }

  async listRoles(workspaceId: string) {
    return this.all(
      `${ROLES} ORDER BY r.is_system DESC, lower(r.label)`,
      [workspaceId, workspaceId],
      mapRole
    );
  }

  async getRole(workspaceId: string, id: string) {
    return this.get(`${ROLES} AND r.id = ?`, [workspaceId, workspaceId, id], mapRole);
  }

  async createRole(role: RoleDb) {
    this.run(
      `INSERT INTO role (id, workspace_id, label, description, is_system, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        role.id,
        role.workspace_id,
        role.label,
        role.description,
        role.is_system ? 1 : 0,
        role.created_at.toISOString()
      ]
    );
    this.setRoleCapabilities(role.id, role.capabilities);
  }

  async updateRole(workspaceId: string, id: string, changes: RoleChanges) {
    const result = this.run(
      `UPDATE role SET label = ?, description = ?
       WHERE id = ? AND workspace_id = ? AND is_system = 0`,
      [changes.label, changes.description, id, workspaceId]
    );
    if (result.changes !== 1) return false;
    this.setRoleCapabilities(id, changes.capabilities);
    return true;
  }

  async deleteRole(workspaceId: string, id: string) {
    const result = this.run(
      'DELETE FROM role WHERE id = ? AND workspace_id = ? AND is_system = 0',
      [id, workspaceId]
    );
    return result.changes === 1;
  }

  private setRoleCapabilities(roleId: string, capabilities: string[]) {
    this.run('DELETE FROM role_capability WHERE role_id = ?', [roleId]);
    for (const capability of new Set(capabilities)) {
      this.run('INSERT INTO role_capability (role_id, capability) VALUES (?, ?)', [
        roleId,
        capability
      ]);
    }
  }

  async listMemberGrants(workspaceId: string) {
    return this.all(
      `${GRANTS} WHERE g.workspace_id = ? ORDER BY g.created_at, g.user_id, g.role_id`,
      [workspaceId],
      mapGrant
    );
  }

  async listUserGrants(userId: string, workspaceId?: string) {
    return this.all(
      `${GRANTS} WHERE g.user_id = ? AND (? IS NULL OR g.workspace_id = ?)
       ORDER BY g.workspace_id, g.role_id`,
      [userId, workspaceId ?? null, workspaceId ?? null],
      mapGrant
    );
  }

  async setMemberGrants(workspaceId: string, userId: string, grants: GrantInput[], at: Date) {
    this.run(
      `DELETE FROM member_grant
       WHERE workspace_id = ? AND user_id = ? AND role_id NOT IN (SELECT value FROM json_each(?))`,
      [workspaceId, userId, JSON.stringify(grants.map(grant => grant.role_id))]
    );
    for (const grant of grants) {
      let id = this.get<{ id: string }>(
        'SELECT id FROM member_grant WHERE workspace_id = ? AND user_id = ? AND role_id = ?',
        [workspaceId, userId, grant.role_id]
      )?.id;
      if (id === undefined) {
        id = randomUUID();
        const inserted = this.run(
          `INSERT INTO member_grant (id, workspace_id, user_id, role_id, created_at)
           SELECT ?, ?, ?, r.id, ? FROM role r
           WHERE r.id = ? AND (r.workspace_id IS NULL OR r.workspace_id = ?)`,
          [id, workspaceId, userId, at.toISOString(), grant.role_id, workspaceId]
        );
        if (inserted.changes !== 1) throw new DatabaseError('foreign', 'Unknown role');
      }
      this.run('DELETE FROM member_grant_catalog WHERE grant_id = ?', [id]);
      for (const code of new Set(grant.catalogs)) {
        this.run(
          `INSERT INTO member_grant_catalog (grant_id, workspace_id, catalog_code)
           VALUES (?, ?, ?)`,
          [id, workspaceId, code]
        );
      }
      this.run('DELETE FROM member_grant_locale WHERE grant_id = ?', [id]);
      for (const code of new Set(grant.locales)) {
        this.run(
          `INSERT INTO member_grant_locale (grant_id, workspace_id, locale_code)
           VALUES (?, ?, ?)`,
          [id, workspaceId, code]
        );
      }
      this.run('DELETE FROM member_grant_attribute_group WHERE grant_id = ?', [id]);
      for (const groupId of new Set(grant.attribute_groups)) {
        this.run(
          `INSERT INTO member_grant_attribute_group (grant_id, workspace_id, group_id)
           VALUES (?, ?, ?)`,
          [id, workspaceId, groupId]
        );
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
