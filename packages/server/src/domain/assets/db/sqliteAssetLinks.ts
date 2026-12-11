import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AssetHiddenDb,
  AssetLinkDb,
  AssetLinksDatabase,
  AssetRoleDb
} from './assetLinksDatabase';

const mapRole = (row: Record<string, unknown>): AssetRoleDb => ({
  ...(row as unknown as AssetRoleDb),
  kinds: JSON.parse(row['kinds'] as string),
  single: row['single'] === 1,
  created_at: new Date(row['created_at'] as string)
});

const mapLink = (row: Record<string, unknown>): AssetLinkDb => ({
  ...(row as unknown as AssetLinkDb),
  created_at: new Date(row['created_at'] as string)
});

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

export class SqliteAssetLinksDatabase extends SqliteDatabaseBase implements AssetLinksDatabase {
  async listRoles(workspaceId: string) {
    return this.all(
      'SELECT * FROM asset_role WHERE workspace_id = ? ORDER BY sort_order, code',
      [workspaceId],
      mapRole
    );
  }

  async getRole(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM asset_role WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapRole
    );
  }

  async createRole(role: AssetRoleDb) {
    this.run(
      `INSERT INTO asset_role (workspace_id, code, label, kinds, single, demote_to, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        role.workspace_id,
        role.code,
        role.label,
        JSON.stringify(role.kinds),
        role.single ? 1 : 0,
        role.demote_to,
        role.sort_order,
        role.created_at.toISOString()
      ]
    );
  }

  async updateRole(
    role: Pick<
      AssetRoleDb,
      'workspace_id' | 'code' | 'label' | 'kinds' | 'single' | 'demote_to' | 'sort_order'
    >
  ) {
    this.run(
      `UPDATE asset_role SET label = ?, kinds = ?, single = ?, demote_to = ?, sort_order = ?
       WHERE workspace_id = ? AND code = ?`,
      [
        role.label,
        JSON.stringify(role.kinds),
        role.single ? 1 : 0,
        role.demote_to,
        role.sort_order,
        role.workspace_id,
        role.code
      ]
    );
  }

  async deleteRole(workspaceId: string, code: string) {
    const deleted =
      this.run('DELETE FROM asset_role WHERE workspace_id = ? AND code = ?', [workspaceId, code])
        .changes === 1;
    if (deleted) {
      this.run('UPDATE asset_role SET demote_to = NULL WHERE workspace_id = ? AND demote_to = ?', [
        workspaceId,
        code
      ]);
    }
    return deleted;
  }

  async getLink(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM asset_link WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapLink
    );
  }

  async createLink(link: AssetLinkDb) {
    this.run(
      `INSERT INTO asset_link (workspace_id, id, entity_id, asset_id, role_code, sort_order, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        link.workspace_id,
        link.id,
        link.entity_id,
        link.asset_id,
        link.role_code,
        link.sort_order,
        link.created_by,
        link.created_at.toISOString()
      ]
    );
  }

  async updateLink(link: Pick<AssetLinkDb, 'workspace_id' | 'id' | 'role_code' | 'sort_order'>) {
    this.run(
      'UPDATE asset_link SET role_code = ?, sort_order = ? WHERE workspace_id = ? AND id = ?',
      [link.role_code, link.sort_order, link.workspace_id, link.id]
    );
  }

  async deleteLink(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM asset_link WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }

  async listLinks(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    return this.all(
      `SELECT * FROM asset_link WHERE workspace_id = ? AND entity_id IN (${marks(entityIds)})
       ORDER BY entity_id, sort_order, created_at, id`,
      [workspaceId, ...entityIds],
      mapLink
    );
  }

  async listLinksOfAsset(workspaceId: string, assetId: string) {
    return this.all(
      `SELECT * FROM asset_link WHERE workspace_id = ? AND asset_id = ?
       ORDER BY entity_id, sort_order, created_at, id`,
      [workspaceId, assetId],
      mapLink
    );
  }

  async listHidden(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    return this.all(
      `SELECT entity_id, link_id FROM asset_link_hidden
       WHERE workspace_id = ? AND entity_id IN (${marks(entityIds)})`,
      [workspaceId, ...entityIds],
      (row): AssetHiddenDb => ({
        entity_id: row['entity_id'] as string,
        link_id: row['link_id'] as string
      })
    );
  }

  async listHiddenOfLink(workspaceId: string, linkId: string) {
    return this.all(
      'SELECT entity_id, link_id FROM asset_link_hidden WHERE workspace_id = ? AND link_id = ?',
      [workspaceId, linkId],
      (row): AssetHiddenDb => ({
        entity_id: row['entity_id'] as string,
        link_id: row['link_id'] as string
      })
    );
  }

  async hide(workspaceId: string, entityId: string, linkId: string, at: Date) {
    this.run(
      `INSERT INTO asset_link_hidden (workspace_id, entity_id, link_id, created_at)
       VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      [workspaceId, entityId, linkId, at.toISOString()]
    );
  }

  async show(workspaceId: string, entityId: string, linkId: string) {
    return (
      this.run(
        'DELETE FROM asset_link_hidden WHERE workspace_id = ? AND entity_id = ? AND link_id = ?',
        [workspaceId, entityId, linkId]
      ).changes === 1
    );
  }
}
