import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AssetDeliveryDatabase,
  AssetRenditionDb,
  ChannelAssetConfigDb,
  ChannelAssetRuleDb,
  ChannelRenditionDb,
  RetiredFileDb,
  RetiredRenditionDb
} from './assetDeliveryDatabase';

// size is a BIGINT, which the driver returns as a string
const mapRendition = (row: AssetRenditionDb): AssetRenditionDb => ({
  ...row,
  size: Number(row.size)
});

const mapRetired = (row: RetiredRenditionDb): RetiredRenditionDb => ({
  ...row,
  size: Number(row.size)
});

type Row = Record<string, unknown>;

export class PostgresAssetDeliveryDatabase
  extends PostgresDatabaseBase
  implements AssetDeliveryDatabase
{
  async listLinkChannels(workspaceId: string, linkIds: readonly string[]) {
    if (linkIds.length === 0) return [];
    const rows = await this.sql<{ link_id: string; channel_code: string }[]>`
      SELECT link_id, channel_code FROM asset_link_channel
      WHERE workspace_id = ${workspaceId} AND link_id = ANY (${[...linkIds]}::text[])
      ORDER BY link_id, channel_code
    `.catch(normalizePostgresError);
    return rows.map(row => ({ link_id: row.link_id, channel_code: row.channel_code }));
  }

  async listLinksOfChannel(workspaceId: string, channel: string) {
    const rows = await this.sql<{ link_id: string; channel_code: string }[]>`
      SELECT link_id, channel_code FROM asset_link_channel
      WHERE workspace_id = ${workspaceId} AND link_id IN (
        SELECT link_id FROM asset_link_channel
        WHERE workspace_id = ${workspaceId} AND channel_code = ${channel})
      ORDER BY link_id, channel_code
    `.catch(normalizePostgresError);
    return [...Map.groupBy(rows, row => row.link_id)].map(([link_id, links]) => ({
      link_id,
      channels: links.map(row => row.channel_code)
    }));
  }

  async setLinkChannels(workspaceId: string, linkId: string, channels: readonly string[]) {
    await this.sql`
      DELETE FROM asset_link_channel WHERE workspace_id = ${workspaceId} AND link_id = ${linkId}
    `.catch(normalizePostgresError);
    for (const channel of new Set(channels)) {
      await this.sql`
        INSERT INTO asset_link_channel (workspace_id, link_id, channel_code)
        VALUES (${workspaceId}, ${linkId}, ${channel})
      `.catch(normalizePostgresError);
    }
  }

  private async configs(workspaceId: string, channel?: string): Promise<ChannelAssetConfigDb[]> {
    const only = (column: string) =>
      channel === undefined ? this.sql`` : this.sql`AND ${this.sql(column)} = ${channel}`;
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
    const delivery = await this.sql<Row[]>`
      SELECT * FROM channel_asset_delivery WHERE workspace_id = ${workspaceId} ${only('channel_code')}
    `.catch(normalizePostgresError);
    for (const row of delivery) {
      Object.assign(configOf(row['channel_code'] as string), {
        video: row['video'],
        document: row['document'],
        public_images: row['public_images']
      });
    }
    const renditions = await this.sql<Row[]>`
      SELECT * FROM channel_rendition WHERE workspace_id = ${workspaceId} ${only('channel_code')}
      ORDER BY channel_code, position
    `.catch(normalizePostgresError);
    for (const row of renditions) {
      const { workspace_id: _w, channel_code, position: _p, ...rendition } = row;
      configOf(channel_code as string).renditions.push(rendition as ChannelRenditionDb);
    }
    const rules = await this.sql<Row[]>`
      SELECT * FROM channel_asset_rule WHERE workspace_id = ${workspaceId} ${only('channel_code')}
      ORDER BY channel_code, position
    `.catch(normalizePostgresError);
    for (const row of rules) {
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
      (await this.configs(workspaceId, channel))[0] ?? {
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
    const channel = config.channel_code;
    await this.sql`
      DELETE FROM channel_asset_delivery
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channel}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_rendition WHERE workspace_id = ${workspaceId} AND channel_code = ${channel}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM channel_asset_rule WHERE workspace_id = ${workspaceId} AND channel_code = ${channel}
    `.catch(normalizePostgresError);
    await this.sql`
      INSERT INTO channel_asset_delivery (workspace_id, channel_code, video, document, public_images)
      VALUES (${workspaceId}, ${channel}, ${config.video}, ${config.document}, ${config.public_images})
    `.catch(normalizePostgresError);
    for (const [position, r] of config.renditions.entries()) {
      await this.sql`
        INSERT INTO channel_rendition
          (workspace_id, channel_code, code, format, max_width, max_height, fit, quality, position)
        VALUES (${workspaceId}, ${channel}, ${r.code}, ${r.format}, ${r.max_width}, ${r.max_height},
                ${r.fit}, ${r.quality}, ${position})
      `.catch(normalizePostgresError);
    }
    for (const [position, rule] of config.rules.entries()) {
      await this.sql`
        INSERT INTO channel_asset_rule (workspace_id, channel_code, id, type, role_code, count, position)
        VALUES (${workspaceId}, ${channel}, ${rule.id}, ${rule.type}, ${rule.role_code},
                ${rule.count}, ${position})
      `.catch(normalizePostgresError);
    }
  }

  async listRenditions(
    workspaceId: string,
    filter: { assetIds?: readonly string[]; channel?: string }
  ) {
    if (filter.assetIds?.length === 0) return [];
    const rows = await this.sql<AssetRenditionDb[]>`
      SELECT * FROM asset_rendition WHERE workspace_id = ${workspaceId}
      ${filter.assetIds === undefined ? this.sql`` : this.sql`AND asset_id = ANY (${[...filter.assetIds]}::text[])`}
      ${filter.channel === undefined ? this.sql`` : this.sql`AND channel_code = ${filter.channel}`}
      ORDER BY asset_id, channel_code, rendition_code
    `.catch(normalizePostgresError);
    return rows.map(mapRendition);
  }

  async getRenditionByFile(workspaceId: string, fileKey: string) {
    const [row] = await this.sql<AssetRenditionDb[]>`
      SELECT workspace_id, asset_id, channel_code, rendition_code, file_key,
         content_type, width, height, size, source_sha256, spec, created_at
      FROM asset_rendition WHERE workspace_id = ${workspaceId} AND file_key = ${fileKey}
      UNION ALL
      SELECT workspace_id, asset_id, channel_code, rendition_code, file_key,
         content_type, width, height, size, source_sha256, spec, created_at
      FROM asset_rendition_retired WHERE workspace_id = ${workspaceId} AND file_key = ${fileKey}
    `.catch(normalizePostgresError);
    return row ? mapRendition(row) : null;
  }

  async upsertRendition(r: AssetRenditionDb) {
    await this.sql`
      INSERT INTO asset_rendition ${this.sql(r)}
      ON CONFLICT (asset_id, channel_code, rendition_code) DO UPDATE SET
        file_key = EXCLUDED.file_key, content_type = EXCLUDED.content_type,
        width = EXCLUDED.width, height = EXCLUDED.height, size = EXCLUDED.size,
        source_sha256 = EXCLUDED.source_sha256, spec = EXCLUDED.spec,
        created_at = EXCLUDED.created_at
    `.catch(normalizePostgresError);
  }

  async deleteRendition(workspaceId: string, assetId: string, channel: string, code: string) {
    const rows = await this.sql`
      DELETE FROM asset_rendition
      WHERE workspace_id = ${workspaceId} AND asset_id = ${assetId}
        AND channel_code = ${channel} AND rendition_code = ${code}
      RETURNING asset_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async retireRendition(rendition: AssetRenditionDb, at: Date) {
    const row: RetiredRenditionDb = { ...rendition, retired_at: at };
    await this.sql`
      INSERT INTO asset_rendition_retired ${this.sql(row)}
      ON CONFLICT (file_key) DO UPDATE SET asset_id = EXCLUDED.asset_id
    `.catch(normalizePostgresError);
  }

  async listRetiredRenditions(
    workspaceId: string,
    { assetIds, channel }: { assetIds?: readonly string[]; channel?: string }
  ) {
    const rows = await this.sql<RetiredRenditionDb[]>`
      SELECT * FROM asset_rendition_retired WHERE workspace_id = ${workspaceId}
      ${assetIds === undefined ? this.sql`` : this.sql`AND asset_id = ANY (${[...assetIds]}::text[])`}
      ${channel === undefined ? this.sql`` : this.sql`AND channel_code = ${channel}`}
      ORDER BY retired_at, file_key
    `.catch(normalizePostgresError);
    return rows.map(mapRetired);
  }

  async listRetiredBefore(before: Date) {
    const rows = await this.sql<RetiredRenditionDb[]>`
      SELECT * FROM asset_rendition_retired WHERE retired_at < ${before}
      ORDER BY workspace_id, channel_code, file_key
    `.catch(normalizePostgresError);
    return rows.map(mapRetired);
  }

  async deleteRetiredRendition(workspaceId: string, fileKey: string) {
    await this.sql`
      DELETE FROM asset_rendition_retired
      WHERE workspace_id = ${workspaceId} AND file_key = ${fileKey}
    `.catch(normalizePostgresError);
  }

  async retireFile(file: RetiredFileDb) {
    await this.sql`
      INSERT INTO asset_file_retired ${this.sql(file)}
      ON CONFLICT (file_key) DO UPDATE SET asset_id = EXCLUDED.asset_id
    `.catch(normalizePostgresError);
  }

  async listRetiredFiles(workspaceId: string, assetIds: readonly string[]) {
    return [
      ...(await this.sql<RetiredFileDb[]>`
        SELECT * FROM asset_file_retired WHERE workspace_id = ${workspaceId}
          AND asset_id = ANY (${[...assetIds]}::text[]) ORDER BY retired_at, file_key
      `.catch(normalizePostgresError))
    ];
  }

  async listRetiredFilesBefore(before: Date) {
    return [
      ...(await this.sql<RetiredFileDb[]>`
        SELECT * FROM asset_file_retired WHERE retired_at < ${before}
        ORDER BY workspace_id, file_key
      `.catch(normalizePostgresError))
    ];
  }

  async deleteRetiredFile(workspaceId: string, fileKey: string) {
    await this.sql`
      DELETE FROM asset_file_retired
      WHERE workspace_id = ${workspaceId} AND file_key = ${fileKey}
    `.catch(normalizePostgresError);
  }

  async listImageAssetIds(workspaceId: string) {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM asset WHERE workspace_id = ${workspaceId} AND kind = 'image' ORDER BY id
    `.catch(normalizePostgresError);
    return rows.map(row => row.id);
  }

  async listWhiteBackground(workspaceId: string, assetIds: readonly string[]) {
    if (assetIds.length === 0) return new Map<string, boolean>();
    const rows = await this.sql<{ id: string; white_background: boolean }[]>`
      SELECT id, white_background FROM asset
      WHERE workspace_id = ${workspaceId} AND id = ANY (${[...assetIds]}::text[])
        AND white_background IS NOT NULL
    `.catch(normalizePostgresError);
    return new Map(rows.map(row => [row.id, row.white_background]));
  }

  async setWhiteBackground(workspaceId: string, assetId: string, white: boolean | null) {
    await this.sql`
      UPDATE asset SET white_background = ${white}
      WHERE workspace_id = ${workspaceId} AND id = ${assetId}
    `.catch(normalizePostgresError);
  }
}
