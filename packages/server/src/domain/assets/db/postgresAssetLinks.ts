import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AssetHiddenDb,
  AssetLinkDb,
  AssetLinksDatabase,
  AssetRoleDb
} from './assetLinksDatabase';

// JSON is kept in TEXT columns, as in SQLite, so both drivers store the same thing.
type RoleRow = Omit<AssetRoleDb, 'kinds'> & { kinds: string };

const mapRole = (row: RoleRow): AssetRoleDb => ({ ...row, kinds: JSON.parse(row.kinds) });

export class PostgresAssetLinksDatabase extends PostgresDatabaseBase implements AssetLinksDatabase {
  async listRoles(workspaceId: string) {
    const rows = await this.sql<RoleRow[]>`
      SELECT * FROM asset_role WHERE workspace_id = ${workspaceId} ORDER BY sort_order, code
    `.catch(normalizePostgresError);
    return rows.map(mapRole);
  }

  async getRole(workspaceId: string, code: string) {
    const rows = await this.sql<RoleRow[]>`
      SELECT * FROM asset_role WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ? mapRole(rows[0]) : null;
  }

  async createRole(role: AssetRoleDb) {
    await this.sql`
      INSERT INTO asset_role ${this.sql({ ...role, kinds: JSON.stringify(role.kinds) })}
    `.catch(normalizePostgresError);
  }

  async updateRole(
    role: Pick<
      AssetRoleDb,
      'workspace_id' | 'code' | 'label' | 'kinds' | 'single' | 'demote_to' | 'sort_order'
    >
  ) {
    await this.sql`
      UPDATE asset_role
      SET label = ${role.label}, kinds = ${JSON.stringify(role.kinds)}, single = ${role.single},
          demote_to = ${role.demote_to}, sort_order = ${role.sort_order}
      WHERE workspace_id = ${role.workspace_id} AND code = ${role.code}
    `.catch(normalizePostgresError);
  }

  async deleteRole(workspaceId: string, code: string) {
    const rows = await this.sql`
      DELETE FROM asset_role WHERE workspace_id = ${workspaceId} AND code = ${code} RETURNING code
    `.catch(normalizePostgresError);
    if (rows.length === 0) return false;
    await this.sql`
      UPDATE asset_role SET demote_to = NULL
      WHERE workspace_id = ${workspaceId} AND demote_to = ${code}
    `.catch(normalizePostgresError);
    return true;
  }

  async getLink(workspaceId: string, id: string) {
    const rows = await this.sql<AssetLinkDb[]>`
      SELECT * FROM asset_link WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createLink(link: AssetLinkDb) {
    await this.sql`INSERT INTO asset_link ${this.sql(link)}`.catch(normalizePostgresError);
  }

  async updateLink(link: Pick<AssetLinkDb, 'workspace_id' | 'id' | 'role_code' | 'sort_order'>) {
    await this.sql`
      UPDATE asset_link SET role_code = ${link.role_code}, sort_order = ${link.sort_order}
      WHERE workspace_id = ${link.workspace_id} AND id = ${link.id}
    `.catch(normalizePostgresError);
  }

  async deleteLink(workspaceId: string, id: string) {
    const rows = await this.sql`
      DELETE FROM asset_link WHERE workspace_id = ${workspaceId} AND id = ${id} RETURNING id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listLinks(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    return this.sql<AssetLinkDb[]>`
      SELECT * FROM asset_link
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY (${[...entityIds]}::text[])
      ORDER BY entity_id, sort_order, created_at, id
    `.catch(normalizePostgresError);
  }

  async listLinksOfAsset(workspaceId: string, assetId: string) {
    return this.sql<AssetLinkDb[]>`
      SELECT * FROM asset_link WHERE workspace_id = ${workspaceId} AND asset_id = ${assetId}
      ORDER BY entity_id, sort_order, created_at, id
    `.catch(normalizePostgresError);
  }

  async listHidden(workspaceId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    return this.sql<AssetHiddenDb[]>`
      SELECT entity_id, link_id FROM asset_link_hidden
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY (${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
  }

  async listHiddenOfLink(workspaceId: string, linkId: string) {
    return this.sql<AssetHiddenDb[]>`
      SELECT entity_id, link_id FROM asset_link_hidden
      WHERE workspace_id = ${workspaceId} AND link_id = ${linkId}
    `.catch(normalizePostgresError);
  }

  async hide(workspaceId: string, entityId: string, linkId: string, at: Date) {
    await this.sql`
      INSERT INTO asset_link_hidden (workspace_id, entity_id, link_id, created_at)
      VALUES (${workspaceId}, ${entityId}, ${linkId}, ${at}) ON CONFLICT DO NOTHING
    `.catch(normalizePostgresError);
  }

  async show(workspaceId: string, entityId: string, linkId: string) {
    const rows = await this.sql`
      DELETE FROM asset_link_hidden
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} AND link_id = ${linkId}
      RETURNING link_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }
}
