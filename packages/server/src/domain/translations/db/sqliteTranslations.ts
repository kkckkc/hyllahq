import type { ValueScope } from '../../values/valueScope';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  TranslationCounts,
  TranslationJobDb,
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

/**
 * The values a scope covers with where each stands, as the common table `work`, and the
 * parameters it takes in order.
 */
const workTable = (workspaceId: string, scope: TranslationScope) => {
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (scope.entityTypeId !== undefined) {
    conditions.push('e.entity_type_id = ?');
    params.push(scope.entityTypeId);
  }
  if (scope.inCatalogs !== undefined) {
    // The records of the catalogs and their variants, worked out once rather than per record
    conditions.push(`e.id IN (SELECT ce.entity_id FROM effective_catalog_entity ce
        WHERE ce.workspace_id = ? AND ce.catalog_code IN (SELECT value FROM json_each(?))
    )`);
    params.push(workspaceId, JSON.stringify(scope.inCatalogs));
    conditions.push(`(s.catalog IN (SELECT value FROM json_each(?)) OR s.channel IN (
      SELECT h.code FROM channel h
        WHERE h.workspace_id = ? AND h.catalog_code IN (SELECT value FROM json_each(?))))`);
    params.push(JSON.stringify(scope.inCatalogs), workspaceId, JSON.stringify(scope.inCatalogs));
  }
  if (scope.attributeIds !== undefined) {
    conditions.push('s.attribute_id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(scope.attributeIds));
  }
  const sql = `WITH src AS (
      SELECT v.entity_id, v.attribute_id, v.catalog, v.channel FROM value_candidate v
      WHERE v.workspace_id = ? AND v.locale = ? AND v.state = 'active'
      UNION
      SELECT o.entity_id, o.attribute_id, o.catalog, o.channel FROM outdated_translation o
      WHERE o.workspace_id = ? AND o.locale = ?
    ),
    work AS (
      SELECT s.entity_id, e.entity_type_id, s.attribute_id, s.catalog, s.channel,
        CASE
          WHEN EXISTS (SELECT 1 FROM outdated_translation o
            WHERE o.workspace_id = ? AND o.entity_id = s.entity_id
              AND o.attribute_id = s.attribute_id AND o.locale = ? AND o.catalog = s.catalog
              AND o.channel = s.channel)
            THEN 'outdated'
          WHEN EXISTS (SELECT 1 FROM value_candidate t
            WHERE t.workspace_id = ? AND t.entity_id = s.entity_id
              AND t.attribute_id = s.attribute_id AND t.locale = ? AND t.catalog = s.catalog
              AND t.channel = s.channel
              AND t.state = 'active')
            THEN 'done'
          ELSE 'missing'
        END AS status,
        (SELECT r.id FROM change_request r
          JOIN change_request_item ci ON ci.request_id = r.id
          WHERE r.workspace_id = ? AND r.entity_id = s.entity_id AND r.status = 'pending'
            AND ci.attribute_id = s.attribute_id AND ci.locale = ?
            AND ci.catalog = s.catalog AND ci.channel = s.channel
          ORDER BY r.created_at DESC, r.id LIMIT 1) AS change_request_id,
        EXISTS (SELECT 1 FROM translation_job_item j
          WHERE j.workspace_id = ? AND j.entity_id = s.entity_id AND j.attribute_id = s.attribute_id
            AND j.locale = ? AND j.catalog = s.catalog AND j.channel = s.channel AND j.status = 'sent') AS at_service
      FROM src s
      JOIN entity e ON e.workspace_id = ? AND e.id = s.entity_id
      JOIN attribute a ON a.workspace_id = ? AND a.id = s.attribute_id
      WHERE e.status <> 'archived' AND a.archived = 0 AND a.localizable = 1
        AND a.type IN ('text', 'rich_text')
        AND NOT EXISTS (SELECT 1 FROM entity_type_hidden_attribute ha
          WHERE ha.workspace_id = e.workspace_id AND ha.entity_type_id = e.entity_type_id
            AND ha.attribute_id = s.attribute_id)
          AND NOT EXISTS (SELECT 1 FROM family_hidden_attribute fh
            WHERE fh.workspace_id = e.workspace_id AND fh.family_id = e.family_id
              AND fh.attribute_id = s.attribute_id)${conditions.map(condition => ` AND ${condition}`).join('')}
    )`;
  const { locale, sourceLocale } = scope;
  return {
    sql,
    params: [
      ...[workspaceId, sourceLocale, workspaceId, locale],
      ...[workspaceId, locale, workspaceId, locale, workspaceId, locale],
      ...[workspaceId, locale],
      ...[workspaceId, workspaceId],
      ...params
    ]
  };
};

/** Which rows of `work` are at each stage. */
const STAGES: Record<TranslationStage, string> = {
  open: 'change_request_id IS NULL AND NOT at_service',
  at_service: 'at_service',
  in_review: 'change_request_id IS NOT NULL AND NOT at_service'
};

const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
const parse = (value: unknown) => (value === null ? null : JSON.parse(value as string));
const date = (value: unknown) => (value === null ? null : new Date(value as string));

const mapJob = (row: Record<string, unknown>): TranslationJobDb => ({
  ...(row as unknown as TranslationJobDb),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string),
  completed_at: date(row['completed_at'])
});

