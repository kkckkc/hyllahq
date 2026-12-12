import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const SELECT = `
  SELECT a.*, u.display_name AS created_by_name,
    (SELECT COUNT(*) FROM asset_link l WHERE l.asset_id = a.id) AS usage_count,
    (SELECT json_group_array(tag) FROM (SELECT tag FROM asset_tag WHERE asset_id = a.id ORDER BY tag))
      AS tags
  FROM asset a LEFT JOIN app_user u ON u.id = a.created_by`;

// white_background belongs to asset delivery, which reads and writes it
const mapAsset = ({ white_background: _white, ...row }: Record<string, unknown>): AssetRowDb =>
  ({
    ...row,
    has_thumbnail: row['has_thumbnail'] === 1,
    tags: JSON.parse(row['tags'] as string) as string[],
    created_at: new Date(row['created_at'] as string),
    updated_at: new Date(row['updated_at'] as string)
  }) as AssetRowDb;

const mapFile = (row: Record<string, unknown>): AssetLocaleFileDb => ({
  ...(row as unknown as AssetLocaleFileDb),
  created_at: new Date(row['created_at'] as string)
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
    clauses.push(
      `EXISTS (SELECT 1 FROM asset_link l WHERE l.asset_id = a.id AND a.kind = 'image'
         AND NOT EXISTS (SELECT 1 FROM asset_link_alt t WHERE t.workspace_id = l.workspace_id
           AND t.link_id = l.id AND t.locale = ?))`
    );
    params.push(filter.missingAltLocale);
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
         expires_at, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        asset.created_by,
        asset.updated_by,
        asset.created_at.toISOString(),
        asset.updated_at.toISOString()
      ]
    );
    this.insertTags(asset.id, asset.tags);
  }

  async updateAsset(asset: AssetDb) {
    const changed =
      this.run(
        `UPDATE asset SET kind = ?, name = ?, content_type = ?, size = ?, sha256 = ?, file_key = ?,
           width = ?, height = ?, duration_ms = ?, has_thumbnail = ?, source = ?, licence = ?,
           licence_holder = ?, licence_note = ?, expires_at = ?, updated_by = ?, updated_at = ?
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
          asset.has_thumbnail ? 1 : 0,
          asset.source,
          asset.licence,
          asset.licence_holder,
          asset.licence_note,
          asset.expires_at,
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

  async deleteAsset(workspaceId: string, id: string) {
    const asset = await this.getAsset(workspaceId, id);
    if (asset === null) return null;
    this.run('DELETE FROM asset WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
    const { created_by_name: _, usage_count: __, ...deleted } = asset;
    return deleted;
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
      `INSERT INTO asset_locale_file (workspace_id, id, asset_id, purpose, locale, file_key,
         content_type, size, sha256, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        file.workspace_id,
        file.id,
        file.asset_id,
        file.purpose,
        file.locale,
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
