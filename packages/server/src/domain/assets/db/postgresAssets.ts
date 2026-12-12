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
      SELECT a.*, u.display_name AS created_by_name, d.name AS duplicate_of_name,
        (SELECT COUNT(*)::int FROM asset_link l WHERE l.asset_id = a.id) AS usage_count,
        COALESCE((SELECT array_agg(tag ORDER BY tag) FROM asset_tag WHERE asset_id = a.id), '{}')
          AS tags
      FROM asset a LEFT JOIN app_user u ON u.id = a.created_by
        LEFT JOIN asset d ON d.id = a.duplicate_of`;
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

  private missingAlt({ missingAltLocale, missingAltCatalogs, workspaceId }: AssetFilter) {
    if (missingAltLocale === undefined) return this.sql``;
    const visible =
      missingAltCatalogs === undefined
        ? this.sql``
        : this.sql`AND l.entity_id IN (
          WITH RECURSIVE visible(id) AS (
            SELECT e.id FROM catalog_entity ce JOIN entity e
              ON e.workspace_id = ce.workspace_id AND e.id = ce.entity_id
            WHERE ce.workspace_id = ${workspaceId} AND e.parent_id IS NULL
              AND ce.catalog_code = ANY(${[...missingAltCatalogs]}::text[])
            UNION
            SELECT e.id FROM entity e JOIN visible v ON e.parent_id = v.id
            WHERE e.workspace_id = ${workspaceId}
          ) SELECT id FROM visible)`;
    return this.sql`AND a.kind = 'image' AND EXISTS (SELECT 1 FROM asset_link l
      WHERE l.asset_id = a.id AND NOT EXISTS (SELECT 1 FROM asset_link_alt t
        WHERE t.workspace_id = l.workspace_id AND t.link_id = l.id
          AND t.locale = ${missingAltLocale}) ${visible})`;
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
      ${this.missingAlt(filter)}
      ${this.rights(filter.rights)}
      ${
        filter.unused === true
          ? this.sql`AND NOT EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id)`
          : this.sql``
      }
      ${filter.possibleDuplicates === true ? this.sql`AND a.duplicate_of IS NOT NULL` : this.sql``}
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
        expires_at = ${asset.expires_at}, phash = ${asset.phash},
        duplicate_of = ${asset.duplicate_of}, duplicate_kind = ${asset.duplicate_kind},
        duplicate_dismissed = ${asset.duplicate_dismissed}, updated_by = ${asset.updated_by}, updated_at = ${asset.updated_at}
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
    const { created_by_name: _, usage_count: __, duplicate_of_name: ___, ...deleted } = asset;
    return deleted;
  }

  async countAssets(workspaceId: string) {
    const rows = await this.sql<{ unused: number; duplicates: number }[]>`
      SELECT
        COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id))::int
          AS unused,
        COUNT(*) FILTER (WHERE a.duplicate_of IS NOT NULL)::int AS duplicates
      FROM asset a WHERE a.workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return { unused: rows[0]!.unused, possibleDuplicates: rows[0]!.duplicates };
  }

  async findAssetBySha256(workspaceId: string, sha256: string, excludeId: string | null) {
    const rows = await this.sql<{ id: string; name: string }[]>`
      SELECT id, name FROM asset
      WHERE workspace_id = ${workspaceId} AND sha256 = ${sha256}
        AND id IS DISTINCT FROM ${excludeId}
      ORDER BY created_at, id LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listPhashes(workspaceId: string, excludeId: string | null) {
    const rows = await this.sql<{ id: string; name: string; phash: string }[]>`
      SELECT id, name, phash FROM asset
      WHERE workspace_id = ${workspaceId} AND phash IS NOT NULL
        AND id IS DISTINCT FROM ${excludeId}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listImagesWithoutPhash(workspaceId: string, limit: number) {
    const rows = await this.sql<AssetRowDb[]>`
      ${this.select()}
      WHERE a.workspace_id = ${workspaceId} AND a.kind = 'image' AND a.phash IS NULL
      ORDER BY a.created_at, a.id LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows
      .map(mapAsset)
      .map(({ created_by_name: _, usage_count: __, duplicate_of_name: ___, ...asset }) => asset);
  }

  async setDuplicateInfo(
    workspaceId: string,
    id: string,
    info: {
      phash: string | null;
      duplicate_of: string | null;
      duplicate_kind: 'exact' | 'near' | null;
    }
  ) {
    await this.sql`
      UPDATE asset SET phash = ${info.phash}, duplicate_of = ${info.duplicate_of},
        duplicate_kind = ${info.duplicate_kind}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async dismissDuplicate(workspaceId: string, id: string) {
    const result = await this.sql`
      UPDATE asset SET duplicate_dismissed = TRUE, duplicate_of = NULL, duplicate_kind = NULL
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteUnusedAssets(workspaceId: string, ids: readonly string[]) {
    const deleted: AssetDb[] = [];
    for (const id of new Set(ids)) {
      const asset = await this.getAsset(workspaceId, id);
      if (asset === null || asset.usage_count > 0) continue;
      await this.sql`
        DELETE FROM asset WHERE workspace_id = ${workspaceId} AND id = ${id}
      `.catch(normalizePostgresError);
      const { created_by_name: _, usage_count: __, duplicate_of_name: ___, ...row } = asset;
      deleted.push(row);
    }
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
