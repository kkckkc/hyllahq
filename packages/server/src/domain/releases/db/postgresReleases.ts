import type { ReleasePolicy } from '@hyllahq/api-types/releasesContract';
import type { ReleaseGroup } from '@hyllahq/api-types/workspaceReleasesContract';
import { likePattern } from '../../entities/db/entitiesDatabase';
import { UNDERWAY } from '../releaseState';
import { readReleaseSelection, readResolvedCriteria } from '../../filters/storedFilters';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

export class PostgresReleasesDatabase extends PostgresDatabaseBase implements ReleasesDatabase {
  async getEntityType(workspace: string, id: string) {
    const [row] = await this.sql<{ entity_type_id: string }[]>`
      SELECT w.selection::jsonb ->> 'entity_type_id' AS entity_type_id
      FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
      WHERE r.workspace_id = ${workspace} AND r.id = ${id}`;
    return row?.entity_type_id ?? null;
  }

  async listRecords(id: string) {
    return await this.sql<RecordSequence[]>`
      SELECT entity_id, sequence FROM release_record WHERE release_id = ${id} ORDER BY entity_id
    `.catch(normalizePostgresError);
  }

  async releasesOf(workspace: string, entityIds: readonly string[]) {
    return await this.sql<ReleasedRecord[]>`
      SELECT x.release_id, x.entity_id, x.sequence, r.name, r.channel_code, r.locale,
        r.published_at, r.rollback_source_id
      FROM release_record x JOIN channel_release r ON r.id = x.release_id
      WHERE x.workspace_id = ${workspace} AND x.entity_id = ANY(${[...entityIds]}::text[])
        AND r.published_at IS NOT NULL
      ORDER BY r.published_at DESC, r.id DESC, x.entity_id
    `.catch(normalizePostgresError);
  }

  private async storeRecords(workspace: string, id: string, capture: ReleaseCapture | undefined) {
    const versions = capture?.versions ?? [];
    if (versions.length === 0) return;
    await this.sql`
      INSERT INTO release_record (release_id, workspace_id, entity_id, sequence)
      SELECT ${id}, ${workspace}, v.entity_id, v.sequence
      FROM json_to_recordset(${JSON.stringify(versions)}::text::json)
        AS v(entity_id TEXT, sequence INTEGER)
      ON CONFLICT DO NOTHING
    `.catch(normalizePostgresError);
  }

  async getRoots(id: string) {
    const [row] = await this.sql<
      { snapshot_roots: string | null }[]
    >`SELECT snapshot_roots FROM channel_release WHERE id = ${id}`;
    return JSON.parse(row?.snapshot_roots ?? '{}') as Record<string, string>;
  }

  async getRollbackState(target: string) {
    const [row] = await this.sql<
      { state: string }[]
    >`SELECT state FROM target_rollback_state WHERE target_id = ${target}`;
    return row === undefined ? null : (JSON.parse(row.state) as RollbackTargetState);
  }

  async setRollbackState(target: string, state: RollbackTargetState | null) {
    if (state === null) {
      await this.sql`DELETE FROM target_rollback_state WHERE target_id = ${target}`;
      return;
    }
    await this
      .sql`INSERT INTO target_rollback_state (target_id, state) VALUES (${target}, ${JSON.stringify(state)})
      ON CONFLICT (target_id) DO UPDATE SET state = excluded.state`;
  }

  async storeReceipt(receipt: ReleaseReceipt) {
    await this.sql`INSERT INTO release_delivery_receipt (run_id, release_id, target_id, receipt)
      VALUES (${receipt.run_id}, ${receipt.release_id}, ${receipt.target_id}, ${JSON.stringify(receipt)})
      ON CONFLICT (run_id) DO NOTHING`;
  }

  async listReceipts(source: string) {
    const rows = await this.sql<
      { receipt: string }[]
    >`SELECT receipt FROM release_delivery_receipt WHERE release_id = ${source}`;
    return rows.map(row => JSON.parse(row.receipt) as ReleaseReceipt);
  }

  async listReceiptsOfRuns(runs: readonly string[]) {
    const rows = await this.sql<{ receipt: string }[]>`
      SELECT receipt FROM release_delivery_receipt
      WHERE run_id = ANY(${[...runs]}::text[]) ORDER BY run_id`;
    return rows.map(row => JSON.parse(row.receipt) as ReleaseReceipt);
  }

