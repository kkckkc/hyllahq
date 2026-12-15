import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type ReleaseCapture,
  type ReleaseFilter,
  type ReleaseRequest,
  type ReleasesDatabase,
  releaseSummaryColumns,
  type ReleaseSummary
} from './releasesDatabase';

const summaries = `SELECT ${releaseSummaryColumns}
  FROM channel_release r LEFT JOIN job_run j ON j.id = r.job_run_id`;

const toSummary = (row: Record<string, unknown>): ReleaseSummary => ({
  ...(row as unknown as ReleaseSummary),
  created_at: new Date(row['created_at'] as string),
  captured_at: row['captured_at'] === null ? null : new Date(row['captured_at'] as string)
});

export class SqliteReleasesDatabase extends SqliteDatabaseBase implements ReleasesDatabase {
  async create(release: ReleaseRequest) {
    this.run(
      `INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
        token_id, created_at, job_run_id, selection) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        JSON.stringify(release.selection)
      ]
    );
  }

  async getRequest(workspace: string, id: string) {
    return this.get(
      `SELECT id, workspace_id, channel_code, locale, name, created_by, token_id, created_at,
          job_run_id, selection
       FROM channel_release WHERE workspace_id = ? AND id = ? AND job_run_id IS NOT NULL`,
      [workspace, id],
      (row): ReleaseRequest => ({
        ...(row as unknown as ReleaseRequest),
        created_at: new Date(row['created_at'] as string),
        selection: JSON.parse(row['selection'] as string) as ReleaseRequest['selection']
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
         AND (NOT ? OR r.captured_at IS NOT NULL)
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
    return (
      this.run(
        `UPDATE channel_release
       SET captured_at = ?, selected_products = ?, excluded_products = ?, records = ?, snapshot = ?
       WHERE workspace_id = ? AND id = ? AND job_run_id = ? AND captured_at IS NULL`,
        [
          capture.captured_at.toISOString(),
          capture.selected_products,
          capture.excluded_products,
          capture.records,
          capture.snapshot,
          workspace,
          id,
          jobId
        ]
      ).changes === 1
    );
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
