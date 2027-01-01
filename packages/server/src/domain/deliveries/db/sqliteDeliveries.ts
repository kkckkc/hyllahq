import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  DeliveredAssetFileDb,
  DeliveriesDatabase,
  DeliveryBaselineDb,
  DeliveryRunDb,
  DeliveryTargetDb,
  GdsnItemDb,
  GdsnResponseDb,
  AmazonItemDb,
  AmazonProductTypeDb,
  MerchantItemDb,
  TargetHoldingDb
} from './deliveriesDatabase';

const date = (value: unknown) => (value == null ? null : new Date(value as string));
const iso = (value: Date | null) => value?.toISOString() ?? null;
const json = (value: unknown) => (value == null ? null : JSON.stringify(value));
const parse = (value: unknown) => (value == null ? null : JSON.parse(value as string));

export const mapTarget = (row: Record<string, unknown>): DeliveryTargetDb => ({
  ...(row as unknown as DeliveryTargetDb),
  config: parse(row['config']),
  validation_rules: parse(row['validation_rules']),
  output_template: parse(row['output_template']),
  gdsn: parse(row['gdsn']),
  amazon: parse(row['amazon']),
  merchant: parse(row['merchant']),
  fast_path: parse(row['fast_path']),
  renamed_fields: parse(row['renamed_fields']),
  enabled: row['enabled'] === 1,
  reach: parse(row['reach']),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapGdsnItem = (row: Record<string, unknown>): GdsnItemDb => ({
  ...(row as unknown as GdsnItemDb),
  data: parse(row['data']),
  accepted: row['accepted'] === 1,
  rejection_ids: parse(row['rejection_ids']),
  sent_at: new Date(row['sent_at'] as string)
});

const mapAmazonItem = (row: Record<string, unknown>): AmazonItemDb => ({
  ...(row as unknown as AmazonItemDb),
  issues: parse(row['issues']),
  rejection_ids: parse(row['rejection_ids']),
  sent_at: new Date(row['sent_at'] as string),
  checked_at: date(row['checked_at'])
});

const mapMerchantItem = (row: Record<string, unknown>): MerchantItemDb => ({
  ...(row as unknown as MerchantItemDb),
  issues: parse(row['issues']),
  rejection_ids: parse(row['rejection_ids']),
  sent_at: new Date(row['sent_at'] as string),
  checked_at: date(row['checked_at'])
});

export const mapRun = (row: Record<string, unknown>): DeliveryRunDb => ({
  ...(row as unknown as DeliveryRunDb),
  validation_reach: parse(row['validation_reach']),
  delist: row['delist'] === 1,
  fast_path: row['fast_path'] === 1,
  assets_only: row['assets_only'] === 1,
  created_at: new Date(row['created_at'] as string),
  started_at: date(row['started_at']),
  finished_at: date(row['finished_at'])
});

export class SqliteDeliveriesDatabase extends SqliteDatabaseBase implements DeliveriesDatabase {
  async listTargets(workspaceId: string, channelCode: string) {
    return this.all(
      'SELECT * FROM delivery_target WHERE workspace_id = ? AND channel_code = ? ORDER BY name, id',
      [workspaceId, channelCode],
      mapTarget
    );
  }

  async listUndecidedTargets(workspaceId: string) {
    return this.all(
      `SELECT * FROM delivery_target WHERE workspace_id = ? AND follows IS NULL
       ORDER BY channel_code, name, id`,
      [workspaceId],
      mapTarget
    );
  }

  async getTarget(workspaceId: string, channelCode: string, id: string) {
    return this.get(
      'SELECT * FROM delivery_target WHERE workspace_id = ? AND channel_code = ? AND id = ?',
      [workspaceId, channelCode, id],
      mapTarget
    );
  }

  async getTargetById(id: string) {
    return this.get('SELECT * FROM delivery_target WHERE id = ?', [id], mapTarget);
  }

  async createTarget(target: DeliveryTargetDb) {
    this.run(
      `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
         config, secret_encrypted, enabled, owner_user_id, reach,
         created_at, updated_at, validation_rules, output_template, gdsn, amazon, fast_path, merchant,
         follows, renamed_fields, send, assets, assets_folder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        target.id,
        target.workspace_id,
        target.channel_code,
        target.name,
        target.method,
        target.format,
        target.locale,
        json(target.config),
        target.secret_encrypted,
        target.enabled ? 1 : 0,
        target.owner_user_id,
        json(target.reach),
        target.created_at.toISOString(),
        target.updated_at.toISOString(),
        json(target.validation_rules),
        json(target.output_template),
        json(target.gdsn),
        json(target.amazon),
        json(target.fast_path),
        json(target.merchant),
        target.follows,
        json(target.renamed_fields ?? null),
        target.send,
        target.assets,
        target.assets_folder
      ]
    );
  }

  async updateTarget(target: DeliveryTargetDb) {
    return (
      this.run(
        `UPDATE delivery_target SET name = ?, method = ?, format = ?, locale = ?, config = ?,
           secret_encrypted = ?, enabled = ?, owner_user_id = ?, reach = ?,
           updated_at = ?, validation_rules = ?, output_template = ?,
           gdsn = ?, amazon = ?, fast_path = ?, merchant = ?, follows = ?,
           renamed_fields = ?, send = ?, assets = ?, assets_folder = ?
         WHERE workspace_id = ? AND channel_code = ? AND id = ?`,
        [
          target.name,
          target.method,
          target.format,
          target.locale,
          json(target.config),
          target.secret_encrypted,
          target.enabled ? 1 : 0,
          target.owner_user_id,
          json(target.reach),
          target.updated_at.toISOString(),
          json(target.validation_rules),
          json(target.output_template),
          json(target.gdsn),
          json(target.amazon),
          json(target.fast_path),
          json(target.merchant),
          target.follows,
          json(target.renamed_fields ?? null),
          target.send,
          target.assets,
          target.assets_folder,
          target.workspace_id,
          target.channel_code,
          target.id
        ]
      ).changes === 1
    );
  }

  async deleteTarget(workspaceId: string, channelCode: string, id: string) {
    return (
      this.run(
        'DELETE FROM delivery_target WHERE workspace_id = ? AND channel_code = ? AND id = ?',
        [workspaceId, channelCode, id]
      ).changes === 1
    );
  }

  async createRun(run: DeliveryRunDb) {
    this.run(
      `INSERT INTO delivery_run (id, target_id, release_id, job_run_id, trigger_kind, status, records, bytes,
         file_id, error, created_at, started_at, finished_at, rejected_records, validation_reach,
         delist, fast_path, history_sequence, live_run_id, reason, content_hash, written_path,
         content, removed_records, assets_only, assets_uploaded, assets_bytes, assets_skipped,
         assets_failed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.target_id,
        run.release_id,
        run.job_run_id,
        run.trigger_kind,
        run.status,
        run.records,
        run.bytes,
        run.file_id,
        run.error,
        run.created_at.toISOString(),
        iso(run.started_at),
        iso(run.finished_at),
        run.rejected_records,
        json(run.validation_reach),
        run.delist ? 1 : 0,
        run.fast_path ? 1 : 0,
        run.history_sequence,
        run.live_run_id,
        run.reason,
        run.content_hash,
        run.written_path,
        run.content,
        run.removed_records,
        run.assets_only ? 1 : 0,
        run.assets_uploaded,
        run.assets_bytes,
        run.assets_skipped,
        run.assets_failed
      ]
    );
  }

  async getRun(targetId: string, id: string) {
    return this.get(
      'SELECT * FROM delivery_run WHERE target_id = ? AND id = ?',
      [targetId, id],
      mapRun
    );
  }

  async getRunByJobRun(jobRunId: string) {
    return this.get('SELECT * FROM delivery_run WHERE job_run_id = ?', [jobRunId], mapRun);
  }

  async updateRun(run: DeliveryRunDb) {
    this.run(
      `UPDATE delivery_run SET status = ?, records = ?, bytes = ?, file_id = ?, error = ?,
         started_at = ?, finished_at = ?, rejected_records = ?, validation_reach = ?,
         history_sequence = ?, reason = ?, content_hash = ?, written_path = ?,
         content = ?, removed_records = ?, assets_uploaded = ?, assets_bytes = ?,
         assets_skipped = ?, assets_failed = ?
       WHERE id = ?`,
      [
        run.status,
        run.records,
        run.bytes,
        run.file_id,
        run.error,
        iso(run.started_at),
        iso(run.finished_at),
        run.rejected_records,
        json(run.validation_reach),
        run.history_sequence,
        run.reason,
        run.content_hash,
        run.written_path,
        run.content,
        run.removed_records,
        run.assets_uploaded,
        run.assets_bytes,
        run.assets_skipped,
        run.assets_failed,
        run.id
      ]
    );
  }

  async replaceRejections(runId: string, rejections: readonly DeliveryRejection[]) {
    this.run('DELETE FROM delivery_rejection WHERE run_id = ?', [runId]);
    if (rejections.length > 0) {
      this.run(
        'INSERT INTO delivery_rejection (run_id, position, details) SELECT ?, key, value FROM json_each(?)',
        [runId, json(rejections)]
      );
    }
  }

  async listRejections(runId: string, limit: number, offset: number) {
    return this.all(
      'SELECT details FROM delivery_rejection WHERE run_id = ? ORDER BY position LIMIT ? OFFSET ?',
      [runId, limit, offset],
      row => parse(row['details']) as DeliveryRejection
    );
  }

  async listRuns(targetId: string, limit: number) {
    return this.all(
      `SELECT * FROM delivery_run WHERE target_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      [targetId, limit],
      mapRun
    );
  }

  async listChannelRuns(
    workspaceId: string,
    channelCode: string,
    { offset, limit }: { offset: number; limit: number }
  ) {
    const from = `FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE t.workspace_id = ? AND t.channel_code = ?`;
    const count = this.get<{ total: number }>(`SELECT COUNT(*) AS total ${from}`, [
      workspaceId,
      channelCode
    ]);
    const runs = this.all(
      `SELECT r.* ${from} ORDER BY r.created_at DESC, r.rowid DESC LIMIT ? OFFSET ?`,
      [workspaceId, channelCode, limit, offset],
      mapRun
    );
    return { total: count?.total ?? 0, runs };
  }

  async heldRuns(workspaceId: string, channelCode: string) {
    return this.all(
      `SELECT * FROM (
         SELECT r.*, ROW_NUMBER() OVER (PARTITION BY r.target_id
                                        ORDER BY r.created_at DESC, r.rowid DESC) AS position
         FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
         WHERE t.workspace_id = ? AND t.channel_code = ? AND r.release_id IS NULL
           AND r.fast_path = 0 AND r.delist = 0 AND r.assets_only = 0
           AND r.reason IS NOT 'in_progress'
       ) WHERE position = 1 AND reason = 'paused'`,
      [workspaceId, channelCode],
      ({ position: _position, ...run }) => mapRun(run)
    );
  }

  async latestRun(targetId: string, fastPath: boolean) {
    return this.get(
      `SELECT * FROM delivery_run WHERE target_id = ? AND fast_path = ?
         AND (reason IS NULL OR reason NOT IN ('in_progress', 'paused'))
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      [targetId, fastPath ? 1 : 0],
      mapRun
    );
  }

  async comparableRun(targetId: string, runId: string) {
    return this.get(
      `SELECT * FROM delivery_run WHERE target_id = ? AND id <> ? AND fast_path = 0 AND delist = 0
         AND assets_only = 0
         AND (reason IS NULL OR reason NOT IN ('in_progress', 'paused', 'no_matches'))
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      [targetId, runId],
      mapRun
    );
  }

  async latestRunByChannel(workspaceId: string) {
    return this.all(
      `SELECT * FROM (
         SELECT r.*, t.channel_code, t.name AS target_name,
                ROW_NUMBER() OVER (PARTITION BY t.channel_code
                                   ORDER BY r.finished_at DESC, r.rowid DESC) AS position
         FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
         WHERE t.workspace_id = ? AND r.finished_at IS NOT NULL AND r.fast_path = 0
           AND r.assets_only = 0 AND (r.status = 'failed' OR r.reason IS NULL)
       ) WHERE position = 1 ORDER BY channel_code`,
      [workspaceId],
      row => {
        const { channel_code, target_name, position: _position, ...run } = row;
        return {
          channel_code: channel_code as string,
          target_name: target_name as string,
          run: mapRun(run)
        };
      }
    );
  }

  async getBaseline(targetId: string) {
    return this.get(
      'SELECT * FROM delivery_baseline WHERE target_id = ?',
      [targetId],
      row =>
        ({
          ...row,
          matched: parse(row['matched']),
          unconfirmed: parse(row['unconfirmed'])
        }) as DeliveryBaselineDb
    );
  }

  async saveBaseline(baseline: DeliveryBaselineDb) {
    const { target_id, layout, position, matched, unconfirmed, access } = baseline;
    this.run(
      `INSERT INTO delivery_baseline (target_id, layout, position, matched, unconfirmed, access)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id) DO UPDATE SET layout = excluded.layout,
         position = excluded.position, matched = excluded.matched,
         unconfirmed = excluded.unconfirmed, access = excluded.access`,
      [target_id, layout, position, json(matched), json(unconfirmed), access]
    );
  }

  async deleteBaseline(targetId: string) {
    this.run('DELETE FROM delivery_baseline WHERE target_id = ?', [targetId]);
  }

  async listAssetFiles(targetId: string, place: string) {
    return this.all(
      'SELECT * FROM delivery_asset_file WHERE target_id = ? AND place = ? ORDER BY path',
      [targetId, place],
      row =>
        ({ ...row, uploaded_at: new Date(row['uploaded_at'] as string) }) as DeliveredAssetFileDb
    );
  }

  async saveAssetFiles(files: readonly DeliveredAssetFileDb[]) {
    for (const file of files) {
      this.run(
        `INSERT INTO delivery_asset_file (target_id, path, place, size, run_id, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (target_id, path) DO UPDATE SET place = excluded.place,
           size = excluded.size, run_id = excluded.run_id, uploaded_at = excluded.uploaded_at`,
        [
          file.target_id,
          file.path,
          file.place,
          file.size,
          file.run_id,
          file.uploaded_at.toISOString()
        ]
      );
    }
  }

  async deleteAssetFiles(targetId: string) {
    this.run('DELETE FROM delivery_asset_file WHERE target_id = ?', [targetId]);
  }

  async uploadsAssets(workspaceId: string, channelCode?: string) {
    return (
      this.get(
        `SELECT 1 AS found FROM delivery_target
         WHERE workspace_id = ? AND (? IS NULL OR channel_code = ?) AND assets = 'files' LIMIT 1`,
        [workspaceId, channelCode ?? null, channelCode ?? null]
      ) !== null
    );
  }

  async getHolding(targetId: string) {
    return this.get<TargetHoldingDb>('SELECT * FROM target_holding WHERE target_id = ?', [
      targetId
    ]);
  }

  async saveHolding({ target_id, run_id, locale }: TargetHoldingDb) {
    this.run(
      `INSERT INTO target_holding (target_id, run_id, locale) VALUES (?, ?, ?)
       ON CONFLICT (target_id) DO UPDATE SET run_id = excluded.run_id,
         locale = excluded.locale`,
      [target_id, run_id, locale]
    );
  }

  async hasActiveRun(targetId: string, fastPath?: boolean) {
    // A run whose job run was cancelled or lost stays unfinished, but is not active
    return (
      this.get(
        `SELECT 1 AS found FROM delivery_run r LEFT JOIN job_run j ON j.id = r.job_run_id
         WHERE r.target_id = ? AND r.status IN ('queued', 'running')
           AND (r.job_run_id IS NULL OR j.status IN ('queued', 'running'))
           ${fastPath === undefined ? '' : `AND r.fast_path = ${fastPath ? 1 : 0}`}
         LIMIT 1`,
        [targetId]
      ) !== null
    );
  }

  async listGdsnItems(targetId: string) {
    return this.all('SELECT * FROM gdsn_item WHERE target_id = ?', [targetId], mapGdsnItem);
  }

  async listGdsnItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT * FROM gdsn_item
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY target_id, entity_id`,
      [workspaceId, json(entityIds)],
      mapGdsnItem
    );
  }

  async saveGdsnItem(item: GdsnItemDb) {
    this.run(
      `INSERT INTO gdsn_item (target_id, entity_id, workspace_id, gtin, data, content_hash, message_id, transaction_id, command, status, accepted, rejection_ids, sent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, gtin = excluded.gtin, data = excluded.data, content_hash = excluded.content_hash, message_id = excluded.message_id, transaction_id = excluded.transaction_id, command = excluded.command, status = excluded.status, accepted = excluded.accepted, rejection_ids = excluded.rejection_ids, sent_at = excluded.sent_at`,
      [
        item.target_id,
        item.entity_id,
        item.workspace_id,
        item.gtin,
        json(item.data),
        item.content_hash,
        item.message_id,
        item.transaction_id,
        item.command,
        item.status,
        item.accepted ? 1 : 0,
        json(item.rejection_ids),
        item.sent_at.toISOString()
      ]
    );
  }

  async listGdsnResponses(targetId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT * FROM gdsn_response
       WHERE target_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY entity_id, recipient_gln`,
      [targetId, json(entityIds)],
      row => ({
        ...(row as unknown as GdsnResponseDb),
        messages: parse(row['messages']),
        received_at: new Date(row['received_at'] as string)
      })
    );
  }

  async saveGdsnResponse(response: GdsnResponseDb) {
    this.run(
      `INSERT INTO gdsn_response (target_id, entity_id, recipient_gln, status, messages,
         received_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id, entity_id, recipient_gln) DO UPDATE SET status = excluded.status,
         messages = excluded.messages, received_at = excluded.received_at`,
      [
        response.target_id,
        response.entity_id,
        response.recipient_gln,
        response.status,
        json(response.messages),
        response.received_at.toISOString()
      ]
    );
  }

  async deleteGdsnResponses(targetId: string, entityIds: readonly string[]) {
    this.run(
      `DELETE FROM gdsn_response
       WHERE target_id = ? AND entity_id IN (SELECT value FROM json_each(?))`,
      [targetId, json(entityIds)]
    );
  }

  async listAmazonItems(targetId: string) {
    return this.all(
      'SELECT * FROM amazon_item WHERE target_id = ? ORDER BY entity_id',
      [targetId],
      mapAmazonItem
    );
  }

  async listAmazonItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT * FROM amazon_item
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY target_id, entity_id`,
      [workspaceId, json(entityIds)],
      mapAmazonItem
    );
  }

  async saveAmazonItem(item: AmazonItemDb) {
    this.run(
      `INSERT INTO amazon_item (target_id, entity_id, workspace_id, sku, parent_sku, product_type, asin, content_hash, offer_hash, status, issues, rejection_ids, run_id, sent_at, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, sku = excluded.sku, parent_sku = excluded.parent_sku, product_type = excluded.product_type, asin = excluded.asin, content_hash = excluded.content_hash, offer_hash = excluded.offer_hash, status = excluded.status, issues = excluded.issues, rejection_ids = excluded.rejection_ids, run_id = excluded.run_id, sent_at = excluded.sent_at, checked_at = excluded.checked_at`,
      [
        item.target_id,
        item.entity_id,
        item.workspace_id,
        item.sku,
        item.parent_sku,
        item.product_type,
        item.asin,
        item.content_hash,
        item.offer_hash,
        item.status,
        json(item.issues),
        json(item.rejection_ids),
        item.run_id,
        item.sent_at.toISOString(),
        iso(item.checked_at)
      ]
    );
  }

  async getAmazonProductType(targetId: string, productType: string) {
    return this.get(
      'SELECT * FROM amazon_product_type WHERE target_id = ? AND product_type = ?',
      [targetId, productType],
      row => ({
        ...(row as unknown as AmazonProductTypeDb),
        schema: parse(row['schema']),
        fetched_at: new Date(row['fetched_at'] as string)
      })
    );
  }

  async saveAmazonProductType(row: AmazonProductTypeDb) {
    this.run(
      `INSERT INTO amazon_product_type (target_id, product_type, scope, schema, fetched_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (target_id, product_type) DO UPDATE SET scope = excluded.scope,
         schema = excluded.schema, fetched_at = excluded.fetched_at`,
      [row.target_id, row.product_type, row.scope, json(row.schema), row.fetched_at.toISOString()]
    );
  }

  async listMerchantItems(targetId: string) {
    return this.all(
      'SELECT * FROM merchant_item WHERE target_id = ? ORDER BY entity_id',
      [targetId],
      mapMerchantItem
    );
  }

  async listMerchantItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT * FROM merchant_item
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY target_id, entity_id`,
      [workspaceId, json(entityIds)],
      mapMerchantItem
    );
  }

  async saveMerchantItem(item: MerchantItemDb) {
    this.run(
      `INSERT INTO merchant_item (target_id, entity_id, workspace_id, offer_id, content_language, feed_label, run_id, status, issues, rejection_ids, sent_at, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, offer_id = excluded.offer_id, content_language = excluded.content_language, feed_label = excluded.feed_label, run_id = excluded.run_id, status = excluded.status, issues = excluded.issues, rejection_ids = excluded.rejection_ids, sent_at = excluded.sent_at, checked_at = excluded.checked_at`,
      [
        item.target_id,
        item.entity_id,
        item.workspace_id,
        item.offer_id,
        item.content_language,
        item.feed_label,
        item.run_id,
        item.status,
        json(item.issues),
        json(item.rejection_ids),
        item.sent_at.toISOString(),
        iso(item.checked_at)
      ]
    );
  }

  async deleteRunsBefore(before: Date) {
    return this.run(
      "DELETE FROM delivery_run WHERE created_at < ? AND status IN ('succeeded', 'failed')",
      [before.toISOString()]
    ).changes;
  }
}