  async sentTargets(source: string) {
    const rows = await this.sql<{ target_id: string }[]>`
      SELECT target_id FROM delivery_run WHERE release_id = ${source} AND status = 'succeeded'
        AND reason IS DISTINCT FROM 'paused'
      UNION SELECT target_id FROM release_delivery_receipt WHERE release_id = ${source}`;
    return rows.map(row => row.target_id);
  }

  async reserveRollback(request: RollbackRequest) {
    const result = await this.sql`INSERT INTO release_rollback_request ${this.sql(request)}
      ON CONFLICT (source_id, user_id, request_key) DO NOTHING`;
    return result.count === 1;
  }

  async getRollbackRequest(key: Pick<RollbackRequest, 'source_id' | 'user_id' | 'request_key'>) {
    const [row] = await this.sql<
      RollbackRequest[]
    >`SELECT * FROM release_rollback_request WHERE source_id = ${key.source_id}
      AND user_id = ${key.user_id} AND request_key = ${key.request_key}`;
    return row ?? null;
  }

  async watchers(workspace: string, channel: string) {
    const rows = await this.sql<{ user_id: string }[]>`SELECT user_id FROM channel_release_watch
      WHERE workspace_id = ${workspace} AND channel_code = ${channel}`;
    return rows.map(row => row.user_id);
  }

  async setWatch(workspace: string, channel: string, user: string, watch: boolean) {
    if (watch) {
      await this.sql`INSERT INTO channel_release_watch (workspace_id, channel_code, user_id)
        VALUES (${workspace}, ${channel}, ${user}) ON CONFLICT DO NOTHING`;
    } else {
      await this
        .sql`DELETE FROM channel_release_watch WHERE workspace_id = ${workspace} AND channel_code = ${channel} AND user_id = ${user}`;
    }
  }

  async createRelease(release: Omit<ReleaseDb, 'number' | 'revision'>) {
    // Two at once would otherwise get the same number
    const key = `release-number:${release.workspace_id}`;
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.catch(
      normalizePostgresError
    );
    const [row] = await this.sql<{ number: number }[]>`
      INSERT INTO workspace_release (id, workspace_id, number, name, created_by, token_id,
        created_at, selection)
      SELECT ${release.id}, ${release.workspace_id}, COALESCE(MAX(number), 0) + 1, ${release.name},
        ${release.created_by}, ${release.token_id}, ${release.created_at}::timestamptz,
        ${JSON.stringify(release.selection)}
      FROM workspace_release WHERE workspace_id = ${release.workspace_id}
      RETURNING number
    `.catch(normalizePostgresError);
    return row!.number;
  }

  async addPart(workspace: string, release: string, part: NewChannelRelease) {
    await this.sql`
      INSERT INTO channel_release (id, workspace_release_id, workspace_id, channel_code, locale,
        name, created_by, token_id, created_at, job_run_id, rollback_source_id)
      SELECT ${part.id}, id, workspace_id, ${part.channel_code}, ${part.locale}, name, created_by,
        token_id, created_at, ${part.job_run_id ?? null}, ${part.rollback_source_id ?? null}
      FROM workspace_release WHERE workspace_id = ${workspace} AND id = ${release}
    `.catch(normalizePostgresError);
  }

