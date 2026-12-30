import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import { memberOfCatalogs } from '../../catalogs/db/postgresCatalogMembership';
import { asStored, GROUPED_BY, storedIssueColumns } from './issueColumns';
import type {
  IssueCountRow,
  IssueCursor,
  IssueFilter,
  IssueReach,
  ReadinessDatabase,
  ReadinessSelector,
  ReadinessStatusRow,
  StoredIssue
} from './readinessDatabase';

type Fragment = postgres.PendingQuery<postgres.Row[]>;

/** Rows per statement, as a statement takes a limited number of parameters. */
const INSERT_ROWS = 1000;

export class PostgresReadinessDatabase extends PostgresDatabaseBase implements ReadinessDatabase {
  async replaceForRoot(
    workspaceId: string,
    rootId: string,
    rows: ReadinessStatusRow[],
    issues: readonly StoredIssue[] = []
  ) {
    await this.sql`
      DELETE FROM readiness_status WHERE workspace_id = ${workspaceId} AND entity_id = ${rootId}
    `.catch(normalizePostgresError);
    for (const row of rows) {
      await this.sql`
        INSERT INTO readiness_status (workspace_id, entity_id, channel, locale, status)
        VALUES (${workspaceId}, ${rootId}, ${row.channel}, ${row.locale}, ${row.status})
      `.catch(normalizePostgresError);
    }
    await this.sql`
      DELETE FROM readiness_issue WHERE workspace_id = ${workspaceId} AND root_id = ${rootId}
    `.catch(normalizePostgresError);
    const stored = issues.map(issue => storedIssueColumns(workspaceId, rootId, issue));
    for (let at = 0; at < stored.length; at += INSERT_ROWS) {
      await this.sql`
        INSERT INTO readiness_issue ${this.sql(stored.slice(at, at + INSERT_ROWS))}
      `.catch(normalizePostgresError);
    }
  }

  async listForRoot(workspaceId: string, rootId: string) {
    const rows = await this.sql<ReadinessStatusRow[]>`
      SELECT channel, locale, status FROM readiness_status
      WHERE workspace_id = ${workspaceId} AND entity_id = ${rootId} ORDER BY channel, locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  /** Whether one entry of a filter's reach covers the value of an attribute at a locale. */
  private covers(
    workspaceId: string,
    reach: readonly IssueReach[],
    attribute: Fragment,
    at: Fragment
  ) {
    return reach
      .map(
        ({ catalogs, locales, attributes }) =>
          this.sql`(${
            catalogs === undefined
              ? this.sql`TRUE`
              : memberOfCatalogs(this.sql, workspaceId, this.sql`r.entity_id`, catalogs)
          } AND ${
            locales === undefined
              ? this.sql`TRUE`
              : this.sql`(${at} = '' OR ${at} = ANY(${[...locales]}::text[]))`
          } AND ${
            attributes === undefined
              ? this.sql`TRUE`
              : this.sql`(${attribute} = '' OR ${attribute} = ANY(${[...attributes]}::text[]))`
          })`
      )
      .reduce((all, one) => this.sql`${all} OR ${one}`, this.sql`FALSE`);
  }

  /**
   * The issues of the records the user may be told of, with the severity and code as they show to
   * them, by all that is asked but the severity and code.
   */
  private visibleIssues(
    workspaceId: string,
    { channel, locale, attribute_id, reach }: IssueFilter,
    after?: IssueCursor
  ) {
    const { sql } = this;
    const missing =
      reach === undefined
        ? sql`FALSE`
        : sql`r.code = 'fallback' AND NOT (${this.covers(
            workspaceId,
            reach,
            sql`COALESCE(r.attribute_id, '')`,
            sql`r.fallback_locale`
          )})`;
    return sql`
      SELECT r.root_id, r.issue_key, r.entity_id, r.attribute_id, r.locale, r.issue,
        CASE WHEN ${missing} THEN 'blocking' ELSE r.severity END AS severity,
        CASE WHEN ${missing} THEN 'required' ELSE r.code END AS code
      FROM readiness_issue r
      JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.entity_id
      JOIN entity p ON p.workspace_id = r.workspace_id AND p.id = r.root_id
      WHERE r.workspace_id = ${workspaceId} AND r.channel = ${channel}
        AND e.status <> 'archived' AND p.status <> 'archived'
        ${locale === undefined ? sql`` : sql`AND (r.locale IS NULL OR r.locale = ${locale})`}
        ${attribute_id === undefined ? sql`` : sql`AND r.attribute_id = ${attribute_id}`}
        ${
          reach === undefined
            ? sql``
            : sql`AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.reads::jsonb) x(value)
                WHERE NOT (${this.covers(
                  workspaceId,
                  reach,
                  sql`(x.value ->> 0)`,
                  sql`(x.value ->> 1)`
                )}))`
        }
        ${
          after === undefined
            ? sql``
            : sql`AND (r.root_id, r.issue_key, r.entity_id)
                > (${after.root_id}, ${after.issue_key}, ${after.entity_id})`
        }`;
  }

  /** What is asked of the severity and code, as they show to the user. */
  private ofKind({ severity, code }: IssueFilter) {
    return this.sql`TRUE
      ${severity === undefined ? this.sql`` : this.sql`AND severity = ${severity}`}
      ${code === undefined ? this.sql`` : this.sql`AND code = ${code}`}`;
  }

  async listIssues(workspaceId: string, filter: IssueFilter & { limit: number; offset: number }) {
    const rows = await this.sql`
      SELECT root_id, severity, code, MIN(issue) AS issue,
        array_agg(entity_id) AS entity_ids
      FROM (${this.visibleIssues(workspaceId, filter)}) v WHERE ${this.ofKind(filter)}
      GROUP BY severity, code, attribute_id, root_id, issue_key
      ORDER BY severity, code, attribute_id NULLS FIRST, root_id, issue_key
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return rows.map(row => ({
      root_id: row['root_id'] as string,
      issue: { ...asStored(row), entity_ids: (row['entity_ids'] as string[]).toSorted() }
    }));
  }

