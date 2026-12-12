import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AssetDb,
  AssetFilter,
  AssetLocaleFileDb,
  AssetRowDb,
  AssetsDatabase,
  LocaleFilePurpose
} from './assetsDatabase';

/** Escapes LIKE wildcards so that the search text is matched literally. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, match => `\\${match}`)}%`;

// size is a BIGINT, which the driver returns as a string
const mapFile = (row: AssetLocaleFileDb): AssetLocaleFileDb => ({
  ...row,
  size: Number(row.size)
});

// white_background belongs to asset delivery, which reads and writes it
const mapAsset = ({
  white_background: _white,
  ...row
}: AssetRowDb & { white_background?: unknown }): AssetRowDb => ({
  ...row,
  size: Number(row.size)
});

export class PostgresAssetsDatabase extends PostgresDatabaseBase implements AssetsDatabase {
  private select() {
    return this.sql`
      SELECT a.*, u.display_name AS created_by_name,
        (SELECT COUNT(*)::int FROM asset_link l WHERE l.asset_id = a.id) AS usage_count,
        COALESCE((SELECT array_agg(tag ORDER BY tag) FROM asset_tag WHERE asset_id = a.id), '{}')
          AS tags
      FROM asset a LEFT JOIN app_user u ON u.id = a.created_by`;
  }

  private rights(rights: AssetFilter['rights']) {
    if (rights === undefined) return this.sql``;
    if (rights.filter === 'expired') return this.sql`AND a.expires_at < ${rights.today}`;
    if (rights.filter === 'expiring') {
      return this.sql`AND a.expires_at >= ${rights.today} AND a.expires_at <= ${rights.warnUntil}`;
    }
    return this.sql`AND a.licence = 'unknown'
      AND (a.expires_at IS NULL OR a.expires_at > ${rights.warnUntil})`;
  }

  private where(filter: AssetFilter) {
    const tags = [...new Set(filter.tags ?? [])];
    return this.sql`
      WHERE a.workspace_id = ${filter.workspaceId}
      ${filter.kind === undefined ? this.sql`` : this.sql`AND a.kind = ${filter.kind}`}
      ${
        filter.search === undefined || filter.search === ''
          ? this.sql``
          : this.sql`AND a.name ILIKE ${like(filter.search)}`
      }
      ${
        filter.missingAltLocale === undefined
          ? this.sql``
          : this.sql`AND a.kind = 'image' AND EXISTS (SELECT 1 FROM asset_link l
              WHERE l.asset_id = a.id AND NOT EXISTS (SELECT 1 FROM asset_link_alt t
                WHERE t.workspace_id = l.workspace_id AND t.link_id = l.id
                  AND t.locale = ${filter.missingAltLocale}))`
      }
      ${this.rights(filter.rights)}
      ${
        tags.length === 0
          ? this.sql``
          : this.sql`AND (SELECT COUNT(*) FROM asset_tag t
              WHERE t.asset_id = a.id AND t.tag = ANY (${tags}::text[])) = ${tags.length}`
      }`;
  }

  async listAssets(filter: AssetFilter) {
    const where = this.where(filter);
    const order =
      filter.sort === 'largest'
        ? this.sql`a.size DESC, a.created_at DESC, a.id`
        : filter.sort === 'used'
          ? this.sql`usage_count DESC, a.created_at DESC, a.id`
          : this.sql`a.created_at DESC, a.id`;
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM asset a ${where}
    `.catch(normalizePostgresError);
    const items = await this.sql<AssetRowDb[]>`
      ${this.select()} ${where} ORDER BY ${order} LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return { items: items.map(mapAsset), total: counts[0]!.total };
  }

  async getAsset(workspaceId: string, id: string) {
    const rows = await this.sql<AssetRowDb[]>`
      ${this.select()} WHERE a.workspace_id = ${workspaceId} AND a.id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapAsset(rows[0]);
  }

  async listAssetsExpiringBetween(workspaceId: string, from: string | null, to: string) {
    const rows = await this.sql<AssetRowDb[]>`
      ${this.select()}
      WHERE a.workspace_id = ${workspaceId} AND a.expires_at IS NOT NULL AND a.expires_at <= ${to}
        ${from === null ? this.sql`` : this.sql`AND a.expires_at >= ${from}`}
      ORDER BY a.expires_at, a.id
    `.catch(normalizePostgresError);
    return rows.map(mapAsset);
  }

  async createAsset(asset: AssetDb) {
    const { tags, ...row } = asset;
    await this.sql`INSERT INTO asset ${this.sql(row)}`.catch(normalizePostgresError);
    await this.insertTags(asset.id, tags);
  }

  async updateAsset(asset: AssetDb) {
    const result = await this.sql`
      UPDATE asset SET kind = ${asset.kind}, name = ${asset.name},
        content_type = ${asset.content_type}, size = ${asset.size}, sha256 = ${asset.sha256},
        file_key = ${asset.file_key}, width = ${asset.width}, height = ${asset.height},
        duration_ms = ${asset.duration_ms}, has_thumbnail = ${asset.has_thumbnail},
        source = ${asset.source}, licence = ${asset.licence},
        licence_holder = ${asset.licence_holder}, licence_note = ${asset.licence_note},
        expires_at = ${asset.expires_at}, updated_by = ${asset.updated_by}, updated_at = ${asset.updated_at}
      WHERE workspace_id = ${asset.workspace_id} AND id = ${asset.id}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.sql`DELETE FROM asset_tag WHERE asset_id = ${asset.id}`.catch(
      normalizePostgresError
    );
    await this.insertTags(asset.id, asset.tags);
    return true;
  }

  async deleteAsset(workspaceId: string, id: string) {
    const asset = await this.getAsset(workspaceId, id);
    if (asset === null) return null;
    await this.sql`
      DELETE FROM asset WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    const { created_by_name: _, usage_count: __, ...deleted } = asset;
    return deleted;
  }

  async listLocaleFiles(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return [];
    const rows = await this.sql<AssetLocaleFileDb[]>`
      SELECT * FROM asset_locale_file
      WHERE workspace_id = ${workspaceId} AND asset_id = ANY (${[...assetIds]}::text[])
      ORDER BY asset_id, purpose, locale
    `.catch(normalizePostgresError);
    return rows.map(mapFile);
  }

  async getLocaleFile(
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) {
    const rows = await this.sql<AssetLocaleFileDb[]>`
      SELECT * FROM asset_locale_file
      WHERE workspace_id = ${workspaceId} AND asset_id = ${assetId}
        AND purpose = ${purpose} AND locale = ${locale}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapFile(rows[0]);
  }

  async putLocaleFile(file: AssetLocaleFileDb) {
    const previous = await this.getLocaleFile(
      file.workspace_id,
      file.asset_id,
      file.purpose,
      file.locale
    );
    if (previous !== null) {
      await this.sql`
        DELETE FROM asset_locale_file
        WHERE workspace_id = ${previous.workspace_id} AND id = ${previous.id}
      `.catch(normalizePostgresError);
    }
    await this.sql`INSERT INTO asset_locale_file ${this.sql(file)}`.catch(normalizePostgresError);
    return previous;
  }

  async deleteLocaleFile(
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) {
    const file = await this.getLocaleFile(workspaceId, assetId, purpose, locale);
    if (file === null) return null;
    await this.sql`
      DELETE FROM asset_locale_file WHERE workspace_id = ${workspaceId} AND id = ${file.id}
    `.catch(normalizePostgresError);
    return file;
  }

  async listTags(workspaceId: string) {
    return [
      ...(await this.sql<{ tag: string; count: number }[]>`
        SELECT t.tag, COUNT(*)::int AS count FROM asset_tag t JOIN asset a ON a.id = t.asset_id
        WHERE a.workspace_id = ${workspaceId} GROUP BY t.tag ORDER BY t.tag
      `.catch(normalizePostgresError))
    ];
  }

  private async insertTags(assetId: string, tags: string[]) {
    const unique = [...new Set(tags)];
    if (unique.length === 0) return;
    await this.sql`
      INSERT INTO asset_tag ${this.sql(unique.map(tag => ({ asset_id: assetId, tag })))}
    `.catch(normalizePostgresError);
  }
}