  async removePart(workspace: string, id: string) {
    await this.sql`
      DELETE FROM channel_release WHERE workspace_id = ${workspace} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async getRelease(workspace: string, id: string) {
    const [row] = await this.sql<(Omit<ReleaseDb, 'selection'> & { selection: string })[]>`
      SELECT id, workspace_id, number, name, created_by, token_id, created_at, selection, revision
      FROM workspace_release WHERE workspace_id = ${workspace} AND id = ${id}
    `.catch(normalizePostgresError);
    return row === undefined
      ? null
      : { ...row, selection: readReleaseSelection(JSON.parse(row.selection)) };
  }

  /** The releases the filter leaves, as rows of `w` with the `release_group` each is in. */
  private listed(workspace: string, { channel, target, q, since }: ReleaseListFilter) {
    const none = this.sql``;
    const part = this.sql`SELECT 1 FROM channel_release r WHERE r.workspace_release_id = w.id`;
    return this.sql`
      SELECT w.*, CASE
        WHEN EXISTS (${part} AND r.publication::jsonb ->> 'state' = ANY(${[...UNDERWAY]}::text[]))
          THEN 'upcoming'
        WHEN w.id IN (SELECT s.workspace_release_id FROM channel_release b
          JOIN channel_release s ON s.id = b.rollback_source_id
          WHERE b.workspace_id = ${workspace} AND b.published_at IS NOT NULL) THEN 'rolled_back'
        WHEN EXISTS (${part} AND r.published_at IS NOT NULL) THEN 'published'
      END AS release_group
      FROM workspace_release w WHERE w.workspace_id = ${workspace}
        AND EXISTS (${part} ${channel === undefined ? none : this.sql`AND r.channel_code = ${channel}`})
        ${
          target === undefined
            ? none
            : this.sql`AND EXISTS (${part} AND ${target} IN (SELECT jsonb_array_elements_text(
                r.publication::jsonb #> '{options,targets}')))`
        }
        ${
          q === undefined || q === ''
            ? none
            : this.sql`AND (w.name ILIKE ${likePattern(q)}
                OR ${q.toLowerCase()}::text IN (w.number::text, 'r' || w.number::text))`
        }
        ${since === undefined ? none : this.sql`AND w.created_at >= ${since}`}`;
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
    return await this.sql<Omit<ReleaseDb, 'selection'>[]>`
      SELECT id, workspace_id, number, name, created_by, token_id, created_at, revision
      FROM (${this.listed(workspace, filter)}) l
      ${group === undefined ? this.sql`` : this.sql`WHERE l.release_group = ${group}`}
      ORDER BY number DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
  }

  async countReleases(workspace: string, filter: ReleaseListFilter) {
    const [row] = await this.sql<ReleaseGroupCounts[]>`
      SELECT COUNT(*)::int AS "all",
        (COUNT(*) FILTER (WHERE l.release_group = 'upcoming'))::int AS upcoming,
        (COUNT(*) FILTER (WHERE l.release_group = 'published'))::int AS published,
        (COUNT(*) FILTER (WHERE l.release_group = 'rolled_back'))::int AS rolled_back
      FROM (${this.listed(workspace, filter)}) l
    `.catch(normalizePostgresError);
    return row!;
  }

  async rolledBackBy(releases: readonly string[]) {
    const rows = await this.sql<{ source: string; id: string; number: number }[]>`
      SELECT s.workspace_release_id AS source, w.id, w.number
      FROM channel_release s JOIN channel_release b ON b.rollback_source_id = s.id
      JOIN workspace_release w ON w.id = b.workspace_release_id
      WHERE s.workspace_release_id = ANY(${[...releases]}::text[])
        AND b.published_at IS NOT NULL
      ORDER BY w.number
    `.catch(normalizePostgresError);
    // The last one of each counts
    return new Map(rows.map(({ source, id, number }) => [source, { id, number }]));
  }

  async countChanged(releases: readonly string[]) {
    const rows = await this.sql<{ id: string; products: number }[]>`
      SELECT r.workspace_release_id AS id, COUNT(DISTINCT c.product_id)::int AS products
      FROM release_change c JOIN channel_release r ON r.id = c.release_id
      WHERE r.workspace_release_id = ANY(${[...releases]}::text[])
      GROUP BY r.workspace_release_id
    `.catch(normalizePostgresError);
    return new Map(rows.map(({ id, products }) => [id, products]));
  }

  /** What a release changes, as rows with the channel and locale. */
  private changesOf(id: string, { kind, q }: ReleaseChangeFilter) {
    const none = this.sql``;
    const pattern = likePattern(q ?? '');
    return this.sql`
      SELECT c.*, r.channel_code, r.locale
      FROM release_change c JOIN channel_release r ON r.id = c.release_id
      WHERE r.workspace_release_id = ${id}
        ${kind === undefined ? none : this.sql`AND c.kind = ${kind}`}
        ${
          q === undefined || q === ''
            ? none
            : this.sql`AND (EXISTS (SELECT 1 FROM search_value s
                WHERE s.workspace_id = r.workspace_id AND s.entity_id = c.product_id
                  AND s.text ILIKE ${pattern})
              OR EXISTS (SELECT 1 FROM external_identifier x
                WHERE x.workspace_id = r.workspace_id AND x.entity_id = c.product_id
                  AND x.id ILIKE ${pattern}))`
        }`;
  }

