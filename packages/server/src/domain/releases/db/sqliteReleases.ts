import type { ReleasePolicy } from '@hyllahq/api-types/releasesContract';
import type { ReleaseGroup } from '@hyllahq/api-types/workspaceReleasesContract';
import { likePattern } from '../../entities/db/entitiesDatabase';
import { UNDERWAY } from '../releaseState';
import { readReleaseSelection, readResolvedCriteria } from '../../filters/storedFilters';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type NewChannelRelease,
  type PublicationUpdate,
  type RecordSequence,
  type ReleaseCapture,
  type ReleaseChangeFilter,
  type ReleaseDb,
  type ReleasedRecord,
  type ReleaseFilter,
  type ReleaseGroupCounts,
  type ReleaseListFilter,
  type ReleaseRequest,
  type ReleasesDatabase,
  type StoredChange,
  releaseSummaryColumns,
  releaseSummaryTables,
  type ReleaseReceipt,
  type RollbackRequest,
  type RollbackTargetState,
  type ReleaseSummary,
  UNSENT_STATES,
  type UnsentPublication
} from './releasesDatabase';

const summaries = `SELECT ${releaseSummaryColumns} FROM ${releaseSummaryTables}`;

const toSummary = (row: Record<string, unknown>): ReleaseSummary => ({
  ...(row as unknown as ReleaseSummary),
  created_at: new Date(row['created_at'] as string),
  published_at: row['published_at'] === null ? null : new Date(row['published_at'] as string),
  captured_at: row['captured_at'] === null ? null : new Date(row['captured_at'] as string)
});

export class SqliteReleasesDatabase extends SqliteDatabaseBase implements ReleasesDatabase {
  async getEntityType(workspace: string, id: string) {
    return (
      this.get<{ entity_type_id: string }>(
        `SELECT json_extract(w.selection, '$.entity_type_id') AS entity_type_id
         FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
         WHERE r.workspace_id = ? AND r.id = ?`,
        [workspace, id]
      )?.entity_type_id ?? null
    );
  }

  async listRecords(id: string) {
    return this.all<RecordSequence>(
      'SELECT entity_id, sequence FROM release_record WHERE release_id = ? ORDER BY entity_id',
      [id],
      row => row as unknown as RecordSequence
    );
  }

