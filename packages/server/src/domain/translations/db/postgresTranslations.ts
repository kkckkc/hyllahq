import type { ValueScope } from '../../values/valueScope';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  TranslationCounts,
  TranslationJobDb,
  TranslationJobItemCount,
  TranslationJobItemDb,
  TranslationJobItemStatus,
  TranslationJobQuery,
  TranslationJobStatus,
  TranslationQueueFilter,
  TranslationScope,
  TranslationsDatabase,
  TranslationStage,
  TranslationWorkRow
} from './translationsDatabase';

export class PostgresTranslationsDatabase
  extends PostgresDatabaseBase
  implements TranslationsDatabase
{
  /** The values a scope covers with where each stands, as the common table `work`. */
  private work(workspaceId: string, { locale, sourceLocale, ...scope }: TranslationScope) {
    const sql = this.sql;
    return sql`WITH src AS (
        SELECT v.entity_id, v.attribute_id, v.catalog, v.channel FROM value_candidate v
        WHERE v.workspace_id = ${workspaceId} AND v.locale = ${sourceLocale} AND v.state = 'active'
        UNION
        SELECT o.entity_id, o.attribute_id, o.catalog, o.channel FROM outdated_translation o
        WHERE o.workspace_id = ${workspaceId} AND o.locale = ${locale}
      ),
      work AS (
        SELECT s.entity_id, e.entity_type_id, s.attribute_id, s.catalog, s.channel,
          CASE
            WHEN EXISTS (SELECT 1 FROM outdated_translation o
              WHERE o.workspace_id = ${workspaceId} AND o.entity_id = s.entity_id
                AND o.attribute_id = s.attribute_id AND o.locale = ${locale}
                AND o.catalog = s.catalog AND o.channel = s.channel)
              THEN 'outdated'
            WHEN EXISTS (SELECT 1 FROM value_candidate t
              WHERE t.workspace_id = ${workspaceId} AND t.entity_id = s.entity_id
                AND t.attribute_id = s.attribute_id AND t.locale = ${locale}
                AND t.catalog = s.catalog AND t.channel = s.channel AND t.state = 'active')
              THEN 'done'
            ELSE 'missing'
          END AS status,
          (SELECT r.id FROM change_request r
            JOIN change_request_item ci ON ci.request_id = r.id
            WHERE r.workspace_id = ${workspaceId} AND r.entity_id = s.entity_id
              AND r.status = 'pending' AND ci.attribute_id = s.attribute_id
              AND ci.locale = ${locale} AND ci.catalog = s.catalog AND ci.channel = s.channel
            ORDER BY r.created_at DESC, r.id LIMIT 1) AS change_request_id,
          EXISTS (SELECT 1 FROM translation_job_item j
            WHERE j.workspace_id = ${workspaceId} AND j.entity_id = s.entity_id
              AND j.attribute_id = s.attribute_id AND j.locale = ${locale}
              AND j.catalog = s.catalog AND j.channel = s.channel AND j.status = 'sent') AS at_service
        FROM src s
        JOIN entity e ON e.workspace_id = ${workspaceId} AND e.id = s.entity_id
        JOIN attribute a ON a.workspace_id = ${workspaceId} AND a.id = s.attribute_id
        WHERE e.status <> 'archived' AND NOT a.archived AND a.localizable
          AND a.type IN ('text', 'rich_text')
          AND NOT EXISTS (SELECT 1 FROM entity_type_hidden_attribute ha
            WHERE ha.workspace_id = e.workspace_id AND ha.entity_type_id = e.entity_type_id
              AND ha.attribute_id = s.attribute_id)
          AND NOT EXISTS (SELECT 1 FROM family_hidden_attribute fh
            WHERE fh.workspace_id = e.workspace_id AND fh.family_id = e.family_id
              AND fh.attribute_id = s.attribute_id)
          ${scope.entityTypeId === undefined ? sql`` : sql`AND e.entity_type_id = ${scope.entityTypeId}`}
          ${
            scope.inCatalogs === undefined
              ? sql``
              : // The records of the catalogs and their variants, worked out once rather than per record
                sql`AND e.id IN (SELECT ce.entity_id FROM effective_catalog_entity ce
                WHERE ce.workspace_id = ${workspaceId}
                  AND ce.catalog_code = ANY(${[...scope.inCatalogs]}::text[]))
              AND (s.catalog = ANY(${[...scope.inCatalogs]}::text[]) OR s.channel IN (
                SELECT h.code FROM channel h WHERE h.workspace_id = ${workspaceId}
                  AND h.catalog_code = ANY(${[...scope.inCatalogs]}::text[])))`
          }
          ${
            scope.attributeIds === undefined
              ? sql``
              : sql`AND s.attribute_id = ANY(${[...scope.attributeIds]}::text[])`
          }
      )`;
  }

  /** Which rows of `work` are at a stage. */
  private stage(stage: TranslationStage) {
    const sql = this.sql;
    switch (stage) {
      case 'open':
        return sql`(change_request_id IS NULL AND NOT at_service)`;
      case 'at_service':
        return sql`at_service`;
      case 'in_review':
        return sql`(change_request_id IS NOT NULL AND NOT at_service)`;
    }
  }

  // sql.json(null) sends SQL NULL; source_value is NOT NULL and expects a JSON null
  private json(value: unknown) {
    return this.sql`${JSON.stringify(value ?? null)}::text::jsonb`;
  }

  private nullableJson(value: unknown) {
    return value === null || value === undefined ? null : this.json(value);
  }

  async listQueue(workspaceId: string, filter: TranslationQueueFilter) {
    const sql = this.sql;
    const rows = await sql<TranslationWorkRow[]>`
      ${this.work(workspaceId, filter)}
      SELECT entity_id, entity_type_id, attribute_id, catalog, channel, status, change_request_id
      FROM work
      WHERE status = ANY(${[...filter.statuses]}::text[]) AND ${this.stage(filter.stage)}
        ${
          filter.after === undefined
            ? sql``
            : sql`AND (entity_id, attribute_id, catalog, channel) >
                (${filter.after.entity_id}::text, ${filter.after.attribute_id}::text,
                 ${filter.after.catalog}::text, ${filter.after.channel}::text)`
        }
      ORDER BY entity_id, attribute_id, catalog, channel LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async counts(workspaceId: string, scope: TranslationScope) {
    const rows = await this.sql<TranslationCounts[]>`
      ${this.work(workspaceId, scope)}
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'missing' AND ${this.stage('open')})::int AS missing,
        COUNT(*) FILTER (WHERE status = 'outdated' AND ${this.stage('open')})::int AS outdated,
        COUNT(*) FILTER (WHERE status <> 'done' AND ${this.stage('in_review')})::int
          AS in_review,
        COUNT(*) FILTER (WHERE status <> 'done' AND ${this.stage('at_service')})::int
          AS at_service
      FROM work
    `.catch(normalizePostgresError);
    return rows[0]!;
  }

  async sourceAt(
    workspaceId: string,
    chain: readonly string[],
    attributeId: string,
    { locale, catalog, channel }: ValueScope,
    sequence: number
  ) {
    const rows = await this.sql<{ new_value: unknown }[]>`
      SELECT c.new_value FROM value_change c
      JOIN change_set s ON s.id = c.change_set_id
      WHERE s.workspace_id = ${workspaceId} AND c.entity_id = ANY(${[...chain]}::text[])
        AND c.attribute_id = ${attributeId} AND c.locale = ${locale}
        AND c.catalog IN (${catalog}, '') AND c.channel IN (${channel}, '') AND s.sequence <= ${sequence}
      ORDER BY s.sequence DESC, c.ordinal DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : { value: rows[0].new_value };
  }

  async insertJob(job: TranslationJobDb, items: readonly TranslationJobItemDb[]) {
    const sql = this.sql;
    await sql`
      INSERT INTO translation_job (id, workspace_id, service, name, locale, source_locale, status,
        external_id, message, created_by, created_at, updated_at, completed_at)
      VALUES (${job.id}, ${job.workspace_id}, ${job.service}, ${job.name}, ${job.locale},
        ${job.source_locale}, ${job.status}, ${job.external_id}, ${job.message},
        ${job.created_by}, ${job.created_at}, ${job.updated_at}, ${job.completed_at})
    `.catch(normalizePostgresError);
    for (const item of items) {
      await sql`
        INSERT INTO translation_job_item (job_id, key, workspace_id, entity_id, attribute_id,
          locale, catalog, channel, source_value, source_sequence, status, value, details,
          change_request_id, error, returned_at)
        VALUES (${item.job_id}, ${item.key}, ${item.workspace_id}, ${item.entity_id},
          ${item.attribute_id}, ${item.locale}, ${item.catalog}, ${item.channel},
          ${this.json(item.source_value)},
          ${item.source_sequence}, ${item.status}, ${this.nullableJson(item.value)},
          ${this.nullableJson(item.details)}, ${item.change_request_id}, ${item.error},
          ${item.returned_at})
      `.catch(normalizePostgresError);
    }
  }

  async getJob(workspaceId: string, id: string) {
    const rows = await this.sql<TranslationJobDb[]>`
      SELECT * FROM translation_job WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listJobs(workspaceId: string, query: TranslationJobQuery) {
    const sql = this.sql;
    const rows = await sql<TranslationJobDb[]>`
      SELECT * FROM translation_job
      WHERE workspace_id = ${workspaceId}
        ${query.locale === undefined ? sql`` : sql`AND locale = ${query.locale}`}
        ${
          query.before === undefined
            ? sql``
            : sql`AND (created_at, id) < (${query.before.created_at}, ${query.before.id})`
        }
      ORDER BY created_at DESC, id DESC LIMIT ${query.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listJobsInProgress() {
    const rows = await this.sql<TranslationJobDb[]>`
      SELECT * FROM translation_job WHERE status = 'in_progress' ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async updateJob(job: TranslationJobDb, previousStatus: TranslationJobStatus) {
    const result = await this.sql`
      UPDATE translation_job SET name = ${job.name}, status = ${job.status},
        external_id = ${job.external_id}, message = ${job.message}, updated_at = ${job.updated_at},
        completed_at = ${job.completed_at}
      WHERE workspace_id = ${job.workspace_id} AND id = ${job.id} AND status = ${previousStatus}
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async listItems(
    jobId: string,
    filter: { status?: TranslationJobItemStatus; limit?: number } = {}
  ) {
    const sql = this.sql;
    const rows = await sql<TranslationJobItemDb[]>`
      SELECT * FROM translation_job_item
      WHERE job_id = ${jobId}
        ${filter.status === undefined ? sql`` : sql`AND status = ${filter.status}`}
      ORDER BY key
      ${filter.limit === undefined ? sql`` : sql`LIMIT ${filter.limit}`}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async getItems(jobId: string, keys: readonly string[]) {
    const rows = await this.sql<TranslationJobItemDb[]>`
      SELECT * FROM translation_job_item
      WHERE job_id = ${jobId} AND key = ANY(${[...keys]}::text[]) ORDER BY key
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async updateItem(item: TranslationJobItemDb) {
    await this.sql`
      UPDATE translation_job_item SET status = ${item.status},
        value = ${this.nullableJson(item.value)}, details = ${this.nullableJson(item.details)},
        change_request_id = ${item.change_request_id}, error = ${item.error},
        returned_at = ${item.returned_at}
      WHERE job_id = ${item.job_id} AND key = ${item.key}
    `.catch(normalizePostgresError);
  }

  async closeSentItems(jobId: string, status: 'failed' | 'cancelled', error: string | null) {
    const result = await this.sql`
      UPDATE translation_job_item SET status = ${status}, error = ${error}
      WHERE job_id = ${jobId} AND status = 'sent'
    `.catch(normalizePostgresError);
    return result.count;
  }

  async countSentItems(workspaceId: string, entityIds: readonly string[]) {
    const [row] = await this.sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM translation_job_item
      WHERE workspace_id = ${workspaceId} AND status = 'sent'
        AND entity_id = ANY(${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
    return row!.count;
  }

  async cancelSentItems(workspaceId: string, entityIds: readonly string[]) {
    await this.sql`
      UPDATE translation_job_item SET status = 'cancelled'
      WHERE workspace_id = ${workspaceId} AND status = 'sent'
        AND entity_id = ANY(${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
  }

  async countItems(jobIds: readonly string[]) {
    const rows = await this.sql<TranslationJobItemCount[]>`
      SELECT job_id, status, COUNT(*)::int AS count FROM translation_job_item
      WHERE job_id = ANY(${[...jobIds]}::text[]) GROUP BY job_id, status
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listItemsOfRequest(workspaceId: string, requestId: string) {
    const rows = await this.sql<TranslationJobItemDb[]>`
      SELECT * FROM translation_job_item
      WHERE workspace_id = ${workspaceId} AND change_request_id = ${requestId}
      ORDER BY job_id, key
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async latestReturned(
    workspaceId: string,
    address: { entity_id: string; attribute_id: string } & ValueScope
  ) {
    const rows = await this.sql<TranslationJobItemDb[]>`
      SELECT * FROM translation_job_item
      WHERE workspace_id = ${workspaceId} AND entity_id = ${address.entity_id}
        AND attribute_id = ${address.attribute_id} AND locale = ${address.locale}
        AND catalog = ${address.catalog} AND channel = ${address.channel} AND status IN ('applied', 'submitted')
      ORDER BY returned_at DESC, job_id DESC LIMIT 1
    `.catch(normalizePostgresError);
    const item = rows[0];
    if (item === undefined) return null;
    const job = await this.getJob(workspaceId, item.job_id);
    return job === null ? null : { job, item };
  }
}