  async listChanges(
    id: string,
    { offset, limit, ...filter }: ReleaseChangeFilter & { offset: number; limit: number }
  ) {
    const rows = await this.sql<(Omit<StoredChange, 'fields'> & { fields: string })[]>`
      WITH own AS (${this.changesOf(id, filter)})
      SELECT release_id, target_id, product_id, entity_id, kind, fields FROM own
      WHERE product_id IN (
        SELECT product_id FROM own GROUP BY product_id
        ORDER BY product_id COLLATE "C" LIMIT ${limit} OFFSET ${offset}
      )
      ORDER BY product_id COLLATE "C", channel_code COLLATE "C", locale COLLATE "C",
        target_id COLLATE "C", entity_id COLLATE "C"
    `.catch(normalizePostgresError);
    return rows.map(
      (row): StoredChange => ({
        ...row,
        fields: JSON.parse(row.fields) as StoredChange['fields']
      })
    );
  }

  async countChanges(id: string, filter: ReleaseChangeFilter) {
    const [row] = await this.sql<{ products: number }[]>`
      SELECT COUNT(DISTINCT product_id)::int AS products FROM (${this.changesOf(id, filter)}) c
    `.catch(normalizePostgresError);
    return row!.products;
  }

  async listParts(workspace: string, releases: readonly string[]) {
    return await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)} FROM ${this.sql.unsafe(releaseSummaryTables)}
      WHERE r.workspace_id = ${workspace}
        AND r.workspace_release_id = ANY(${[...releases]}::text[])
      ORDER BY r.channel_code COLLATE "C", r.locale COLLATE "C", r.id
    `.catch(normalizePostgresError);
  }

  async updateRelease(
    workspace: string,
    id: string,
    revision: number,
    { due, selection }: { due: Date | null; selection?: ReleaseRequest['selection'] }
  ) {
    const result = await this.sql`
      UPDATE workspace_release SET revision = revision + 1, due = ${due},
        selection = COALESCE(${selection ? JSON.stringify(selection) : null}, selection)
      WHERE workspace_id = ${workspace} AND id = ${id} AND revision = ${revision}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    if (selection) {
      await this.sql`
        UPDATE channel_release SET resolved_criteria = NULL WHERE workspace_release_id = ${id}
      `.catch(normalizePostgresError);
    }
    return true;
  }

  async updatePart(workspace: string, id: string, update: PublicationUpdate) {
    const { data, capture, criteria, reset, changes } = update;
    await this.sql`
      UPDATE channel_release SET publication = ${JSON.stringify(data)},
        captured_at = COALESCE(${capture?.captured_at ?? null}, captured_at),
        selected_products = COALESCE(${capture?.selected_products ?? null}, selected_products),
        excluded_products = COALESCE(${capture?.excluded_products ?? null}, excluded_products),
        records = COALESCE(${capture?.records ?? null}, records), snapshot = COALESCE(${capture?.snapshot ?? null}, snapshot),
        snapshot_roots = COALESCE(${capture?.roots ? JSON.stringify(capture.roots) : null}, snapshot_roots),
        resolved_criteria = COALESCE(${criteria ? JSON.stringify(criteria) : null}, resolved_criteria)
      WHERE workspace_id = ${workspace} AND id = ${id}
    `.catch(normalizePostgresError);
    if (reset) {
      await this.sql`
        UPDATE channel_release SET captured_at = NULL, selected_products = NULL,
          excluded_products = NULL, records = NULL, snapshot = NULL, snapshot_roots = NULL
        WHERE id = ${id}
      `.catch(normalizePostgresError);
      await this.sql`DELETE FROM release_record WHERE release_id = ${id}`.catch(
        normalizePostgresError
      );
    }
    await this.storeRecords(workspace, id, capture);
    if (changes === undefined) return;
    await this.sql`DELETE FROM release_change WHERE release_id = ${id}`.catch(
      normalizePostgresError
    );
    if (changes.length === 0) return;
    await this.sql`
      INSERT INTO release_change (release_id, target_id, product_id, entity_id, kind, fields)
      SELECT ${id}, v.target_id, v.product_id, v.entity_id, v.kind, v.fields::text
      FROM json_to_recordset(${JSON.stringify(changes)}::text::json)
        AS v(target_id TEXT, product_id TEXT, entity_id TEXT, kind TEXT, fields JSON)
    `.catch(normalizePostgresError);
  }

  async dueReleases(at: Date, limit: number) {
    return await this.sql<{ workspace_id: string; id: string }[]>`
      SELECT workspace_id, id FROM workspace_release WHERE due <= ${at}
      ORDER BY due, id LIMIT ${limit}
    `.catch(normalizePostgresError);
  }

  async unsentPublications(workspace: string, channel: string) {
    return [
      ...(await this.sql<UnsentPublication[]>`
        SELECT id, workspace_release_id AS release_id, name,
          publication::jsonb #> '{options,targets}' AS targets
        FROM channel_release WHERE workspace_id = ${workspace} AND channel_code = ${channel}
          AND publication::jsonb ->> 'state' = ANY(${[...UNSENT_STATES]})
        ORDER BY created_at, id
      `.catch(normalizePostgresError))
    ];
  }

  async waitingSnapshots(workspace: string, channel: string) {
    const rows = await this.sql<{ snapshot: string }[]>`
      SELECT snapshot FROM channel_release
      WHERE workspace_id = ${workspace} AND channel_code = ${channel}
        AND snapshot IS NOT NULL AND published_at IS NULL
        AND COALESCE(publication::jsonb ->> 'state', '') <> 'cancelled'
    `.catch(normalizePostgresError);
    return rows.map(row => row.snapshot);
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
        AND locale = ${locale} AND id <> ${id} AND published_at IS NOT NULL AND rollback_source_id IS NULL
        AND snapshot IS NOT NULL
      ORDER BY published_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return row?.id ?? null;
  }

  async latestPublished(workspace: string, channel: string) {
    return await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)} FROM ${this.sql.unsafe(releaseSummaryTables)}
      WHERE r.id IN (
        SELECT DISTINCT ON (locale) id FROM channel_release
        WHERE workspace_id = ${workspace} AND channel_code = ${channel}
          AND published_at IS NOT NULL
          AND (snapshot IS NOT NULL OR rollback_source_id IS NOT NULL)
        ORDER BY locale, published_at DESC, id DESC)
      ORDER BY r.locale COLLATE "C"
    `.catch(normalizePostgresError);
  }

  async markPublished(id: string, at: Date) {
    await this.sql`
      UPDATE channel_release SET published_at = ${at} WHERE id = ${id} AND published_at IS NULL
    `.catch(normalizePostgresError);
  }

  async getRequest(workspace: string, id: string) {
    const [row] = await this.sql<(Omit<ReleaseRequest, 'selection'> & { selection: string })[]>`
      SELECT r.id, w.id AS release_id, r.workspace_id, r.channel_code, r.locale, r.name,
        r.created_by, r.token_id, r.created_at, r.job_run_id, w.selection
      FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
      WHERE r.workspace_id = ${workspace} AND r.id = ${id}
        AND (r.job_run_id IS NOT NULL OR r.publication IS NOT NULL)
    `.catch(normalizePostgresError);
    return row === undefined
      ? null
      : { ...row, selection: readReleaseSelection(JSON.parse(row.selection)) };
  }

  async getCriteria(workspace: string, channel: string, id: string) {
    const [row] = await this.sql<
      { selection: string; created_by: string; resolved_criteria: string | null }[]
    >`
      SELECT w.selection, r.created_by, r.resolved_criteria
      FROM channel_release r JOIN workspace_release w ON w.id = r.workspace_release_id
      WHERE r.workspace_id = ${workspace} AND r.channel_code = ${channel} AND r.id = ${id}
    `.catch(normalizePostgresError);
    return row === undefined
      ? null
      : {
          selection: readReleaseSelection(JSON.parse(row.selection)),
          created_by: row.created_by,
          resolved: readResolvedCriteria(JSON.parse(row.resolved_criteria ?? 'null'))
        };
  }

  async getSummary(workspace: string, channel: string, id: string) {
    const [row] = await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)}
      FROM ${this.sql.unsafe(releaseSummaryTables)}
      WHERE r.workspace_id = ${workspace} AND r.channel_code = ${channel} AND r.id = ${id}
    `.catch(normalizePostgresError);
    return row ?? null;
  }

  async list(workspace: string, channel: string, filter: ReleaseFilter) {
    return await this.sql<ReleaseSummary[]>`
      SELECT ${this.sql.unsafe(releaseSummaryColumns)}
      FROM ${this.sql.unsafe(releaseSummaryTables)}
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
        snapshot = ${capture.snapshot}, snapshot_roots = ${capture.roots ? JSON.stringify(capture.roots) : null},
        resolved_criteria = ${capture.criteria ? JSON.stringify(capture.criteria) : null}
      WHERE workspace_id = ${workspace} AND id = ${id} AND job_run_id = ${jobId}
        AND captured_at IS NULL
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.storeRecords(workspace, id, capture);
    return true;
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
