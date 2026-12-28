import type { ReleasePolicy } from '@hyllahq/api-types/releasesContract';
import { readReleaseSelection, readResolvedCriteria } from '../../filters/storedFilters';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type PublicationUpdate,
  type RecordSequence,
  type ReleaseCapture,
  type ReleasedRecord,
  type ReleaseFilter,
  type ReleaseRequest,
  type ReleasesDatabase,
  releaseSummaryColumns,
  type ReleaseReceipt,
  type RollbackRequest,
  type RollbackTargetState,
  type ReleaseSummary,
  UNSENT_STATES,
  type UnsentPublication
} from './releasesDatabase';

const summaries = `SELECT ${releaseSummaryColumns}
  FROM channel_release r LEFT JOIN job_run j ON j.id = r.job_run_id`;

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
        "SELECT json_extract(selection, '$.entity_type_id') AS entity_type_id FROM channel_release WHERE workspace_id = ? AND id = ?",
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

  async sentTargets(source: string) {
    return this.all<{ target_id: string }>(
      `SELECT target_id FROM delivery_run WHERE release_id = ? AND status = 'succeeded'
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

  async updatePublication(
    workspace: string,
    id: string,
    revision: number,
    update: PublicationUpdate
  ) {
    const { data, due, capture, criteria, selection, reset } = update;
    const chosen = selection ? JSON.stringify(selection) : null;
    const updated =
      this.run(
        `UPDATE channel_release SET publication = ?, publication_revision = publication_revision + 1,
        publication_due = ?, captured_at = COALESCE(?, captured_at),
        selected_products = COALESCE(?, selected_products), excluded_products = COALESCE(?, excluded_products),
        records = COALESCE(?, records), snapshot = COALESCE(?, snapshot), snapshot_roots = COALESCE(?, snapshot_roots),
        resolved_criteria = COALESCE(?, CASE WHEN ? IS NULL THEN resolved_criteria END),
        selection = COALESCE(?, selection)
       WHERE workspace_id = ? AND id = ? AND publication_revision = ?`,
        [
          JSON.stringify(data),
          due?.toISOString() ?? null,
          capture?.captured_at.toISOString() ?? null,
          capture?.selected_products ?? null,
          capture?.excluded_products ?? null,
          capture?.records ?? null,
          capture?.snapshot ?? null,
          capture?.roots ? JSON.stringify(capture.roots) : null,
          criteria ? JSON.stringify(criteria) : null,
          chosen,
          chosen,
          workspace,
          id,
          revision
        ]
      ).changes === 1;
    if (updated && reset) {
      this.run(
        `UPDATE channel_release SET captured_at = NULL, selected_products = NULL,
          excluded_products = NULL, records = NULL, snapshot = NULL, snapshot_roots = NULL
         WHERE id = ?`,
        [id]
      );
      this.run('DELETE FROM release_record WHERE release_id = ?', [id]);
    }
    if (updated) this.storeRecords(workspace, id, capture);
    return updated;
  }

  async duePublications(at: Date, limit: number) {
    return this.all<{ workspace_id: string; channel_code: string; id: string }>(
      `SELECT workspace_id, channel_code, id FROM channel_release WHERE publication_due <= ?
       ORDER BY publication_due, id LIMIT ?`,
      [at.toISOString(), limit],
      row => ({
        workspace_id: row['workspace_id'] as string,
        channel_code: row['channel_code'] as string,
        id: row['id'] as string
      })
    );
  }

  async unsentPublications(workspace: string, channel: string) {
    return this.all<UnsentPublication>(
      `SELECT id, name, json_extract(publication, '$.options.targets') AS targets
       FROM channel_release WHERE workspace_id = ? AND channel_code = ?
         AND json_extract(publication, '$.state') IN (SELECT value FROM json_each(?))
       ORDER BY created_at, id`,
      [workspace, channel, JSON.stringify(UNSENT_STATES)],
      row => ({
        id: row['id'] as string,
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

  async markPublished(id: string, at: Date) {
    this.run('UPDATE channel_release SET published_at = ? WHERE id = ? AND published_at IS NULL', [
      at.toISOString(),
      id
    ]);
  }

  async create(release: ReleaseRequest) {
    this.run(
      `INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
        token_id, created_at, job_run_id, selection, rollback_source_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        release.id,
        release.workspace_id,
        release.channel_code,
        release.locale,
        release.name,
        release.created_by,
        release.token_id,
        release.created_at.toISOString(),
        release.job_run_id,
        JSON.stringify(release.selection),
        release.rollback_source_id ?? null
      ]
    );
  }

  async getRequest(workspace: string, id: string) {
    return this.get(
      `SELECT id, workspace_id, channel_code, locale, name, created_by, token_id, created_at,
          job_run_id, selection
       FROM channel_release WHERE workspace_id = ? AND id = ?
         AND (job_run_id IS NOT NULL OR publication IS NOT NULL)`,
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
      `SELECT selection, created_by, resolved_criteria FROM channel_release
       WHERE workspace_id = ? AND channel_code = ? AND id = ?`,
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
