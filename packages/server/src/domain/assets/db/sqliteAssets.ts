import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const SELECT = `
  SELECT a.*, u.display_name AS created_by_name, d.name AS duplicate_of_name,
    (SELECT COUNT(*) FROM asset_link l WHERE l.asset_id = a.id) AS usage_count,
    (SELECT json_group_array(tag) FROM (SELECT tag FROM asset_tag WHERE asset_id = a.id ORDER BY tag))
      AS tags,
    k.connector AS dam_connector, k.external_id AS dam_external_id, k.revision AS dam_revision,
    k.dam_tags AS dam_dam_tags, k.synced_at AS dam_synced_at, k.missing AS dam_missing,
    k.received AS dam_received, k.error AS dam_error
  FROM asset a LEFT JOIN app_user u ON u.id = a.created_by
  LEFT JOIN asset d ON d.id = a.duplicate_of
  LEFT JOIN asset_dam_link k ON k.asset_id = a.id`;

const mapDamLink = (row: Record<string, unknown>): AssetDamLinkDb => ({
  ...(row as unknown as AssetDamLinkDb),
  dam_tags: JSON.parse(row['dam_tags'] as string) as string[],
  synced_at: new Date(row['synced_at'] as string),
  missing: row['missing'] === 1,
  received: row['received'] === 1
});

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
}: Record<string, unknown>): AssetRowDb =>
  ({
    ...row,
    has_thumbnail: row['has_thumbnail'] === 1,
    duplicate_dismissed: row['duplicate_dismissed'] === 1,
    tags: JSON.parse(row['tags'] as string) as string[],
    created_at: new Date(row['created_at'] as string),
    updated_at: new Date(row['updated_at'] as string),
    dam:
      dam_connector === null
        ? null
        : mapDamLink({
            workspace_id: row['workspace_id'],
            asset_id: row['id'],
            connector: dam_connector,
            external_id: dam_external_id,
            revision: dam_revision,
            dam_tags: dam_dam_tags,
            synced_at: dam_synced_at,
            missing: dam_missing,
            received: dam_received,
            error: dam_error
          })
  }) as AssetRowDb;

const mapFile = (row: Record<string, unknown>): AssetLocaleFileDb => ({
  ...(row as unknown as AssetLocaleFileDb),
  created_at: new Date(row['created_at'] as string)
});

const mapAlt = (row: Record<string, unknown>): AssetAltDb => ({
  ...(row as unknown as AssetAltDb),
  updated_at: new Date(row['updated_at'] as string)
});

const conditions = (filter: AssetFilter) => {
  const clauses = ['a.workspace_id = ?'];
  const params: unknown[] = [filter.workspaceId];
  if (filter.kind !== undefined) {
    clauses.push('a.kind = ?');
    params.push(filter.kind);
  }
  if (filter.search !== undefined && filter.search !== '') {
    clauses.push("a.name LIKE ? ESCAPE '\\'");
    params.push(like(filter.search));
  }
  if (filter.missingAltLocale !== undefined) {
    const catalogs = filter.missingAltCatalogs;
    const visible =
      catalogs === undefined
        ? ''
        : `AND l.entity_id IN (
          SELECT ce.entity_id FROM effective_catalog_entity ce
            WHERE ce.workspace_id = ? AND ce.catalog_code IN (SELECT value FROM json_each(?)))`;
    clauses.push(
      `EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id AND a.kind = 'image'
         AND NOT EXISTS (SELECT 1 FROM asset_link_alt t WHERE t.workspace_id = l.workspace_id
           AND t.link_id = l.id AND t.locale = ?)
         AND NOT EXISTS (SELECT 1 FROM asset_alt d WHERE d.workspace_id = a.workspace_id
           AND d.asset_id = a.id AND d.locale = ?) ${visible})`
    );
    params.push(filter.missingAltLocale, filter.missingAltLocale);
    if (catalogs !== undefined) {
      params.push(filter.workspaceId, JSON.stringify(catalogs));
    }
  }
  if (filter.rights !== undefined) {
    const { filter: rights, today, warnUntil } = filter.rights;
    if (rights === 'expired') {
      clauses.push('a.expires_at < ?');
      params.push(today);
    } else if (rights === 'expiring') {
      clauses.push('a.expires_at >= ? AND a.expires_at <= ?');
      params.push(today, warnUntil);
    } else {
      clauses.push("a.licence = 'unknown' AND (a.expires_at IS NULL OR a.expires_at > ?)");
      params.push(warnUntil);
    }
  }
  if (filter.unused === true) {
    clauses.push('NOT EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id)');
  }
  if (filter.possibleDuplicates === true) {
    clauses.push('a.duplicate_of IS NOT NULL');
  }
  const tags = [...new Set(filter.tags ?? [])];
  if (tags.length > 0) {
    clauses.push(
      `(SELECT COUNT(*) FROM asset_tag t WHERE t.asset_id = a.id
         AND t.tag IN (${tags.map(() => '?').join(', ')})) = ?`
    );
    params.push(...tags, tags.length);
  }
  return { where: `WHERE ${clauses.join(' AND ')}`, params };
};

