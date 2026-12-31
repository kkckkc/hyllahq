import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  assetOf,
  type AssetAltDb,
  type AssetDamLinkDb,
  type AssetDb,
  type AssetFilter,
  type AssetLocaleFileDb,
  type AssetRowDb,
  type AssetsDatabase,
  type LocaleFilePurpose
} from './assetsDatabase';

/** Escapes LIKE wildcards so that the search text is matched literally. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, match => `\\${match}`)}%`;

// size is a BIGINT, which the driver returns as a string
const mapFile = (row: AssetLocaleFileDb): AssetLocaleFileDb => ({
  ...row,
  size: Number(row.size)
});

type DamLinkRow = Omit<AssetDamLinkDb, 'dam_tags' | 'synced_at'> & {
  dam_tags: string;
  synced_at: string;
};

const mapDamLink = (row: DamLinkRow): AssetDamLinkDb => ({
  ...row,
  dam_tags: JSON.parse(row.dam_tags) as string[],
  synced_at: new Date(row.synced_at)
});

type SelectedAsset = Omit<AssetRowDb, 'dam'> & {
  white_background?: unknown;
  dam_connector: string | null;
  dam_external_id: string;
  dam_revision: string;
  dam_dam_tags: string;
  dam_synced_at: string;
  dam_missing: boolean;
  dam_received: boolean;
  dam_error: string | null;
};

// white_background belongs to asset delivery, which reads and writes it
const mapAsset = ({
  white_background: _white,
  dam_connector,
  dam_external_id,
  dam_revision,
  dam_dam_tags,
  dam_synced_at,
  dam_missing,
  dam_received,
  dam_error,
  ...row
}: SelectedAsset): AssetRowDb => ({
  ...row,
  size: Number(row.size),
  dam:
    dam_connector === null
      ? null
      : mapDamLink({
          workspace_id: row.workspace_id,
          asset_id: row.id,
          connector: dam_connector,
          external_id: dam_external_id,
          revision: dam_revision,
          dam_tags: dam_dam_tags,
          synced_at: dam_synced_at,
          missing: dam_missing,
          received: dam_received,
          error: dam_error
        })
});

export class PostgresAssetsDatabase extends PostgresDatabaseBase implements AssetsDatabase {
  private select() {
    return this.sql`
      SELECT a.*, u.display_name AS created_by_name, d.name AS duplicate_of_name,
        (SELECT COUNT(*)::int FROM asset_link l WHERE l.asset_id = a.id) AS usage_count,
        COALESCE((SELECT array_agg(tag ORDER BY tag) FROM asset_tag WHERE asset_id = a.id), '{}')
          AS tags,
        k.connector AS dam_connector, k.external_id AS dam_external_id, k.revision AS dam_revision,
        k.dam_tags AS dam_dam_tags, k.synced_at AS dam_synced_at, k.missing AS dam_missing,
        k.received AS dam_received, k.error AS dam_error
      FROM asset a LEFT JOIN app_user u ON u.id = a.created_by
        LEFT JOIN asset d ON d.id = a.duplicate_of
        LEFT JOIN asset_dam_link k ON k.asset_id = a.id`;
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
          SELECT ce.entity_id FROM effective_catalog_entity ce
            WHERE ce.workspace_id = ${workspaceId} AND ce.catalog_code = ANY(${[...missingAltCatalogs]}::text[]))`;
    return this.sql`AND a.kind = 'image' AND EXISTS (SELECT 1 FROM asset_link l
      WHERE l.asset_id = a.id AND NOT EXISTS (SELECT 1 FROM asset_link_alt t
        WHERE t.workspace_id = l.workspace_id AND t.link_id = l.id
          AND t.locale = ${missingAltLocale})
        AND NOT EXISTS (SELECT 1 FROM asset_alt d
          WHERE d.workspace_id = a.workspace_id AND d.asset_id = a.id
            AND d.locale = ${missingAltLocale}) ${visible})`;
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
    const items = await this.sql<SelectedAsset[]>`
      ${this.select()} ${where} ORDER BY ${order} LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return { items: items.map(mapAsset), total: counts[0]!.total };
  }

  async getAsset(workspaceId: string, id: string) {
    const rows = await this.sql<SelectedAsset[]>`
      ${this.select()} WHERE a.workspace_id = ${workspaceId} AND a.id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapAsset(rows[0]);
  }

  async getAssets(workspaceId: string, ids: readonly string[]) {
    const rows = await this.sql<SelectedAsset[]>`
      ${this.select()} WHERE a.workspace_id = ${workspaceId} AND a.id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
    return rows.map(mapAsset);
  }

  async listAssetsExpiringBetween(workspaceId: string, from: string | null, to: string) {
    const rows = await this.sql<SelectedAsset[]>`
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

  async putDamLink(link: AssetDamLinkDb) {
    const row = {
      ...link,
      dam_tags: JSON.stringify(link.dam_tags),
      synced_at: link.synced_at.toISOString()
    };
    await this.sql`
      INSERT INTO asset_dam_link ${this.sql(row)}
      ON CONFLICT (asset_id) DO UPDATE SET connector = EXCLUDED.connector,
        external_id = EXCLUDED.external_id, revision = EXCLUDED.revision,
        dam_tags = EXCLUDED.dam_tags, synced_at = EXCLUDED.synced_at,
        missing = EXCLUDED.missing, received = EXCLUDED.received, error = EXCLUDED.error
    `.catch(normalizePostgresError);
  }

  async findDamLink(workspaceId: string, connector: string, externalId: string) {
    const rows = await this.sql<DamLinkRow[]>`
      SELECT k.* FROM asset_dam_link k JOIN asset a ON a.id = k.asset_id
      WHERE k.workspace_id = ${workspaceId} AND k.connector = ${connector}
        AND k.external_id = ${externalId}
      ORDER BY a.created_at, a.id LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapDamLink(rows[0]);
  }

  async listDamLinks(workspaceId: string) {
    const rows = await this.sql<DamLinkRow[]>`
      SELECT * FROM asset_dam_link WHERE workspace_id = ${workspaceId} ORDER BY asset_id
    `.catch(normalizePostgresError);
    return rows.map(mapDamLink);
  }

  async updateAsset(asset: AssetDb) {
    const result = await this.sql`
      UPDATE asset SET kind = ${asset.kind}, name = ${asset.name},
        content_type = ${asset.content_type}, size = ${asset.size}, sha256 = ${asset.sha256},
        file_key = ${asset.file_key}, width = ${asset.width}, height = ${asset.height},
        duration_ms = ${asset.duration_ms},
        has_thumbnail = CASE WHEN file_key = ${asset.file_key} AND has_thumbnail
          THEN TRUE ELSE ${asset.has_thumbnail} END,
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

  async markThumbnailAvailable(workspaceId: string, id: string, fileKey: string) {
    const result = await this.sql`
      UPDATE asset SET has_thumbnail = TRUE
      WHERE workspace_id = ${workspaceId} AND id = ${id}
        AND file_key = ${fileKey} AND NOT has_thumbnail
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteAsset(workspaceId: string, id: string) {
    const asset = await this.getAsset(workspaceId, id);
    if (asset === null) return null;
    await this.sql`
      DELETE FROM asset WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return assetOf(asset);
  }

  async listDefaultAlt(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return [];
    return this.sql<AssetAltDb[]>`
      SELECT * FROM asset_alt
      WHERE workspace_id = ${workspaceId} AND asset_id = ANY (${[...assetIds]}::text[])
      ORDER BY asset_id, locale
    `.catch(normalizePostgresError);
  }

  async setDefaultAlt(alt: AssetAltDb) {
    await this.sql`
      INSERT INTO asset_alt ${this.sql(alt)}
      ON CONFLICT (workspace_id, asset_id, locale)
      DO UPDATE SET text = EXCLUDED.text, updated_by = EXCLUDED.updated_by,
                    updated_at = EXCLUDED.updated_at
    `.catch(normalizePostgresError);
  }

  async deleteDefaultAlt(workspaceId: string, assetId: string, locale: string) {
    const rows = await this.sql`
      DELETE FROM asset_alt
      WHERE workspace_id = ${workspaceId} AND asset_id = ${assetId} AND locale = ${locale}
      RETURNING asset_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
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
    const rows = await this.sql<SelectedAsset[]>`
      ${this.select()}
      WHERE a.workspace_id = ${workspaceId} AND a.kind = 'image' AND a.phash IS NULL
      ORDER BY a.created_at, a.id LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows.map(mapAsset).map(assetOf);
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
      deleted.push(assetOf(asset));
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