  async listIssueGroups(
    workspaceId: string,
    filter: IssueFilter & { limit: number; offset: number }
  ) {
    const parts = GROUPED_BY.map(
      path => this.sql`issue::jsonb #>> ${`{${path.join(',')}}`}::text[]`
    ).reduce((all, one) => this.sql`${all}, ${one}`);
    // Once in a query of its own, as a path would be another parameter each time it is written
    const rows = await this.sql`
      SELECT severity, code, MIN(issue) AS issue, COUNT(DISTINCT entity_id)::int AS records,
        COUNT(*) OVER ()::int AS total
      FROM (
        SELECT v.*, jsonb_build_array(${parts}) AS parts
        FROM (${this.visibleIssues(workspaceId, filter)}) v WHERE ${this.ofKind(filter)}) g
      GROUP BY severity, code, attribute_id, locale, parts
      ORDER BY severity, records DESC, code, attribute_id NULLS FIRST, locale NULLS FIRST,
        MIN(issue_key)
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return rows.map(row => ({
      issue: asStored(row),
      records: row['records'] as number,
      total: row['total'] as number
    }));
  }

  async countIssues(workspaceId: string, filter: IssueFilter) {
    const rows = await this.sql<IssueCountRow[]>`
      SELECT severity, code, COUNT(*)::int AS issues, SUM(records)::int AS records FROM (
        SELECT severity, code, COUNT(*) AS records
        FROM (${this.visibleIssues(workspaceId, filter)}) v WHERE ${this.ofKind(filter)}
        GROUP BY severity, code, root_id, issue_key) i
      GROUP BY severity, code ORDER BY severity, code
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listIssueRecords(
    workspaceId: string,
    filter: IssueFilter & { after?: IssueCursor | undefined; limit: number }
  ) {
    const rows = await this.sql`
      SELECT root_id, issue_key, entity_id, severity, code, issue
      FROM (${this.visibleIssues(workspaceId, filter, filter.after)}) v
      WHERE ${this.ofKind(filter)}
      ORDER BY root_id, issue_key, entity_id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    return rows.map(row => ({
      root_id: row['root_id'] as string,
      issue_key: row['issue_key'] as string,
      entity_id: row['entity_id'] as string,
      issue: asStored(row)
    }));
  }

  async countStale(workspaceId: string) {
    const [row] = await this.sql<{ waiting: number }[]>`
      SELECT COUNT(*)::int AS waiting FROM readiness_stale WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return row?.waiting ?? 0;
  }

  async markStale(workspaceId: string, { entityIds }: ReadinessSelector, token: string, now: Date) {
    const roots =
      entityIds === undefined
        ? this.sql`SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND parent_id IS NULL`
        : this.sql`WITH RECURSIVE up(id, parent_id) AS (
              SELECT id, parent_id FROM entity
                WHERE workspace_id = ${workspaceId} AND id = ANY(${[...entityIds]})
              UNION SELECT p.id, p.parent_id FROM up JOIN entity p ON p.id = up.parent_id
                WHERE p.workspace_id = ${workspaceId})
            SELECT id FROM up WHERE parent_id IS NULL`;
    // In id order, so that two writers that mark the same records do not wait for each other
    await this.sql`
      INSERT INTO readiness_stale
        (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
      SELECT ${workspaceId}::text, r.id, ${token}::text, 0, ${entityIds === undefined ? 1 : 0}::int,
        ${now}::timestamptz
      FROM (${roots}) r ORDER BY r.id
      ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
        token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at,
        priority = LEAST(readiness_stale.priority, excluded.priority)
    `.catch(normalizePostgresError);
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const rows = await this.sql<StaleEntity[]>`
      UPDATE readiness_stale SET next_attempt_at = ${leaseUntil}, claim = ${claim}
      WHERE (workspace_id, entity_id) IN (
        SELECT workspace_id, entity_id FROM readiness_stale WHERE next_attempt_at <= ${now}
        ORDER BY priority, next_attempt_at, entity_id LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      RETURNING workspace_id, entity_id, token, claim, attempts
    `.catch(normalizePostgresError);
    return [...rows];
  }

  private held(stale: StaleEntity) {
    return this.sql`workspace_id = ${stale.workspace_id} AND entity_id = ${stale.entity_id}
      AND token = ${stale.token} AND claim = ${stale.claim}`;
  }

  async holdsStale(stale: StaleEntity) {
    const rows = await this.sql`
      SELECT 1 FROM readiness_stale WHERE ${this.held(stale)} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async clearStale(stale: StaleEntity) {
    await this.sql`
      DELETE FROM readiness_stale WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }

  async retryStale(stale: StaleEntity, at: Date) {
    await this.sql`
      UPDATE readiness_stale SET next_attempt_at = ${at}, attempts = ${stale.attempts}
      WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }
}
