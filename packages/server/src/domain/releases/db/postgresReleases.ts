import type { ReleasePolicy } from '@hyllahq/api-types/releasesContract';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  type PublicationUpdate,
  type ReleaseCapture,
  type ReleaseFilter,
  type ReleaseRequest,
  type ReleasesDatabase,
  releaseSummaryColumns,
  type ReleaseSummary
} from './releasesDatabase';

export class PostgresReleasesDatabase extends PostgresDatabaseBase implements ReleasesDatabase {
  async updatePublication(
    workspace: string,
    id: string,
    revision: number,
    update: PublicationUpdate
  ) {
    const { data, due, capture } = update;
    const result = await this.sql`
      UPDATE channel_release SET publication = ${JSON.stringify(data)},
        publication_revision = publication_revision + 1, publication_due = ${due},
        captured_at = COALESCE(${capture?.captured_at ?? null}, captured_at),
        selected_products = COALESCE(${capture?.selected_products ?? null}, selected_products),
        excluded_products = COALESCE(${capture?.excluded_products ?? null}, excluded_products),
        records = COALESCE(${capture?.records ?? null}, records), snapshot = COALESCE(${capture?.snapshot ?? null}, snapshot)
      WHERE workspace_id = ${workspace} AND id = ${id} AND publication_revision = ${revision}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async duePublications(at: Date, limit: number) {
    return await this.sql<{ workspace_id: string; channel_code: string; id: string }[]>`
      SELECT workspace_id, channel_code, id FROM channel_release WHERE publication_due <= ${at}
      ORDER BY publication_due, id LIMIT ${limit}
    `.catch(normalizePostgresError);
  }

  async getPolicy(workspace: string) {
    const [row] = await this.sql<{ policy: string }[]>`
      SELECT policy FROM workspace_release_policy WHERE workspace_id = ${workspace}
    `.catch(normalizePostgresError);
    return row === undefined ? null : (JSON.parse(row.policy) as ReleasePolicy);
  }

  async setPolicy(workspace: string, policy: ReleasePolicy) {
    await this.sql`
      INSERT INTO workspace_release_policy (workspace_id, policy) VALUES (${workspace}, ${JSON.stringify(policy)})
      ON CONFLICT (workspace_id) DO UPDATE SET policy = excluded.policy
    `.catch(normalizePostgresError);
  }

  async previousPublished(workspace: string, channel: string, locale: string, id: string) {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM channel_release WHERE workspace_id = ${workspace} AND channel_code = ${channel}
        AND locale = ${locale} AND id <> ${id} AND published_at IS NOT NULL
      ORDER BY published_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return row?.id ?? null;
  }

  async markPublished(id: string, at: Date) {
    await this.sql`
      UPDATE channel_release SET published_at = ${at} WHERE id = ${id} AND published_at IS NULL
    `.catch(normalizePostgresError);
  }

  async create(release: ReleaseRequest) {
    await this.sql`
      INSERT INTO channel_release (id, workspace_id, channel_code, locale, name, created_by,
        token_id, created_at, job_run_id, selection)
      VALUES (${release.id}, ${release.workspace_id}, ${release.channel_code}, ${release.locale},
        ${release.name}, ${release.created_by}, ${release.token_id}, ${release.created_at},
        ${release.job_run_id}, ${JSON.stringify(release.selection)})
    `.catch(normalizePostgresError);
  }

  async getRequest(workspace: string, id: string) {
    const [row] = await this.sql<(Omit<ReleaseRequest, 'selection'> & { selection: string })[]>`
      SELECT id, workspace_id, channel_code, locale, name, created_by, token_id, created_at,
        job_run_id, selection
      FROM channel_release WHERE workspace_id = ${workspace} AND id = ${id}
        AND (job_run_id IS NOT NULL OR publication IS NOT NULL)
    `.catch(normalizePostgresError);
    return row === undefined
      ? null
      : { ...row, selection: JSON.parse(row.selection) as ReleaseRequest['selection'] };
  }

  async getSummary(workspace: string, channel: string, id: string) {
    const [row] = await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)}
      FROM channel_release r LEFT JOIN job_run j ON j.id = r.job_run_id
      WHERE r.workspace_id = ${workspace} AND r.channel_code = ${channel} AND r.id = ${id}
    `.catch(normalizePostgresError);
    return row ?? null;
  }

  async list(workspace: string, channel: string, filter: ReleaseFilter) {
    return await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)}
      FROM channel_release r LEFT JOIN job_run j ON j.id = r.job_run_id
      WHERE r.workspace_id = ${workspace} AND r.channel_code = ${channel}
        AND (${filter.locale ?? null}::text IS NULL OR r.locale = ${filter.locale ?? null})
        AND (NOT ${filter.ready ?? false}::boolean OR (r.captured_at IS NOT NULL AND r.publication IS NULL))
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
  }

  async complete(workspace: string, id: string, jobId: string, capture: ReleaseCapture) {
    const result = await this.sql`
      UPDATE channel_release
      SET captured_at = ${capture.captured_at}, selected_products = ${capture.selected_products},
        excluded_products = ${capture.excluded_products}, records = ${capture.records},
        snapshot = ${capture.snapshot}
      WHERE workspace_id = ${workspace} AND id = ${id} AND job_run_id = ${jobId}
        AND captured_at IS NULL
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async readSnapshot(workspace: string, channel: string, locale: string, id: string) {
    const [row] = await this.sql<{ snapshot: string }[]>`
      SELECT snapshot FROM channel_release
      WHERE workspace_id = ${workspace} AND channel_code = ${channel} AND locale = ${locale}
        AND id = ${id} AND captured_at IS NOT NULL
    `.catch(normalizePostgresError);
    return row?.snapshot ?? null;
  }
}