const ORDER: Record<AssetFilter['sort'], string> = {
  recent: 'a.created_at DESC, a.id',
  largest: 'a.size DESC, a.created_at DESC, a.id',
  used: 'usage_count DESC, a.created_at DESC, a.id'
};

export class SqliteAssetsDatabase extends SqliteDatabaseBase implements AssetsDatabase {
  async listAssets(filter: AssetFilter) {
    const { where, params } = conditions(filter);
    const total = this.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM asset a ${where}`,
      params
    )!.total;
    const items = this.all(
      `${SELECT} ${where} ORDER BY ${ORDER[filter.sort]} LIMIT ? OFFSET ?`,
      [...params, filter.limit, filter.offset],
      mapAsset
    );
    return { items, total };
  }

  async getAsset(workspaceId: string, id: string) {
    return this.get(`${SELECT} WHERE a.workspace_id = ? AND a.id = ?`, [workspaceId, id], mapAsset);
  }

  async getAssets(workspaceId: string, ids: readonly string[]) {
    return this.all(
      `${SELECT} WHERE a.workspace_id = ? AND a.id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(ids)],
      mapAsset
    );
  }

  async listAssetsExpiringBetween(workspaceId: string, from: string | null, to: string) {
    return this.all(
      `${SELECT} WHERE a.workspace_id = ? AND a.expires_at IS NOT NULL AND a.expires_at <= ?
         ${from === null ? '' : 'AND a.expires_at >= ?'}
       ORDER BY a.expires_at, a.id`,
      from === null ? [workspaceId, to] : [workspaceId, to, from],
      mapAsset
    );
  }

  async createAsset(asset: AssetDb) {
    this.run(
      `INSERT INTO asset (id, workspace_id, kind, name, content_type, size, sha256, file_key, width,
         height, duration_ms, has_thumbnail, source, licence, licence_holder, licence_note,
         expires_at, phash, duplicate_of, duplicate_kind, duplicate_dismissed, created_by,
         updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        asset.id,
        asset.workspace_id,
        asset.kind,
        asset.name,
        asset.content_type,
        asset.size,
        asset.sha256,
        asset.file_key,
        asset.width,
        asset.height,
        asset.duration_ms,
        asset.has_thumbnail ? 1 : 0,
        asset.source,
        asset.licence,
        asset.licence_holder,
        asset.licence_note,
        asset.expires_at,
        asset.phash,
        asset.duplicate_of,
        asset.duplicate_kind,
        asset.duplicate_dismissed ? 1 : 0,
        asset.created_by,
        asset.updated_by,
        asset.created_at.toISOString(),
        asset.updated_at.toISOString()
      ]
    );
    this.insertTags(asset.id, asset.tags);
  }

  async putDamLink(link: AssetDamLinkDb) {
    this.run('DELETE FROM asset_dam_link WHERE asset_id = ?', [link.asset_id]);
    this.run(
      `INSERT INTO asset_dam_link (workspace_id, asset_id, connector, external_id, revision,
         dam_tags, synced_at, missing, received, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        link.workspace_id,
        link.asset_id,
        link.connector,
        link.external_id,
        link.revision,
        JSON.stringify(link.dam_tags),
        link.synced_at.toISOString(),
        link.missing ? 1 : 0,
        link.received ? 1 : 0,
        link.error
      ]
    );
  }

  async findDamLink(workspaceId: string, connector: string, externalId: string) {
    return this.get(
      `SELECT k.* FROM asset_dam_link k JOIN asset a ON a.id = k.asset_id
       WHERE k.workspace_id = ? AND k.connector = ? AND k.external_id = ?
       ORDER BY a.created_at, a.id LIMIT 1`,
      [workspaceId, connector, externalId],
      mapDamLink
    );
  }

  async listDamLinks(workspaceId: string) {
    return this.all(
      'SELECT * FROM asset_dam_link WHERE workspace_id = ? ORDER BY asset_id',
      [workspaceId],
      mapDamLink
    );
  }

  async updateAsset(asset: AssetDb) {
    const changed =
      this.run(
        `UPDATE asset SET kind = ?, name = ?, content_type = ?, size = ?, sha256 = ?, file_key = ?,
           width = ?, height = ?, duration_ms = ?,
           has_thumbnail = CASE WHEN file_key = ? AND has_thumbnail = 1 THEN 1 ELSE ? END,
           source = ?, licence = ?,
           licence_holder = ?, licence_note = ?, expires_at = ?, phash = ?, duplicate_of = ?,
           duplicate_kind = ?, duplicate_dismissed = ?, updated_by = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`,
        [
          asset.kind,
          asset.name,
          asset.content_type,
          asset.size,
          asset.sha256,
          asset.file_key,
          asset.width,
          asset.height,
          asset.duration_ms,
          asset.file_key,
          asset.has_thumbnail ? 1 : 0,
          asset.source,
          asset.licence,
          asset.licence_holder,
          asset.licence_note,
          asset.expires_at,
          asset.phash,
          asset.duplicate_of,
          asset.duplicate_kind,
          asset.duplicate_dismissed ? 1 : 0,
          asset.updated_by,
          asset.updated_at.toISOString(),
          asset.workspace_id,
          asset.id
        ]
      ).changes === 1;
    if (changed) {
      this.run('DELETE FROM asset_tag WHERE asset_id = ?', [asset.id]);
      this.insertTags(asset.id, asset.tags);
    }
    return changed;
  }

  async markThumbnailAvailable(workspaceId: string, id: string, fileKey: string) {
    return (
      this.run(
        'UPDATE asset SET has_thumbnail = 1 WHERE workspace_id = ? AND id = ? AND file_key = ? AND has_thumbnail = 0',
        [workspaceId, id, fileKey]
      ).changes === 1
    );
  }

  async deleteAsset(workspaceId: string, id: string) {
    const asset = await this.getAsset(workspaceId, id);
    if (asset === null) return null;
    this.run('DELETE FROM asset WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
    return assetOf(asset);
  }

  async listLocaleFiles(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return [];
    return this.all(
      `SELECT * FROM asset_locale_file
       WHERE workspace_id = ? AND asset_id IN (${assetIds.map(() => '?').join(', ')})
       ORDER BY asset_id, purpose, locale`,
      [workspaceId, ...assetIds],
      mapFile
    );
  }

  async getLocaleFile(
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ) {
    return this.get(
      `SELECT * FROM asset_locale_file
       WHERE workspace_id = ? AND asset_id = ? AND purpose = ? AND locale = ?`,
      [workspaceId, assetId, purpose, locale],
      mapFile
    );
  }

  async putLocaleFile(file: AssetLocaleFileDb) {
    const previous = await this.getLocaleFile(
      file.workspace_id,
      file.asset_id,
      file.purpose,
      file.locale
    );
    if (previous !== null) {
      this.run('DELETE FROM asset_locale_file WHERE workspace_id = ? AND id = ?', [
        previous.workspace_id,
        previous.id
      ]);
    }
    this.run(
      `INSERT INTO asset_locale_file (workspace_id, id, asset_id, purpose, locale, name,
         file_key, content_type, size, sha256, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        file.workspace_id,
        file.id,
        file.asset_id,
        file.purpose,
        file.locale,
        file.name,
        file.file_key,
        file.content_type,
        file.size,
        file.sha256,
        file.created_by,
        file.created_at.toISOString()
      ]
    );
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
    this.run('DELETE FROM asset_locale_file WHERE workspace_id = ? AND id = ?', [
      workspaceId,
      file.id
    ]);
    return file;
  }

  async listDefaultAlt(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return [];
    return this.all(
      `SELECT * FROM asset_alt
       WHERE workspace_id = ? AND asset_id IN (${assetIds.map(() => '?').join(', ')})
       ORDER BY asset_id, locale`,
      [workspaceId, ...assetIds],
      mapAlt
    );
  }

  async setDefaultAlt(alt: AssetAltDb) {
    this.run(
      `INSERT INTO asset_alt (workspace_id, asset_id, locale, text, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, asset_id, locale)
       DO UPDATE SET text = excluded.text, updated_by = excluded.updated_by,
                     updated_at = excluded.updated_at`,
      [
        alt.workspace_id,
        alt.asset_id,
        alt.locale,
        alt.text,
        alt.updated_by,
        alt.updated_at.toISOString()
      ]
    );
  }

  async deleteDefaultAlt(workspaceId: string, assetId: string, locale: string) {
    return (
      this.run('DELETE FROM asset_alt WHERE workspace_id = ? AND asset_id = ? AND locale = ?', [
        workspaceId,
        assetId,
        locale
      ]).changes === 1
    );
  }

  async countAssets(workspaceId: string) {
    const row = this.get<{ unused: number; duplicates: number }>(
      `SELECT
         COALESCE(SUM(NOT EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id)), 0) AS unused,
         COALESCE(SUM(a.duplicate_of IS NOT NULL), 0) AS duplicates
       FROM asset a WHERE a.workspace_id = ?`,
      [workspaceId]
    )!;
    return { unused: row.unused, possibleDuplicates: row.duplicates };
  }

  async findAssetBySha256(workspaceId: string, sha256: string, excludeId: string | null) {
    return this.get(
      `SELECT id, name FROM asset
       WHERE workspace_id = ? AND sha256 = ? AND id IS NOT ?
       ORDER BY created_at, id LIMIT 1`,
      [workspaceId, sha256, excludeId],
      row => ({ id: row['id'] as string, name: row['name'] as string })
    );
  }

  async listPhashes(workspaceId: string, excludeId: string | null) {
    return this.all(
      `SELECT id, name, phash FROM asset
       WHERE workspace_id = ? AND phash IS NOT NULL AND id IS NOT ?
       ORDER BY created_at, id`,
      [workspaceId, excludeId],
      row => ({
        id: row['id'] as string,
        name: row['name'] as string,
        phash: row['phash'] as string
      })
    );
  }

  async listImagesWithoutPhash(workspaceId: string, limit: number) {
    return this.all(
      `${SELECT} WHERE a.workspace_id = ? AND a.kind = 'image' AND a.phash IS NULL
       ORDER BY a.created_at, a.id LIMIT ?`,
      [workspaceId, limit],
      mapAsset
    ).map(assetOf);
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
    this.run(
      `UPDATE asset SET phash = ?, duplicate_of = ?, duplicate_kind = ?
       WHERE workspace_id = ? AND id = ?`,
      [info.phash, info.duplicate_of, info.duplicate_kind, workspaceId, id]
    );
  }

  async dismissDuplicate(workspaceId: string, id: string) {
    return (
      this.run(
        `UPDATE asset SET duplicate_dismissed = 1, duplicate_of = NULL, duplicate_kind = NULL
         WHERE workspace_id = ? AND id = ?`,
        [workspaceId, id]
      ).changes === 1
    );
  }

  async deleteUnusedAssets(workspaceId: string, ids: readonly string[]) {
    const deleted: AssetDb[] = [];
    for (const id of new Set(ids)) {
      const asset = await this.getAsset(workspaceId, id);
      if (asset === null || asset.usage_count > 0) continue;
      this.run('DELETE FROM asset WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
      deleted.push(assetOf(asset));
    }
    return deleted;
  }

  async listTags(workspaceId: string) {
    return this.all(
      `SELECT t.tag, COUNT(*) AS count FROM asset_tag t JOIN asset a ON a.id = t.asset_id
       WHERE a.workspace_id = ? GROUP BY t.tag ORDER BY t.tag`,
      [workspaceId],
      row => ({ tag: row['tag'] as string, count: row['count'] as number })
    );
  }

  private insertTags(assetId: string, tags: string[]) {
    for (const tag of new Set(tags)) {
      this.run('INSERT INTO asset_tag (asset_id, tag) VALUES (?, ?)', [assetId, tag]);
    }
  }
}