  async releasesOf(workspace: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT x.release_id, x.entity_id, x.sequence, r.name, r.channel_code, r.locale,
         r.published_at, r.rollback_source_id
       FROM release_record x JOIN channel_release r ON r.id = x.release_id
       WHERE x.workspace_id = ? AND x.entity_id IN (SELECT value FROM json_each(?))
         AND r.published_at IS NOT NULL
       ORDER BY r.published_at DESC, r.id DESC, x.entity_id`,
      [workspace, JSON.stringify(entityIds)],
      row => ({ ...row, published_at: new Date(row['published_at'] as string) }) as ReleasedRecord
    );
  }

  private storeRecords(workspace: string, id: string, capture: ReleaseCapture | undefined) {
    this.run(
      `INSERT INTO release_record (release_id, workspace_id, entity_id, sequence)
       SELECT ?, ?, json_extract(value, '$.entity_id'), json_extract(value, '$.sequence')
       FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
      [id, workspace, JSON.stringify(capture?.versions ?? [])]
    );
  }

  async getRoots(id: string) {
    const row = this.get<{ snapshot_roots: string | null }>(
      'SELECT snapshot_roots FROM channel_release WHERE id = ?',
      [id]
    );
    return JSON.parse(row?.snapshot_roots ?? '{}') as Record<string, string>;
  }

  async getRollbackState(target: string) {
    const row = this.get<{ state: string }>(
      'SELECT state FROM target_rollback_state WHERE target_id = ?',
      [target]
    );
    return row === null ? null : (JSON.parse(row.state) as RollbackTargetState);
  }

  async setRollbackState(target: string, state: RollbackTargetState | null) {
    if (state === null) {
      this.run('DELETE FROM target_rollback_state WHERE target_id = ?', [target]);
      return;
    }
    this.run(
      `INSERT INTO target_rollback_state (target_id, state) VALUES (?, ?)
      ON CONFLICT (target_id) DO UPDATE SET state = excluded.state`,
      [target, JSON.stringify(state)]
    );
  }

  async storeReceipt(receipt: ReleaseReceipt) {
    this.run(
      `INSERT INTO release_delivery_receipt (run_id, release_id, target_id, receipt)
      VALUES (?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`,
      [receipt.run_id, receipt.release_id, receipt.target_id, JSON.stringify(receipt)]
    );
  }

  async listReceipts(source: string) {
    return this.all<ReleaseReceipt>(
      'SELECT receipt FROM release_delivery_receipt WHERE release_id = ?',
      [source],
      row => JSON.parse(row['receipt'] as string) as ReleaseReceipt
    );
  }

  async listReceiptsOfRuns(runs: readonly string[]) {
    return this.all<ReleaseReceipt>(
      `SELECT receipt FROM release_delivery_receipt
       WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY run_id`,
      [JSON.stringify(runs)],
      row => JSON.parse(row['receipt'] as string) as ReleaseReceipt
    );
  }

  async sentTargets(source: string) {
    return this.all<{ target_id: string }>(
      `SELECT target_id FROM delivery_run WHERE release_id = ? AND status = 'succeeded'
         AND reason IS NOT 'paused'
       UNION SELECT target_id FROM release_delivery_receipt WHERE release_id = ?`,
      [source, source],
      row => ({ target_id: row['target_id'] as string })
    ).map(row => row.target_id);
  }

  async reserveRollback(request: RollbackRequest) {
    return (
      this.run(
        `INSERT INTO release_rollback_request (source_id, user_id, request_key, release_id, fingerprint)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (source_id, user_id, request_key) DO NOTHING`,
        [
          request.source_id,
          request.user_id,
          request.request_key,
          request.release_id,
          request.fingerprint
        ]
      ).changes === 1
    );
  }

  async getRollbackRequest(key: Pick<RollbackRequest, 'source_id' | 'user_id' | 'request_key'>) {
    return this.get<RollbackRequest>(
      `SELECT * FROM release_rollback_request WHERE source_id = ? AND user_id = ? AND request_key = ?`,
      [key.source_id, key.user_id, key.request_key]
    );
  }

  async watchers(workspace: string, channel: string) {
    return this.all<{ user_id: string }>(
      `SELECT user_id FROM channel_release_watch WHERE workspace_id = ? AND channel_code = ?`,
      [workspace, channel],
      row => ({ user_id: row['user_id'] as string })
    ).map(row => row.user_id);
  }

  async setWatch(workspace: string, channel: string, user: string, watch: boolean) {
    if (watch) {
      this.run(
        `INSERT INTO channel_release_watch (workspace_id, channel_code, user_id) VALUES (?, ?, ?)
        ON CONFLICT DO NOTHING`,
        [workspace, channel, user]
      );
    } else {
      this.run(
        `DELETE FROM channel_release_watch WHERE workspace_id = ? AND channel_code = ? AND user_id = ?`,
        [workspace, channel, user]
      );
    }
  }

  async createRelease(release: Omit<ReleaseDb, 'number' | 'revision'>) {
    this.run(
      `INSERT INTO workspace_release (id, workspace_id, number, name, created_by, token_id,
         created_at, selection)
       SELECT ?, ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, ?, ?
       FROM workspace_release WHERE workspace_id = ?`,
      [
        release.id,
        release.workspace_id,
        release.name,
        release.created_by,
        release.token_id,
        release.created_at.toISOString(),
        JSON.stringify(release.selection),
        release.workspace_id
      ]
    );
    return this.get<{ number: number }>('SELECT number FROM workspace_release WHERE id = ?', [
      release.id
    ])!.number;
  }

  async addPart(workspace: string, release: string, part: NewChannelRelease) {
    this.run(
      `INSERT INTO channel_release (id, workspace_release_id, workspace_id, channel_code, locale,
         name, created_by, token_id, created_at, job_run_id, rollback_source_id)
       SELECT ?, id, workspace_id, ?, ?, name, created_by, token_id, created_at, ?, ?
       FROM workspace_release WHERE workspace_id = ? AND id = ?`,
      [
        part.id,
        part.channel_code,
        part.locale,
        part.job_run_id ?? null,
        part.rollback_source_id ?? null,
        workspace,
        release
      ]
    );
  }

  async removePart(workspace: string, id: string) {
    this.run('DELETE FROM channel_release WHERE workspace_id = ? AND id = ?', [workspace, id]);
  }

  async getRelease(workspace: string, id: string) {
    return this.get(
      `SELECT id, workspace_id, number, name, created_by, token_id, created_at, selection, revision
       FROM workspace_release WHERE workspace_id = ? AND id = ?`,
      [workspace, id],
      (row): ReleaseDb => ({
        ...(row as unknown as ReleaseDb),
        created_at: new Date(row['created_at'] as string),
        selection: readReleaseSelection(JSON.parse(row['selection'] as string))
      })
    );
  }

  /** The releases the filter leaves, as rows of `w` with the `release_group` each is in. */
  private listed(workspace: string, { channel, target, q, since }: ReleaseListFilter) {
    const clauses = ['w.workspace_id = ?'];
    const params: unknown[] = [JSON.stringify(UNDERWAY), workspace, workspace];
    const add = (clause: string, ...values: unknown[]) => {
      clauses.push(clause);
      params.push(...values);
    };
    const part = 'SELECT 1 FROM channel_release r WHERE r.workspace_release_id = w.id';
    if (channel === undefined) add(`EXISTS (${part})`);
    else add(`EXISTS (${part} AND r.channel_code = ?)`, channel);
    if (target !== undefined) {
      add(
        `EXISTS (${part} AND ? IN
          (SELECT value FROM json_each(json_extract(r.publication, '$.options.targets'))))`,
        target
      );
    }
    if (q !== undefined && q !== '') {
      add(
        `(w.name LIKE ? ESCAPE '\\' OR ? IN (w.number || '', 'r' || w.number))`,
        likePattern(q),
        q.toLowerCase()
      );
    }
    if (since !== undefined) add('w.created_at >= ?', since.toISOString());
    return {
      sql: `SELECT w.*, CASE
          WHEN EXISTS (${part} AND json_extract(r.publication, '$.state') IN
            (SELECT value FROM json_each(?))) THEN 'upcoming'
          WHEN w.id IN (SELECT s.workspace_release_id FROM channel_release b
            JOIN channel_release s ON s.id = b.rollback_source_id
            WHERE b.workspace_id = ? AND b.published_at IS NOT NULL) THEN 'rolled_back'
          WHEN EXISTS (${part} AND r.published_at IS NOT NULL) THEN 'published'
        END AS release_group
        FROM workspace_release w WHERE ${clauses.join(' AND ')}`,
      params
    };
  }

  async listReleases(
    workspace: string,
    {
      offset,
      limit,
      group,
      ...filter
    }: ReleaseListFilter & { group?: ReleaseGroup | undefined; offset: number; limit: number }
  ) {
    const { sql, params } = this.listed(workspace, filter);
    return this.all(
      `SELECT id, workspace_id, number, name, created_by, token_id, created_at, revision
       FROM (${sql}) WHERE ${group === undefined ? 'true' : 'release_group = ?'}
       ORDER BY number DESC LIMIT ? OFFSET ?`,
      [...params, ...(group === undefined ? [] : [group]), limit, offset],
      (row): Omit<ReleaseDb, 'selection'> => ({
        ...(row as unknown as ReleaseDb),
        created_at: new Date(row['created_at'] as string)
      })
    );
  }

  async countReleases(workspace: string, filter: ReleaseListFilter) {
    const { sql, params } = this.listed(workspace, filter);
    return this.get<ReleaseGroupCounts>(
      `SELECT COUNT(*) AS "all",
         COUNT(*) FILTER (WHERE release_group = 'upcoming') AS upcoming,
         COUNT(*) FILTER (WHERE release_group = 'published') AS published,
         COUNT(*) FILTER (WHERE release_group = 'rolled_back') AS rolled_back
       FROM (${sql})`,
      params
    )!;
  }

  async rolledBackBy(releases: readonly string[]) {
    return new Map(
      this.all(
        `SELECT s.workspace_release_id AS source, w.id, w.number
         FROM channel_release s JOIN channel_release b ON b.rollback_source_id = s.id
         JOIN workspace_release w ON w.id = b.workspace_release_id
         WHERE s.workspace_release_id IN (SELECT value FROM json_each(?))
           AND b.published_at IS NOT NULL
         ORDER BY w.number`,
        [JSON.stringify(releases)],
        // The last one of each counts
        row =>
          [
            row['source'] as string,
            { id: row['id'] as string, number: row['number'] as number }
          ] as const
      )
    );
  }

  async countChanged(releases: readonly string[]) {
    return new Map(
      this.all(
        `SELECT r.workspace_release_id AS id, COUNT(DISTINCT c.product_id) AS products
         FROM release_change c JOIN channel_release r ON r.id = c.release_id
         WHERE r.workspace_release_id IN (SELECT value FROM json_each(?))
         GROUP BY r.workspace_release_id`,
        [JSON.stringify(releases)],
        row => [row['id'] as string, row['products'] as number] as const
      )
    );
  }

  /** What a release changes, as rows with the channel and locale. */
  private changesOf(id: string, { kind, q }: ReleaseChangeFilter) {
    const clauses = ['r.workspace_release_id = ?'];
    const params: unknown[] = [id];
    if (kind !== undefined) {
      clauses.push('c.kind = ?');
      params.push(kind);
    }
    if (q !== undefined && q !== '') {
      const pattern = likePattern(q);
      clauses.push(`(EXISTS (SELECT 1 FROM search_value s WHERE s.workspace_id = r.workspace_id
          AND s.entity_id = c.product_id AND s.text LIKE ? ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM external_identifier x WHERE x.workspace_id = r.workspace_id
          AND x.entity_id = c.product_id AND x.id LIKE ? ESCAPE '\\'))`);
      params.push(pattern, pattern);
    }
    return {
      sql: `SELECT c.*, r.channel_code, r.locale
        FROM release_change c JOIN channel_release r ON r.id = c.release_id
        WHERE ${clauses.join(' AND ')}`,
      params
    };
  }

  async listChanges(
    id: string,
    { offset, limit, ...filter }: ReleaseChangeFilter & { offset: number; limit: number }
  ) {
    const { sql, params } = this.changesOf(id, filter);
    return this.all(
      `WITH own AS (${sql})
       SELECT release_id, target_id, product_id, entity_id, kind, fields FROM own
       WHERE product_id IN (
         SELECT DISTINCT product_id FROM own ORDER BY product_id LIMIT ? OFFSET ?
       )
       ORDER BY product_id, channel_code, locale, target_id, entity_id`,
      [...params, limit, offset],
      row => ({ ...row, fields: JSON.parse(row['fields'] as string) }) as unknown as StoredChange
    );
  }

  async countChanges(id: string, filter: ReleaseChangeFilter) {
    const { sql, params } = this.changesOf(id, filter);
    return this.get<{ products: number }>(
      `SELECT COUNT(DISTINCT product_id) AS products FROM (${sql})`,
      params
    )!.products;
  }

  async listParts(workspace: string, releases: readonly string[]) {
    return this.all(
      `${summaries} WHERE r.workspace_id = ?
         AND r.workspace_release_id IN (SELECT value FROM json_each(?))
       ORDER BY r.channel_code, r.locale, r.id`,
      [workspace, JSON.stringify(releases)],
      toSummary
    );
  }

  async updateRelease(
    workspace: string,
    id: string,
    revision: number,
    { due, selection }: { due: Date | null; selection?: ReleaseRequest['selection'] }
  ) {
    const updated =
      this.run(
        `UPDATE workspace_release SET revision = revision + 1, due = ?,
           selection = COALESCE(?, selection)
         WHERE workspace_id = ? AND id = ? AND revision = ?`,
        [
          due?.toISOString() ?? null,
          selection ? JSON.stringify(selection) : null,
          workspace,
          id,
          revision
        ]
      ).changes === 1;
    if (updated && selection) {
      this.run(
        'UPDATE channel_release SET resolved_criteria = NULL WHERE workspace_release_id = ?',
        [id]
      );
    }
    return updated;
  }

  async updatePart(workspace: string, id: string, update: PublicationUpdate) {
    const { data, capture, criteria, reset, changes } = update;
    this.run(
      `UPDATE channel_release SET publication = ?, captured_at = COALESCE(?, captured_at),
        selected_products = COALESCE(?, selected_products), excluded_products = COALESCE(?, excluded_products),
        records = COALESCE(?, records), snapshot = COALESCE(?, snapshot), snapshot_roots = COALESCE(?, snapshot_roots),
        resolved_criteria = COALESCE(?, resolved_criteria)
       WHERE workspace_id = ? AND id = ?`,
      [
        JSON.stringify(data),
        capture?.captured_at.toISOString() ?? null,
        capture?.selected_products ?? null,
        capture?.excluded_products ?? null,
        capture?.records ?? null,
        capture?.snapshot ?? null,
        capture?.roots ? JSON.stringify(capture.roots) : null,
        criteria ? JSON.stringify(criteria) : null,
        workspace,
        id
      ]
    );
    if (reset) {
      this.run(
        `UPDATE channel_release SET captured_at = NULL, selected_products = NULL,
          excluded_products = NULL, records = NULL, snapshot = NULL, snapshot_roots = NULL
         WHERE id = ?`,
        [id]
      );
      this.run('DELETE FROM release_record WHERE release_id = ?', [id]);
    }
    this.storeRecords(workspace, id, capture);
    if (changes === undefined) return;
    this.run('DELETE FROM release_change WHERE release_id = ?', [id]);
    this.run(
      `INSERT INTO release_change (release_id, target_id, product_id, entity_id, kind, fields)
       SELECT ?, json_extract(value, '$.target_id'), json_extract(value, '$.product_id'),
         json_extract(value, '$.entity_id'), json_extract(value, '$.kind'),
         json_extract(value, '$.fields')
       FROM json_each(?)`,
      [id, JSON.stringify(changes)]
    );
  }

  async dueReleases(at: Date, limit: number) {
    return this.all(
      'SELECT workspace_id, id FROM workspace_release WHERE due <= ? ORDER BY due, id LIMIT ?',
      [at.toISOString(), limit],
      row => ({ workspace_id: row['workspace_id'] as string, id: row['id'] as string })
    );
  }

  async unsentPublications(workspace: string, channel: string) {
    return this.all<UnsentPublication>(
      `SELECT id, workspace_release_id AS release_id, name,
         json_extract(publication, '$.options.targets') AS targets
       FROM channel_release WHERE workspace_id = ? AND channel_code = ?
         AND json_extract(publication, '$.state') IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id`,
      [workspace, channel, JSON.stringify(UNSENT_STATES)],
      row => ({
        id: row['id'] as string,
        release_id: row['release_id'] as string,
        name: row['name'] as string,
        targets: JSON.parse(row['targets'] as string) as string[]
      })
    );
  }

  async waitingSnapshots(workspace: string, channel: string) {
    return this.all(
      `SELECT snapshot FROM channel_release WHERE workspace_id = ? AND channel_code = ?
         AND snapshot IS NOT NULL AND published_at IS NULL
         AND COALESCE(json_extract(publication, '$.state'), '') <> 'cancelled'`,
      [workspace, channel],
      row => row['snapshot'] as string
    );
  }

  async getPolicy(workspace: string) {
    const row = this.get<{ policy: string }>(
      'SELECT policy FROM workspace_release_policy WHERE workspace_id = ?',
      [workspace]
    );
    return row === null ? null : (JSON.parse(row.policy) as ReleasePolicy);
  }

  async setPolicy(workspace: string, policy: ReleasePolicy) {
    this.run(
      `INSERT INTO workspace_release_policy (workspace_id, policy) VALUES (?, ?)
      ON CONFLICT (workspace_id) DO UPDATE SET policy = excluded.policy`,
      [workspace, JSON.stringify(policy)]
    );
  }

  async previousPublished(workspace: string, channel: string, locale: string, id: string) {
    return (
      this.get<{ id: string }>(
        `SELECT id FROM channel_release WHERE workspace_id = ?
      AND channel_code = ? AND locale = ? AND id <> ? AND published_at IS NOT NULL AND rollback_source_id IS NULL
        AND snapshot IS NOT NULL
      ORDER BY published_at DESC, id DESC LIMIT 1`,
        [workspace, channel, locale, id]
      )?.id ?? null
    );
  }

  async latestPublished(workspace: string, channel: string) {
    return this.all(
      `${summaries} WHERE r.id IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (PARTITION BY locale
                                         ORDER BY published_at DESC, id DESC) AS position
           FROM channel_release WHERE workspace_id = ? AND channel_code = ?
             AND published_at IS NOT NULL
             AND (snapshot IS NOT NULL OR rollback_source_id IS NOT NULL)
         ) WHERE position = 1)
       ORDER BY r.locale`,
      [workspace, channel],
      toSummary
    );
  }

  async markPublished(id: string, at: Date) {
    this.run('UPDATE channel_release SET published_at = ? WHERE id = ? AND published_at IS NULL', [
      at.toISOString(),
      id
    ]);
  }

  async getRequest(workspace: string, id: string) {
    return this.get(
      `SELECT r.id, w.id AS release_id, r.workspace_id, r.channel_code, r.locale, r.name,
          r.created_by, r.token_id, r.created_at, r.job_run_id, w.selection
       FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
       WHERE r.workspace_id = ? AND r.id = ?
         AND (r.job_run_id IS NOT NULL OR r.publication IS NOT NULL)`,
      [workspace, id],
      (row): ReleaseRequest => ({
        ...(row as unknown as ReleaseRequest),
        created_at: new Date(row['created_at'] as string),
        selection: readReleaseSelection(JSON.parse(row['selection'] as string))
      })
    );
  }

  async getCriteria(workspace: string, channel: string, id: string) {
    return this.get(
      `SELECT w.selection, r.created_by, r.resolved_criteria
       FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
       WHERE r.workspace_id = ? AND r.channel_code = ? AND r.id = ?`,
      [workspace, channel, id],
      row => ({
        selection: readReleaseSelection(JSON.parse(row['selection'] as string)),
        created_by: row['created_by'] as string,
        resolved: readResolvedCriteria(
          JSON.parse((row['resolved_criteria'] as string | null) ?? 'null')
        )
      })
    );
  }

  async getSummary(workspace: string, channel: string, id: string) {
    return this.get(
      `${summaries} WHERE r.workspace_id = ? AND r.channel_code = ? AND r.id = ?`,
      [workspace, channel, id],
      toSummary
    );
  }

  async list(workspace: string, channel: string, filter: ReleaseFilter) {
    return this.all(
      `${summaries}
       WHERE r.workspace_id = ? AND r.channel_code = ? AND (? IS NULL OR r.locale = ?)
         AND (NOT ? OR (r.captured_at IS NOT NULL AND r.publication IS NULL))
       ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`,
      [
        workspace,
        channel,
        filter.locale ?? null,
        filter.locale ?? null,
        filter.ready ? 1 : 0,
        filter.limit,
        filter.offset
      ],
      toSummary
    );
  }

  async complete(workspace: string, id: string, jobId: string, capture: ReleaseCapture) {
    const completed =
      this.run(
        `UPDATE channel_release
       SET captured_at = ?, selected_products = ?, excluded_products = ?, records = ?, snapshot = ?, snapshot_roots = ?,
         resolved_criteria = ?
       WHERE workspace_id = ? AND id = ? AND job_run_id = ? AND captured_at IS NULL`,
        [
          capture.captured_at.toISOString(),
          capture.selected_products,
          capture.excluded_products,
          capture.records,
          capture.snapshot,
          capture.roots ? JSON.stringify(capture.roots) : null,
          capture.criteria ? JSON.stringify(capture.criteria) : null,
          workspace,
          id,
          jobId
        ]
      ).changes === 1;
    if (completed) this.storeRecords(workspace, id, capture);
    return completed;
  }

  async readSnapshot(workspace: string, channel: string, locale: string, id: string) {
    return (
      this.get<{ snapshot: string }>(
        `SELECT snapshot FROM channel_release WHERE workspace_id = ? AND channel_code = ?
         AND locale = ? AND id = ? AND captured_at IS NOT NULL`,
        [workspace, channel, locale, id]
      )?.snapshot ?? null
    );
  }
}
