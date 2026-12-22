import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AssetHiddenDb,
  AssetLinkAltDb,
  AssetLinkDb,
  AssetLinksDatabase,
  AssetRoleDb,
  TypeLinkDb
} from './assetLinksDatabase';
import type { AssetKind } from './assetsDatabase';

// JSON is kept in TEXT columns, as in SQLite, so both drivers store the same thing.
type RoleRow = Omit<AssetRoleDb, 'kinds'> & { kinds: string };

const mapRole = (row: RoleRow): AssetRoleDb => ({
  ...row,
  kinds: JSON.parse(row.kinds)
});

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
      | 'workspace_id'
      | 'code'
      | 'label'
      | 'kinds'
      | 'single'
      | 'demote_to'
      | 'sort_order'
      | 'alt_required'
    >
  ) {
    await this.sql`
      UPDATE asset_role
      SET label = ${role.label}, kinds = ${JSON.stringify(role.kinds)}, single = ${role.single},
          alt_required = ${role.alt_required}, demote_to = ${role.demote_to}, sort_order = ${role.sort_order}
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

  async listKindsInRole(workspaceId: string, code: string) {
    const rows = await this.sql<{ kind: AssetKind }[]>`
      SELECT DISTINCT asset.kind FROM asset_link
      JOIN asset ON asset.id = asset_link.asset_id
      WHERE asset_link.workspace_id = ${workspaceId} AND asset_link.role_code = ${code}
      ORDER BY asset.kind
    `.catch(normalizePostgresError);
    return rows.map(row => row.kind);
  }

  async hasCrowdedLevel(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT entity_id FROM asset_link
      WHERE workspace_id = ${workspaceId} AND role_code = ${code}
      GROUP BY entity_id HAVING COUNT(*) > 1 LIMIT 1
    `.catch(normalizePostgresError);
    return rows.length > 0;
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

  async setLinkAsset(workspaceId: string, id: string, assetId: string) {
    await this.sql`
      UPDATE asset_link SET asset_id = ${assetId}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async setLinkEntity(workspaceId: string, id: string, entityId: string) {
    await this.sql`
      UPDATE asset_link SET entity_id = ${entityId}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async listLinksOfAsset(workspaceId: string, assetId: string) {
    return this.sql<AssetLinkDb[]>`
      SELECT * FROM asset_link WHERE workspace_id = ${workspaceId} AND asset_id = ${assetId}
      ORDER BY entity_id, sort_order, created_at, id
    `.catch(normalizePostgresError);
  }

  async listLinksOfType(
    workspaceId: string,
    entityTypeId: string,
    pairs: readonly { role: string; kind: AssetKind }[],
    page: { limit: number; offset: number }
  ) {
    if (pairs.length === 0) return { items: [], total: 0 };
    const wanted = pairs.map(({ role, kind }) => `${role}:${kind}`);
    const matching = this.sql`
      FROM asset_link l
      JOIN entity e ON e.workspace_id = l.workspace_id AND e.id = l.entity_id
      JOIN asset a ON a.id = l.asset_id
      WHERE l.workspace_id = ${workspaceId} AND e.entity_type_id = ${entityTypeId}
        AND (l.role_code || ':' || a.kind) = ANY (${wanted}::text[])
    `;
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total ${matching}
    `.catch(normalizePostgresError);
    const items = await this.sql<TypeLinkDb[]>`
      SELECT l.*, a.name AS asset_name, a.kind AS kind ${matching}
      ORDER BY l.entity_id, l.role_code, l.sort_order, l.id
      LIMIT ${page.limit} OFFSET ${page.offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]?.total ?? 0 };
  }

  async listAlt(workspaceId: string, linkIds: readonly string[]) {
    if (linkIds.length === 0) return [];
    return this.sql<AssetLinkAltDb[]>`
      SELECT * FROM asset_link_alt
      WHERE workspace_id = ${workspaceId} AND link_id = ANY (${[...linkIds]}::text[])
      ORDER BY link_id, locale
    `.catch(normalizePostgresError);
  }

  async setAlt(alt: AssetLinkAltDb) {
    await this.sql`
      INSERT INTO asset_link_alt ${this.sql(alt)}
      ON CONFLICT (workspace_id, link_id, locale)
      DO UPDATE SET text = EXCLUDED.text, updated_by = EXCLUDED.updated_by,
                    updated_at = EXCLUDED.updated_at
    `.catch(normalizePostgresError);
  }

  async deleteAlt(workspaceId: string, linkId: string, locale: string) {
    const rows = await this.sql`
      DELETE FROM asset_link_alt
      WHERE workspace_id = ${workspaceId} AND link_id = ${linkId} AND locale = ${locale}
      RETURNING link_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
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