const mapItem = (row: Record<string, unknown>): TranslationJobItemDb => ({
  ...(row as unknown as TranslationJobItemDb),
  source_value: parse(row['source_value']),
  value: parse(row['value']),
  details: parse(row['details']),
  returned_at: date(row['returned_at'])
});

export class SqliteTranslationsDatabase extends SqliteDatabaseBase implements TranslationsDatabase {
  async listQueue(workspaceId: string, filter: TranslationQueueFilter) {
    const work = workTable(workspaceId, filter);
    const params = [...work.params, JSON.stringify(filter.statuses)];
    let after = '';
    if (filter.after !== undefined) {
      after = 'AND (entity_id, attribute_id, catalog, channel) > (?, ?, ?, ?)';
      const { entity_id, attribute_id, catalog, channel } = filter.after;
      params.push(entity_id, attribute_id, catalog, channel);
    }
    params.push(filter.limit);
    return this.all<TranslationWorkRow>(
      `${work.sql}
       SELECT * FROM work
       WHERE status IN (SELECT value FROM json_each(?)) AND ${STAGES[filter.stage]} ${after}
       ORDER BY entity_id, attribute_id, catalog, channel LIMIT ?`,
      params,
      ({ at_service: _, ...row }) => row as TranslationWorkRow
    );
  }

  async counts(workspaceId: string, scope: TranslationScope) {
    const work = workTable(workspaceId, scope);
    return this.get<TranslationCounts>(
      `${work.sql}
       SELECT COUNT(*) AS total,
         COALESCE(SUM(status = 'missing' AND ${STAGES.open}), 0) AS missing,
         COALESCE(SUM(status = 'outdated' AND ${STAGES.open}), 0) AS outdated,
         COALESCE(SUM(status <> 'done' AND ${STAGES.in_review}), 0) AS in_review,
         COALESCE(SUM(status <> 'done' AND ${STAGES.at_service}), 0) AS at_service
       FROM work`,
      work.params
    )!;
  }

  async sourceAt(
    workspaceId: string,
    chain: readonly string[],
    attributeId: string,
    { locale, catalog, channel }: ValueScope,
    sequence: number
  ) {
    return this.get(
      `SELECT c.new_value FROM value_change c
       JOIN change_set s ON s.id = c.change_set_id
       WHERE s.workspace_id = ? AND c.entity_id IN (SELECT value FROM json_each(?))
         AND c.attribute_id = ? AND c.locale = ? AND c.catalog IN (?, '')
         AND c.channel IN (?, '') AND s.sequence <= ?
       ORDER BY s.sequence DESC, c.ordinal DESC LIMIT 1`,
      [workspaceId, JSON.stringify(chain), attributeId, locale, catalog, channel, sequence],
      row => ({
        value: row['new_value'] === null ? null : JSON.parse(row['new_value'] as string)
      })
    );
  }

