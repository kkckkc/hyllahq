import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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
  LatestDeliveryDb,
  TargetHoldingDb
} from './deliveriesDatabase';

export class PostgresDeliveriesDatabase extends PostgresDatabaseBase implements DeliveriesDatabase {
  private json(value: unknown) {
    return value == null ? null : this.sql.json(value as postgres.JSONValue);
  }

  async listTargets(workspaceId: string, channelCode: string) {
    return [
      ...(await this.sql<DeliveryTargetDb[]>`
        SELECT * FROM delivery_target
        WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        ORDER BY name, id
      `.catch(normalizePostgresError))
    ];
  }

  async listUndecidedTargets(workspaceId: string) {
    return [
      ...(await this.sql<DeliveryTargetDb[]>`
        SELECT * FROM delivery_target WHERE workspace_id = ${workspaceId} AND follows IS NULL
        ORDER BY channel_code, name, id
      `.catch(normalizePostgresError))
    ];
  }

  async getTarget(workspaceId: string, channelCode: string, id: string, forUpdate = false) {
    const rows = await this.sql<DeliveryTargetDb[]>`
      SELECT * FROM delivery_target
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode} AND id = ${id}
      ${forUpdate ? this.sql`FOR UPDATE` : this.sql``}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getTargetById(id: string) {
    const rows = await this.sql<DeliveryTargetDb[]>`
      SELECT * FROM delivery_target WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createTarget(target: DeliveryTargetDb) {
    await this.sql`
      INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
        config, secret_encrypted, enabled, owner_user_id, reach,
        created_at, updated_at, validation_rules, output_template, gdsn,
        amazon, fast_path, merchant, follows, renamed_fields, send, assets, assets_folder)
      VALUES (${target.id}, ${target.workspace_id}, ${target.channel_code}, ${target.name},
        ${target.method}, ${target.format}, ${target.locale}, ${this.json(target.config)},
        ${target.secret_encrypted}, ${target.enabled},
        ${target.owner_user_id}, ${this.json(target.reach)},
        ${target.created_at}, ${target.updated_at}, ${this.json(target.validation_rules)},
        ${this.json(target.output_template)}, ${this.json(target.gdsn)},
        ${this.json(target.amazon)}, ${this.json(target.fast_path)},
        ${this.json(target.merchant)}, ${target.follows},
        ${this.json(target.renamed_fields ?? null)}, ${target.send}, ${target.assets}, ${target.assets_folder})
    `.catch(normalizePostgresError);
  }

  async updateTarget(target: DeliveryTargetDb) {
    const result = await this.sql`
      UPDATE delivery_target SET name = ${target.name}, method = ${target.method},
        format = ${target.format}, locale = ${target.locale}, config = ${this.json(target.config)},
        secret_encrypted = ${target.secret_encrypted}, enabled = ${target.enabled},
        owner_user_id = ${target.owner_user_id},
        reach = ${this.json(target.reach)},
        updated_at = ${target.updated_at}, validation_rules = ${this.json(target.validation_rules)},
        output_template = ${this.json(target.output_template)}, gdsn = ${this.json(target.gdsn)},
        amazon = ${this.json(target.amazon)}, fast_path = ${this.json(target.fast_path)},
        merchant = ${this.json(target.merchant)}, follows = ${target.follows},
        renamed_fields = ${this.json(target.renamed_fields ?? null)}, send = ${target.send},
        assets = ${target.assets}, assets_folder = ${target.assets_folder}
      WHERE workspace_id = ${target.workspace_id} AND channel_code = ${target.channel_code}
        AND id = ${target.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteTarget(workspaceId: string, channelCode: string, id: string) {
    const result = await this.sql`
      DELETE FROM delivery_target
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async createRun(run: DeliveryRunDb) {
    await this.sql`
      INSERT INTO delivery_run (id, target_id, release_id, job_run_id, trigger_kind, status, records, bytes,
        file_id, error, created_at, started_at, finished_at, rejected_records, validation_reach,
        delist, fast_path, history_sequence, live_run_id, reason, content_hash, written_path,
        content, removed_records, assets_only, assets_uploaded, assets_bytes, assets_skipped,
        assets_failed)
      VALUES (${run.id}, ${run.target_id}, ${run.release_id}, ${run.job_run_id}, ${run.trigger_kind}, ${run.status},
        ${run.records}, ${run.bytes}, ${run.file_id}, ${run.error}, ${run.created_at},
        ${run.started_at}, ${run.finished_at}, ${run.rejected_records}, ${this.json(run.validation_reach)},
        ${run.delist}, ${run.fast_path}, ${run.history_sequence}, ${run.live_run_id}, ${run.reason},
        ${run.content_hash}, ${run.written_path}, ${run.content}, ${run.removed_records}, ${run.assets_only},
        ${run.assets_uploaded}, ${run.assets_bytes}, ${run.assets_skipped}, ${run.assets_failed})
    `.catch(normalizePostgresError);
  }

  async getRun(targetId: string, id: string) {
    const rows = await this.sql<DeliveryRunDb[]>`
      SELECT * FROM delivery_run WHERE target_id = ${targetId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunByJobRun(jobRunId: string) {
    const rows = await this.sql<DeliveryRunDb[]>`
      SELECT * FROM delivery_run WHERE job_run_id = ${jobRunId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async updateRun(run: DeliveryRunDb) {
    await this.sql`
      UPDATE delivery_run SET status = ${run.status}, records = ${run.records},
        bytes = ${run.bytes}, file_id = ${run.file_id}, error = ${run.error},
        started_at = ${run.started_at}, finished_at = ${run.finished_at}, rejected_records = ${run.rejected_records},
        validation_reach = ${this.json(run.validation_reach)},
        history_sequence = ${run.history_sequence}, reason = ${run.reason},
        content_hash = ${run.content_hash}, written_path = ${run.written_path},
        content = ${run.content}, removed_records = ${run.removed_records},
        assets_uploaded = ${run.assets_uploaded}, assets_bytes = ${run.assets_bytes},
        assets_skipped = ${run.assets_skipped}, assets_failed = ${run.assets_failed}
      WHERE id = ${run.id}
    `.catch(normalizePostgresError);
  }

  async replaceRejections(runId: string, rejections: readonly DeliveryRejection[]) {
    await this.sql`DELETE FROM delivery_rejection WHERE run_id = ${runId}`.catch(
      normalizePostgresError
    );
    if (rejections.length > 0) {
      await this.sql`
        INSERT INTO delivery_rejection (run_id, position, details)
        SELECT ${runId}, position, details
        FROM jsonb_array_elements(${this.json(rejections)}::jsonb) WITH ORDINALITY AS entries(details, position)
      `.catch(normalizePostgresError);
    }
  }

  async listRejections(runId: string, limit: number, offset: number) {
    const rows = await this.sql<{ details: DeliveryRejection }[]>`
      SELECT details FROM delivery_rejection WHERE run_id = ${runId}
      ORDER BY position LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    return rows.map(({ details }) => details);
  }

  async listRuns(targetId: string, limit: number) {
    return [
      ...(await this.sql<DeliveryRunDb[]>`
        SELECT * FROM delivery_run WHERE target_id = ${targetId}
        ORDER BY created_at DESC, id DESC LIMIT ${limit}
      `.catch(normalizePostgresError))
    ];
  }

  async listChannelRuns(
    workspaceId: string,
    channelCode: string,
    { offset, limit }: { offset: number; limit: number }
  ) {
    const [count] = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE t.workspace_id = ${workspaceId} AND t.channel_code = ${channelCode}
    `.catch(normalizePostgresError);
    const runs = await this.sql<DeliveryRunDb[]>`
      SELECT r.* FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE t.workspace_id = ${workspaceId} AND t.channel_code = ${channelCode}
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    return { total: count?.total ?? 0, runs: [...runs] };
  }

  async heldRuns(workspaceId: string, channelCode: string) {
    const runs = await this.sql<DeliveryRunDb[]>`
      SELECT DISTINCT ON (r.target_id) r.*
      FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE t.workspace_id = ${workspaceId} AND t.channel_code = ${channelCode}
        AND r.release_id IS NULL AND NOT r.fast_path AND NOT r.delist
        AND NOT r.assets_only
        AND r.reason IS DISTINCT FROM 'in_progress'
      ORDER BY r.target_id, r.created_at DESC, r.id DESC
    `.catch(normalizePostgresError);
    return runs.filter(run => run.reason === 'paused');
  }

  async latestRun(targetId: string, fastPath: boolean) {
    const rows = await this.sql<DeliveryRunDb[]>`
      SELECT * FROM delivery_run WHERE target_id = ${targetId} AND fast_path = ${fastPath}
        AND (reason IS NULL OR reason NOT IN ('in_progress', 'paused'))
      ORDER BY created_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async comparableRun(targetId: string, runId: string) {
    const rows = await this.sql<DeliveryRunDb[]>`
      SELECT * FROM delivery_run WHERE target_id = ${targetId} AND id <> ${runId}
        AND NOT fast_path AND NOT delist AND NOT assets_only
        AND (reason IS NULL OR reason NOT IN ('in_progress', 'paused', 'no_matches'))
      ORDER BY created_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async latestRunByChannel(workspaceId: string): Promise<LatestDeliveryDb[]> {
    const rows = await this.sql<(DeliveryRunDb & { channel_code: string; target_name: string })[]>`
      SELECT DISTINCT ON (t.channel_code) r.*, t.channel_code, t.name AS target_name
      FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE t.workspace_id = ${workspaceId} AND r.finished_at IS NOT NULL
        AND NOT r.fast_path AND NOT r.assets_only AND (r.status = 'failed' OR r.reason IS NULL)
      ORDER BY t.channel_code, r.finished_at DESC, r.id DESC
    `.catch(normalizePostgresError);
    return rows.map(({ channel_code, target_name, ...run }) => ({
      channel_code,
      target_name,
      run
    }));
  }

  async getBaseline(targetId: string): Promise<DeliveryBaselineDb | null> {
    const rows = await this.sql<
      (Omit<DeliveryBaselineDb, 'position'> & { position: string | number | null })[]
    >`
      SELECT * FROM delivery_baseline WHERE target_id = ${targetId}
    `.catch(normalizePostgresError);
    const row = rows[0];
    if (row === undefined) return null;
    return { ...row, position: row.position === null ? null : Number(row.position) };
  }

  async saveBaseline(baseline: DeliveryBaselineDb) {
    const { target_id, layout, position, matched, unconfirmed, access } = baseline;
    await this.sql`
      INSERT INTO delivery_baseline (target_id, layout, position, matched, unconfirmed, access)
      VALUES (${target_id}, ${layout}, ${position}, ${this.json(matched)},
        ${this.json(unconfirmed)}, ${access})
      ON CONFLICT (target_id) DO UPDATE SET layout = excluded.layout,
        position = excluded.position, matched = excluded.matched,
        unconfirmed = excluded.unconfirmed, access = excluded.access
    `.catch(normalizePostgresError);
  }

  async deleteBaseline(targetId: string) {
    await this.sql`DELETE FROM delivery_baseline WHERE target_id = ${targetId}`.catch(
      normalizePostgresError
    );
  }

  async listAssetFiles(targetId: string, place: string) {
    const rows = await this.sql<DeliveredAssetFileDb[]>`
      SELECT * FROM delivery_asset_file WHERE target_id = ${targetId} AND place = ${place}
      ORDER BY path
    `.catch(normalizePostgresError);
    return rows.map(row => ({ ...row, size: Number(row.size) }));
  }

  async saveAssetFiles(files: readonly DeliveredAssetFileDb[]) {
    for (const file of files) {
      await this.sql`
        INSERT INTO delivery_asset_file (target_id, path, place, size, run_id, uploaded_at)
        VALUES (${file.target_id}, ${file.path}, ${file.place}, ${file.size}, ${file.run_id},
          ${file.uploaded_at})
        ON CONFLICT (target_id, path) DO UPDATE SET place = excluded.place,
          size = excluded.size, run_id = excluded.run_id, uploaded_at = excluded.uploaded_at
      `.catch(normalizePostgresError);
    }
  }

  async deleteAssetFiles(targetId: string) {
    await this.sql`DELETE FROM delivery_asset_file WHERE target_id = ${targetId}`.catch(
      normalizePostgresError
    );
  }

  async uploadsAssets(workspaceId: string, channelCode?: string) {
    const rows = await this.sql`
      SELECT 1 FROM delivery_target WHERE workspace_id = ${workspaceId} AND assets = 'files'
        ${channelCode === undefined ? this.sql`` : this.sql`AND channel_code = ${channelCode}`}
      LIMIT 1
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async getHolding(targetId: string) {
    const [row] = await this.sql<TargetHoldingDb[]>`
      SELECT * FROM target_holding WHERE target_id = ${targetId}
    `.catch(normalizePostgresError);
    return row ?? null;
  }

  async saveHolding({ target_id, run_id, locale }: TargetHoldingDb) {
    await this.sql`
      INSERT INTO target_holding (target_id, run_id, locale)
      VALUES (${target_id}, ${run_id}, ${locale})
      ON CONFLICT (target_id) DO UPDATE SET run_id = excluded.run_id,
        locale = excluded.locale
    `.catch(normalizePostgresError);
  }

  async hasActiveRun(targetId: string, fastPath?: boolean) {
    // A run whose job run was cancelled or lost stays unfinished, but is not active
    const rows = await this.sql`
      SELECT 1 FROM delivery_run r LEFT JOIN job_run j ON j.id = r.job_run_id
      WHERE r.target_id = ${targetId} AND r.status IN ('queued', 'running')
        AND (r.job_run_id IS NULL OR j.status IN ('queued', 'running'))
        ${fastPath === undefined ? this.sql`` : this.sql`AND r.fast_path = ${fastPath}`}
      LIMIT 1
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listGdsnItems(targetId: string) {
    return [
      ...(await this.sql<GdsnItemDb[]>`
        SELECT * FROM gdsn_item WHERE target_id = ${targetId}
      `.catch(normalizePostgresError))
    ];
  }

  async listGdsnItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<GdsnItemDb[]>`
        SELECT * FROM gdsn_item
        WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]})
        ORDER BY target_id, entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async saveGdsnItem(item: GdsnItemDb) {
    await this.sql`
      INSERT INTO gdsn_item (target_id, entity_id, workspace_id, gtin, data, content_hash, message_id, transaction_id, command, status, accepted, rejection_ids, sent_at)
      VALUES (${item.target_id}, ${item.entity_id}, ${item.workspace_id}, ${item.gtin}, ${this.json(item.data)}, ${item.content_hash}, ${item.message_id}, ${item.transaction_id}, ${item.command}, ${item.status}, ${item.accepted}, ${this.json(item.rejection_ids)}, ${item.sent_at})
      ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, gtin = excluded.gtin, data = excluded.data, content_hash = excluded.content_hash, message_id = excluded.message_id, transaction_id = excluded.transaction_id, command = excluded.command, status = excluded.status, accepted = excluded.accepted, rejection_ids = excluded.rejection_ids, sent_at = excluded.sent_at
    `.catch(normalizePostgresError);
  }

  async listGdsnResponses(targetId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<GdsnResponseDb[]>`
        SELECT * FROM gdsn_response
        WHERE target_id = ${targetId} AND entity_id = ANY(${[...entityIds]})
        ORDER BY entity_id, recipient_gln
      `.catch(normalizePostgresError))
    ];
  }

  async saveGdsnResponse(response: GdsnResponseDb) {
    await this.sql`
      INSERT INTO gdsn_response (target_id, entity_id, recipient_gln, status, messages,
        received_at)
      VALUES (${response.target_id}, ${response.entity_id}, ${response.recipient_gln},
        ${response.status}, ${this.json(response.messages)}, ${response.received_at})
      ON CONFLICT (target_id, entity_id, recipient_gln) DO UPDATE SET status = excluded.status,
        messages = excluded.messages, received_at = excluded.received_at
    `.catch(normalizePostgresError);
  }

  async deleteGdsnResponses(targetId: string, entityIds: readonly string[]) {
    await this.sql`
      DELETE FROM gdsn_response
      WHERE target_id = ${targetId} AND entity_id = ANY(${[...entityIds]})
    `.catch(normalizePostgresError);
  }

  async listAmazonItems(targetId: string) {
    return [
      ...(await this.sql<AmazonItemDb[]>`
        SELECT * FROM amazon_item WHERE target_id = ${targetId} ORDER BY entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async listAmazonItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<AmazonItemDb[]>`
        SELECT * FROM amazon_item
        WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]})
        ORDER BY target_id, entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async saveAmazonItem(item: AmazonItemDb) {
    await this.sql`
      INSERT INTO amazon_item (target_id, entity_id, workspace_id, sku, parent_sku, product_type, asin, content_hash, offer_hash, status, issues, rejection_ids, run_id, sent_at, checked_at)
      VALUES (${item.target_id}, ${item.entity_id}, ${item.workspace_id}, ${item.sku}, ${item.parent_sku}, ${item.product_type}, ${item.asin}, ${item.content_hash}, ${item.offer_hash}, ${item.status}, ${this.json(item.issues)}, ${this.json(item.rejection_ids)}, ${item.run_id}, ${item.sent_at}, ${item.checked_at})
      ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, sku = excluded.sku, parent_sku = excluded.parent_sku, product_type = excluded.product_type, asin = excluded.asin, content_hash = excluded.content_hash, offer_hash = excluded.offer_hash, status = excluded.status, issues = excluded.issues, rejection_ids = excluded.rejection_ids, run_id = excluded.run_id, sent_at = excluded.sent_at, checked_at = excluded.checked_at
    `.catch(normalizePostgresError);
  }

  async getAmazonProductType(targetId: string, productType: string) {
    const [row] = await this.sql<AmazonProductTypeDb[]>`
      SELECT * FROM amazon_product_type
      WHERE target_id = ${targetId} AND product_type = ${productType}
    `.catch(normalizePostgresError);
    return row ?? null;
  }

  async saveAmazonProductType(row: AmazonProductTypeDb) {
    await this.sql`
      INSERT INTO amazon_product_type (target_id, product_type, scope, schema, fetched_at)
      VALUES (${row.target_id}, ${row.product_type}, ${row.scope}, ${this.json(row.schema)},
        ${row.fetched_at})
      ON CONFLICT (target_id, product_type) DO UPDATE SET scope = excluded.scope,
        schema = excluded.schema, fetched_at = excluded.fetched_at
    `.catch(normalizePostgresError);
  }

  async listMerchantItems(targetId: string) {
    return [
      ...(await this.sql<MerchantItemDb[]>`
        SELECT * FROM merchant_item WHERE target_id = ${targetId} ORDER BY entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async listMerchantItemsOfEntities(workspaceId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<MerchantItemDb[]>`
        SELECT * FROM merchant_item
        WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]})
        ORDER BY target_id, entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async saveMerchantItem(item: MerchantItemDb) {
    await this.sql`
      INSERT INTO merchant_item (target_id, entity_id, workspace_id, offer_id, content_language, feed_label, run_id, status, issues, rejection_ids, sent_at, checked_at)
      VALUES (${item.target_id}, ${item.entity_id}, ${item.workspace_id}, ${item.offer_id}, ${item.content_language}, ${item.feed_label}, ${item.run_id}, ${item.status}, ${this.json(item.issues)}, ${this.json(item.rejection_ids)}, ${item.sent_at}, ${item.checked_at})
      ON CONFLICT (target_id, entity_id) DO UPDATE SET workspace_id = excluded.workspace_id, offer_id = excluded.offer_id, content_language = excluded.content_language, feed_label = excluded.feed_label, run_id = excluded.run_id, status = excluded.status, issues = excluded.issues, rejection_ids = excluded.rejection_ids, sent_at = excluded.sent_at, checked_at = excluded.checked_at
    `.catch(normalizePostgresError);
  }

  async deleteRunsBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM delivery_run
      WHERE created_at < ${before} AND status IN ('succeeded', 'failed')
    `.catch(normalizePostgresError);
    return result.count;
  }
}
