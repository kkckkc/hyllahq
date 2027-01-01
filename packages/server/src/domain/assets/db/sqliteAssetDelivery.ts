import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AssetDeliveryDatabase,
  AssetRenditionDb,
  ChannelAssetConfigDb,
  ChannelAssetRuleDb,
  ChannelRenditionDb,
  RetiredFileDb,
  RetiredRenditionDb
} from './assetDeliveryDatabase';

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

const mapRendition = (row: Record<string, unknown>): AssetRenditionDb => ({
  ...(row as unknown as AssetRenditionDb),
  created_at: new Date(row['created_at'] as string)
});

const mapRetired = (row: Record<string, unknown>): RetiredRenditionDb => ({
  ...mapRendition(row),
  retired_at: new Date(row['retired_at'] as string)
});

const mapRetiredFile = (row: Record<string, unknown>): RetiredFileDb => ({
  ...(row as RetiredFileDb),
  retired_at: new Date(row['retired_at'] as string)
});

export class SqliteAssetDeliveryDatabase
  extends SqliteDatabaseBase
  implements AssetDeliveryDatabase
{
  async listLinkChannels(workspaceId: string, linkIds: readonly string[]) {
    if (linkIds.length === 0) return [];
    return this.all(
      `SELECT link_id, channel_code FROM asset_link_channel
       WHERE workspace_id = ? AND link_id IN (${marks(linkIds)}) ORDER BY link_id, channel_code`,
      [workspaceId, ...linkIds],
      row => ({ link_id: row['link_id'] as string, channel_code: row['channel_code'] as string })
    );
  }

  async listLinksOfChannel(workspaceId: string, channel: string) {
    const rows = this.all(
      `SELECT link_id, channel_code FROM asset_link_channel
       WHERE workspace_id = ? AND link_id IN (
         SELECT link_id FROM asset_link_channel WHERE workspace_id = ? AND channel_code = ?)
       ORDER BY link_id, channel_code`,
      [workspaceId, workspaceId, channel],
      row => ({ link_id: row['link_id'] as string, channel_code: row['channel_code'] as string })
    );
    return [...Map.groupBy(rows, row => row.link_id)].map(([link_id, links]) => ({
      link_id,
      channels: links.map(row => row.channel_code)
    }));
  }

  async setLinkChannels(workspaceId: string, linkId: string, channels: readonly string[]) {
    this.run('DELETE FROM asset_link_channel WHERE workspace_id = ? AND link_id = ?', [
      workspaceId,
      linkId
    ]);
    for (const channel of new Set(channels)) {
      this.run(
        'INSERT INTO asset_link_channel (workspace_id, link_id, channel_code) VALUES (?, ?, ?)',
        [workspaceId, linkId, channel]
      );
    }
  }

  private configs(workspaceId: string, channel?: string): ChannelAssetConfigDb[] {
    const only = channel === undefined ? '' : ' AND channel_code = ?';
    const params = channel === undefined ? [workspaceId] : [workspaceId, channel];
    const byChannel = new Map<string, ChannelAssetConfigDb>();
    const configOf = (code: string) => {
      const config = byChannel.get(code) ?? {
        channel_code: code,
        video: 'file' as const,
        document: 'file' as const,
        renditions: [],
        rules: [],
        public_images: false
      };
      byChannel.set(code, config);
      return config;
    };
    for (const row of this.all(
      `SELECT * FROM channel_asset_delivery WHERE workspace_id = ?${only}`,
      params,
      row => row
    )) {
      Object.assign(configOf(row['channel_code'] as string), {
        video: row['video'],
        document: row['document'],
        public_images: row['public_images'] === 1
      });
    }
    for (const row of this.all(
      `SELECT * FROM channel_rendition WHERE workspace_id = ?${only} ORDER BY channel_code, position`,
      params,
      row => row
    )) {
      const { workspace_id: _w, channel_code, position: _p, ...rendition } = row;
      configOf(channel_code as string).renditions.push(rendition as ChannelRenditionDb);
    }
    for (const row of this.all(
      `SELECT * FROM channel_asset_rule WHERE workspace_id = ?${only} ORDER BY channel_code, position`,
      params,
      row => row
    )) {
      configOf(row['channel_code'] as string).rules.push({
        id: row['id'],
        type: row['type'],
        role_code: row['role_code'],
        count: row['count']
      } as ChannelAssetRuleDb);
    }
    return [...byChannel.values()];
  }

  async getChannelConfig(workspaceId: string, channel: string) {
    return (
      this.configs(workspaceId, channel)[0] ?? {
        channel_code: channel,
        video: 'file',
        document: 'file',
        renditions: [],
        rules: [],
        public_images: false
      }
    );
  }

  async listChannelConfigs(workspaceId: string) {
    return this.configs(workspaceId);
  }

  async replaceChannelConfig(workspaceId: string, config: ChannelAssetConfigDb) {
    const where = [workspaceId, config.channel_code];
    for (const table of ['channel_asset_delivery', 'channel_rendition', 'channel_asset_rule']) {
      this.run(`DELETE FROM ${table} WHERE workspace_id = ? AND channel_code = ?`, where);
    }
    this.run(
      `INSERT INTO channel_asset_delivery (workspace_id, channel_code, video, document, public_images)
       VALUES (?, ?, ?, ?, ?)`,
      [
        workspaceId,
        config.channel_code,
        config.video,
        config.document,
        config.public_images ? 1 : 0
      ]
    );
    for (const [position, r] of config.renditions.entries()) {
      this.run(
        `INSERT INTO channel_rendition
           (workspace_id, channel_code, code, format, max_width, max_height, fit, quality, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          workspaceId,
          config.channel_code,
          r.code,
          r.format,
          r.max_width,
          r.max_height,
          r.fit,
          r.quality,
          position
        ]
      );
    }
    for (const [position, rule] of config.rules.entries()) {
      this.run(
        `INSERT INTO channel_asset_rule
           (workspace_id, channel_code, id, type, role_code, count, position)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [workspaceId, config.channel_code, rule.id, rule.type, rule.role_code, rule.count, position]
      );
    }
  }

  async listRenditions(
    workspaceId: string,
    filter: { assetIds?: readonly string[]; channel?: string }
  ) {
    if (filter.assetIds?.length === 0) return [];
    const params: unknown[] = [workspaceId];
    let where = '';
    if (filter.assetIds !== undefined) {
      where += ` AND asset_id IN (${marks(filter.assetIds)})`;
      params.push(...filter.assetIds);
    }
    if (filter.channel !== undefined) {
      where += ' AND channel_code = ?';
      params.push(filter.channel);
    }
    return this.all(
      `SELECT * FROM asset_rendition WHERE workspace_id = ?${where}
       ORDER BY asset_id, channel_code, rendition_code`,
      params,
      mapRendition
    );
  }

  async getRenditionByFile(workspaceId: string, fileKey: string) {
    return this.get(
      `SELECT workspace_id, asset_id, channel_code, rendition_code, file_key,
         content_type, width, height, size, source_sha256, spec, created_at
       FROM asset_rendition WHERE workspace_id = ? AND file_key = ?
       UNION ALL
       SELECT workspace_id, asset_id, channel_code, rendition_code, file_key,
         content_type, width, height, size, source_sha256, spec, created_at
       FROM asset_rendition_retired WHERE workspace_id = ? AND file_key = ?`,
      [workspaceId, fileKey, workspaceId, fileKey],
      mapRendition
    );
  }

  async upsertRendition(r: AssetRenditionDb) {
    this.run(
      `INSERT INTO asset_rendition (workspace_id, asset_id, channel_code, rendition_code, file_key,
         content_type, width, height, size, source_sha256, spec, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (asset_id, channel_code, rendition_code) DO UPDATE SET
         file_key = excluded.file_key, content_type = excluded.content_type,
         width = excluded.width, height = excluded.height, size = excluded.size,
         source_sha256 = excluded.source_sha256, spec = excluded.spec,
         created_at = excluded.created_at`,
      [
        r.workspace_id,
        r.asset_id,
        r.channel_code,
        r.rendition_code,
        r.file_key,
        r.content_type,
        r.width,
        r.height,
        r.size,
        r.source_sha256,
        r.spec,
        r.created_at.toISOString()
      ]
    );
  }

  async deleteRendition(workspaceId: string, assetId: string, channel: string, code: string) {
    return (
      this.run(
        `DELETE FROM asset_rendition
         WHERE workspace_id = ? AND asset_id = ? AND channel_code = ? AND rendition_code = ?`,
        [workspaceId, assetId, channel, code]
      ).changes === 1
    );
  }

  async retireRendition(r: AssetRenditionDb, at: Date) {
    this.run(
      `INSERT INTO asset_rendition_retired (workspace_id, asset_id, channel_code, rendition_code,
         file_key, content_type, width, height, size, source_sha256, spec, created_at, retired_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (file_key) DO UPDATE SET asset_id = excluded.asset_id`,
      [
        r.workspace_id,
        r.asset_id,
        r.channel_code,
        r.rendition_code,
        r.file_key,
        r.content_type,
        r.width,
        r.height,
        r.size,
        r.source_sha256,
        r.spec,
        r.created_at.toISOString(),
        at.toISOString()
      ]
    );
  }

  async listRetiredRenditions(
    workspaceId: string,
    { assetIds, channel }: { assetIds?: readonly string[]; channel?: string }
  ) {
    return this.all(
      `SELECT * FROM asset_rendition_retired WHERE workspace_id = ?
         AND (? IS NULL OR asset_id IN (SELECT value FROM json_each(?)))
         AND (? IS NULL OR channel_code = ?) ORDER BY retired_at, file_key`,
      [
        workspaceId,
        assetIds === undefined ? null : 1,
        JSON.stringify(assetIds ?? []),
        channel ?? null,
        channel ?? null
      ],
      mapRetired
    );
  }

  async listRetiredBefore(before: Date) {
    return this.all(
      `SELECT * FROM asset_rendition_retired WHERE retired_at < ?
       ORDER BY workspace_id, channel_code, file_key`,
      [before.toISOString()],
      mapRetired
    );
  }

  async deleteRetiredRendition(workspaceId: string, fileKey: string) {
    this.run('DELETE FROM asset_rendition_retired WHERE workspace_id = ? AND file_key = ?', [
      workspaceId,
      fileKey
    ]);
  }

  async retireFile({ workspace_id, asset_id, scope, file_key, retired_at }: RetiredFileDb) {
    this.run(
      `INSERT INTO asset_file_retired (workspace_id, asset_id, scope, file_key, retired_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (file_key) DO UPDATE SET asset_id = excluded.asset_id`,
      [workspace_id, asset_id, scope, file_key, retired_at.toISOString()]
    );
  }

  async listRetiredFiles(workspaceId: string, assetIds: readonly string[]) {
    return this.all(
      `SELECT * FROM asset_file_retired WHERE workspace_id = ?
         AND asset_id IN (SELECT value FROM json_each(?)) ORDER BY retired_at, file_key`,
      [workspaceId, JSON.stringify(assetIds)],
      mapRetiredFile
    );
  }

  async listRetiredFilesBefore(before: Date) {
    return this.all(
      'SELECT * FROM asset_file_retired WHERE retired_at < ? ORDER BY workspace_id, file_key',
      [before.toISOString()],
      mapRetiredFile
    );
  }

  async deleteRetiredFile(workspaceId: string, fileKey: string) {
    this.run('DELETE FROM asset_file_retired WHERE workspace_id = ? AND file_key = ?', [
      workspaceId,
      fileKey
    ]);
  }

  async listImageAssetIds(workspaceId: string) {
    return this.all(
      "SELECT id FROM asset WHERE workspace_id = ? AND kind = 'image' ORDER BY id",
      [workspaceId],
      row => row['id'] as string
    );
  }

  async listWhiteBackground(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return new Map<string, boolean>();
    const rows = this.all(
      `SELECT id, white_background FROM asset
       WHERE workspace_id = ? AND id IN (${marks(assetIds)}) AND white_background IS NOT NULL`,
      [workspaceId, ...assetIds],
      row => [row['id'] as string, row['white_background'] === 1] as const
    );
    return new Map(rows);
  }

  async setWhiteBackground(workspaceId: string, assetId: string, white: boolean | null) {
    this.run('UPDATE asset SET white_background = ? WHERE workspace_id = ? AND id = ?', [
      white === null ? null : white ? 1 : 0,
      workspaceId,
      assetId
    ]);
  }
}