  async insertJob(job: TranslationJobDb, items: readonly TranslationJobItemDb[]) {
    this.run(
      `INSERT INTO translation_job (id, workspace_id, service, name, locale, source_locale, status,
         external_id, message, created_by, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        job.id,
        job.workspace_id,
        job.service,
        job.name,
        job.locale,
        job.source_locale,
        job.status,
        job.external_id,
        job.message,
        job.created_by,
        job.created_at.toISOString(),
        job.updated_at.toISOString(),
        job.completed_at?.toISOString() ?? null
      ]
    );
    for (const item of items) {
      this.run(
        `INSERT INTO translation_job_item (job_id, key, workspace_id, entity_id, attribute_id,
           locale, catalog, channel, source_value, source_sequence, status, value, details,
           change_request_id, error, returned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.job_id,
          item.key,
          item.workspace_id,
          item.entity_id,
          item.attribute_id,
          item.locale,
          item.catalog,
          item.channel,
          JSON.stringify(item.source_value ?? null),
          item.source_sequence,
          item.status,
          json(item.value),
          json(item.details),
          item.change_request_id,
          item.error,
          item.returned_at?.toISOString() ?? null
        ]
      );
    }
  }

  async getJob(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM translation_job WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapJob
    );
  }

  async listJobs(workspaceId: string, query: TranslationJobQuery) {
    const conditions = ['workspace_id = ?'];
    const params: unknown[] = [workspaceId];
    if (query.locale !== undefined) {
      conditions.push('locale = ?');
      params.push(query.locale);
    }
    if (query.before !== undefined) {
      conditions.push('(created_at, id) < (?, ?)');
      params.push(query.before.created_at.toISOString(), query.before.id);
    }
    params.push(query.limit);
    return this.all(
      `SELECT * FROM translation_job WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      params,
      mapJob
    );
  }

  async listJobsInProgress() {
    return this.all(
      `SELECT * FROM translation_job WHERE status = 'in_progress' ORDER BY created_at, id`,
      [],
      mapJob
    );
  }

  async updateJob(job: TranslationJobDb, previousStatus: TranslationJobStatus) {
    const result = this.run(
      `UPDATE translation_job SET name = ?, status = ?, external_id = ?, message = ?,
         updated_at = ?, completed_at = ?
       WHERE workspace_id = ? AND id = ? AND status = ?`,
      [
        job.name,
        job.status,
        job.external_id,
        job.message,
        job.updated_at.toISOString(),
        job.completed_at?.toISOString() ?? null,
        job.workspace_id,
        job.id,
        previousStatus
      ]
    );
    return result.changes > 0;
  }

  async listItems(
    jobId: string,
    filter: { status?: TranslationJobItemStatus; limit?: number } = {}
  ) {
    const params: unknown[] = [jobId];
    let status = '';
    if (filter.status !== undefined) {
      status = 'AND status = ?';
      params.push(filter.status);
    }
    params.push(filter.limit ?? -1);
    return this.all(
      `SELECT * FROM translation_job_item WHERE job_id = ? ${status} ORDER BY key LIMIT ?`,
      params,
      mapItem
    );
  }

  async getItems(jobId: string, keys: readonly string[]) {
    return this.all(
      `SELECT * FROM translation_job_item
       WHERE job_id = ? AND key IN (SELECT value FROM json_each(?)) ORDER BY key`,
      [jobId, JSON.stringify(keys)],
      mapItem
    );
  }

  async updateItem(item: TranslationJobItemDb) {
    this.run(
      `UPDATE translation_job_item SET status = ?, value = ?, details = ?, change_request_id = ?,
         error = ?, returned_at = ?
       WHERE job_id = ? AND key = ?`,
      [
        item.status,
        json(item.value),
        json(item.details),
        item.change_request_id,
        item.error,
        item.returned_at?.toISOString() ?? null,
        item.job_id,
        item.key
      ]
    );
  }

  async closeSentItems(jobId: string, status: 'failed' | 'cancelled', error: string | null) {
    return this.run(
      `UPDATE translation_job_item SET status = ?, error = ?
       WHERE job_id = ? AND status = 'sent'`,
      [status, error, jobId]
    ).changes;
  }

  async countSentItems(workspaceId: string, entityIds: readonly string[]) {
    return this.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM translation_job_item
       WHERE workspace_id = ? AND status = 'sent'
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(entityIds)]
    )!.count;
  }

  async cancelSentItems(workspaceId: string, entityIds: readonly string[]) {
    this.run(
      `UPDATE translation_job_item SET status = 'cancelled'
       WHERE workspace_id = ? AND status = 'sent'
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(entityIds)]
    );
  }

  async countItems(jobIds: readonly string[]) {
    return this.all(
      `SELECT job_id, status, COUNT(*) AS count FROM translation_job_item
       WHERE job_id IN (SELECT value FROM json_each(?)) GROUP BY job_id, status`,
      [JSON.stringify(jobIds)],
      row => ({
        job_id: row['job_id'] as string,
        status: row['status'] as TranslationJobItemStatus,
        count: row['count'] as number
      })
    );
  }

  async listItemsOfRequest(workspaceId: string, requestId: string) {
    return this.all(
      `SELECT * FROM translation_job_item WHERE workspace_id = ? AND change_request_id = ?
       ORDER BY job_id, key`,
      [workspaceId, requestId],
      mapItem
    );
  }

  async latestReturned(
    workspaceId: string,
    address: { entity_id: string; attribute_id: string } & ValueScope
  ) {
    const item = this.get(
      `SELECT * FROM translation_job_item
       WHERE workspace_id = ? AND entity_id = ? AND attribute_id = ? AND locale = ?
         AND catalog = ? AND channel = ? AND status IN ('applied', 'submitted')
       ORDER BY returned_at DESC, job_id DESC LIMIT 1`,
      [
        workspaceId,
        address.entity_id,
        address.attribute_id,
        address.locale,
        address.catalog,
        address.channel
      ],
      mapItem
    );
    if (item === null) return null;
    const job = await this.getJob(workspaceId, item.job_id);
    return job === null ? null : { job, item };
  }
}
