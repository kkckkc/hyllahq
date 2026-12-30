import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import { catalogMembers } from '../../catalogs/db/sqliteCatalogMembership';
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

const HELD = 'workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?';
const heldParams = (stale: StaleEntity) => [
  stale.workspace_id,
  stale.entity_id,
  stale.token,
  stale.claim
];

export class SqliteReadinessDatabase extends SqliteDatabaseBase implements ReadinessDatabase {
  async replaceForRoot(
    workspaceId: string,
    rootId: string,
    rows: ReadinessStatusRow[],
    issues: readonly StoredIssue[] = []
  ) {
    this.run('DELETE FROM readiness_status WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      rootId
    ]);
    for (const row of rows) {
      this.run(
        `INSERT INTO readiness_status (workspace_id, entity_id, channel, locale, status)
         VALUES (?, ?, ?, ?, ?)`,
        [workspaceId, rootId, row.channel, row.locale, row.status]
      );
    }
    this.run('DELETE FROM readiness_issue WHERE workspace_id = ? AND root_id = ?', [
      workspaceId,
      rootId
    ]);
    for (const issue of issues) {
      const row = storedIssueColumns(workspaceId, rootId, issue);
      this.run(
        `INSERT INTO readiness_issue (${Object.keys(row).join(', ')})
         VALUES (${Object.keys(row)
           .map(() => '?')
           .join(', ')})`,
        Object.values(row)
      );
    }
  }

  async listForRoot(workspaceId: string, rootId: string) {
    return this.all<ReadinessStatusRow>(
      `SELECT channel, locale, status FROM readiness_status
       WHERE workspace_id = ? AND entity_id = ? ORDER BY channel, locale`,
      [workspaceId, rootId],
      row => row as ReadinessStatusRow
    );
  }

  /**
   * The issues of the records the user may be told of, as they show to them, by severity, code and
   * the rest of what is asked but the severity and code.
   */
  private visibleIssues(
    workspaceId: string,
    { channel, locale, attribute_id, reach }: IssueFilter
  ) {
    const covers = (scopes: readonly IssueReach[], attribute: string, at: string) => {
      const params: unknown[] = [];
      const covered = scopes.map(({ catalogs, locales, attributes }) => {
        const parts = ['1 = 1'];
        if (catalogs !== undefined) {
          parts.push('+r.entity_id IN (SELECT value FROM json_each(?))');
          params.push(catalogMembers(this.db, workspaceId, catalogs));
        }
        if (locales !== undefined) {
          parts.push(`(${at} = '' OR ${at} IN (SELECT value FROM json_each(?)))`);
          params.push(JSON.stringify(locales));
        }
        if (attributes !== undefined) {
          parts.push(`(${attribute} = '' OR ${attribute} IN (SELECT value FROM json_each(?)))`);
          params.push(JSON.stringify(attributes));
        }
        return `(${parts.join(' AND ')})`;
      });
      return { sql: covered.length === 0 ? '1 = 0' : `(${covered.join(' OR ')})`, params };
    };
    const sent = reach && covers(reach, "COALESCE(r.attribute_id, '')", 'r.fallback_locale');
    const missing = sent && `r.code = 'fallback' AND NOT ${sent.sql}`;
    const read =
      reach && covers(reach, "json_extract(x.value, '$[0]')", "json_extract(x.value, '$[1]')");
    return {
      sql: `SELECT r.root_id, r.issue_key, r.entity_id, r.attribute_id, r.locale, r.issue,
          ${missing ? `CASE WHEN ${missing} THEN 'blocking' ELSE r.severity END` : 'r.severity'} AS severity,
          ${missing ? `CASE WHEN ${missing} THEN 'required' ELSE r.code END` : 'r.code'} AS code
        FROM readiness_issue r
        CROSS JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.entity_id
        CROSS JOIN entity p ON p.workspace_id = r.workspace_id AND p.id = r.root_id
        WHERE r.workspace_id = ? AND r.channel = ?
          AND e.status <> 'archived' AND p.status <> 'archived'
          ${locale === undefined ? '' : 'AND (r.locale IS NULL OR r.locale = ?)'}
          ${attribute_id === undefined ? '' : 'AND r.attribute_id = ?'}
          ${read ? `AND NOT EXISTS (SELECT 1 FROM json_each(r.reads) x WHERE NOT ${read.sql})` : ''}`,
      params: [
        ...(sent ? [...sent.params, ...sent.params] : []),
        workspaceId,
        channel,
        ...(locale === undefined ? [] : [locale]),
        ...(attribute_id === undefined ? [] : [attribute_id]),
        ...(read?.params ?? [])
      ]
    };
  }

  /** What is asked of the severity and code, as they show to the user. */
  private ofKind({ severity, code }: IssueFilter) {
    const asked = Object.entries({ severity, code }).filter(([, value]) => value !== undefined);
    return {
      sql: ['1 = 1', ...asked.map(([column]) => `${column} = ?`)].join(' AND '),
      params: asked.map(([, value]) => value)
    };
  }

  async listIssues(workspaceId: string, filter: IssueFilter & { limit: number; offset: number }) {
    const visible = this.visibleIssues(workspaceId, filter);
    const kind = this.ofKind(filter);
    return this.all(
      `SELECT root_id, severity, code, MIN(issue) AS issue, json_group_array(entity_id) AS entity_ids
       FROM (${visible.sql}) WHERE ${kind.sql}
       GROUP BY severity, code, attribute_id, root_id, issue_key
       ORDER BY severity, code, attribute_id, root_id, issue_key LIMIT ? OFFSET ?`,
      [...visible.params, ...kind.params, filter.limit, filter.offset],
      row => ({
        root_id: row['root_id'] as string,
        issue: {
          ...asStored(row),
          entity_ids: (JSON.parse(row['entity_ids'] as string) as string[]).sort()
        }
      })
    );
  }

  async listIssueGroups(
    workspaceId: string,
    filter: IssueFilter & { limit: number; offset: number }
  ) {
    const visible = this.visibleIssues(workspaceId, filter);
    const kind = this.ofKind(filter);
    const parts = GROUPED_BY.map(path => `json_extract(issue, '$.${path.join('.')}')`).join(', ');
    return this.all(
      `SELECT severity, code, MIN(issue) AS issue, COUNT(DISTINCT entity_id) AS records,
         COUNT(*) OVER () AS total
       FROM (${visible.sql}) WHERE ${kind.sql}
       GROUP BY severity, code, attribute_id, locale, ${parts}
       ORDER BY severity, records DESC, code, attribute_id, locale, MIN(issue_key)
       LIMIT ? OFFSET ?`,
      [...visible.params, ...kind.params, filter.limit, filter.offset],
      row => ({
        issue: asStored(row),
        records: row['records'] as number,
        total: row['total'] as number
      })
    );
  }

  async countIssues(workspaceId: string, filter: IssueFilter) {
    const visible = this.visibleIssues(workspaceId, filter);
    const kind = this.ofKind(filter);
    return this.all<IssueCountRow>(
      `SELECT severity, code, COUNT(*) AS issues, SUM(records) AS records FROM (
         SELECT severity, code, COUNT(*) AS records FROM (${visible.sql}) WHERE ${kind.sql}
         GROUP BY severity, code, root_id, issue_key)
       GROUP BY severity, code ORDER BY severity, code`,
      [...visible.params, ...kind.params],
      row => row as IssueCountRow
    );
  }

  async listIssueRecords(
    workspaceId: string,
    filter: IssueFilter & { after?: IssueCursor | undefined; limit: number }
  ) {
    const visible = this.visibleIssues(workspaceId, filter);
    const kind = this.ofKind(filter);
    const { after } = filter;
    return this.all(
      `SELECT root_id, issue_key, entity_id, severity, code, issue
       FROM (${visible.sql}
         ${after ? 'AND (r.root_id, r.issue_key, r.entity_id) > (?, ?, ?)' : ''})
       WHERE ${kind.sql} ORDER BY root_id, issue_key, entity_id LIMIT ?`,
      [
        ...visible.params,
        ...(after ? [after.root_id, after.issue_key, after.entity_id] : []),
        ...kind.params,
        filter.limit
      ],
      row => ({
        root_id: row['root_id'] as string,
        issue_key: row['issue_key'] as string,
        entity_id: row['entity_id'] as string,
        issue: asStored(row)
      })
    );
  }

  async countStale(workspaceId: string) {
    return (
      this.get(
        'SELECT COUNT(*) AS waiting FROM readiness_stale WHERE workspace_id = ?',
        [workspaceId],
        row => Number(row['waiting'])
      ) ?? 0
    );
  }

  async markStale(workspaceId: string, { entityIds }: ReadinessSelector, token: string, now: Date) {
    const roots =
      entityIds === undefined
        ? 'SELECT id FROM entity WHERE workspace_id = ? AND parent_id IS NULL'
        : `WITH RECURSIVE up(id, parent_id) AS (
             SELECT id, parent_id FROM entity
               WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))
             UNION SELECT p.id, p.parent_id FROM up JOIN entity p ON p.id = up.parent_id
               WHERE p.workspace_id = ?)
           SELECT id FROM up WHERE parent_id IS NULL`;
    this.run(
      `INSERT INTO readiness_stale
         (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
       SELECT ?, r.id, ?, 0, ?, ? FROM (${roots}) r WHERE TRUE
       ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
         token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at,
         priority = MIN(priority, excluded.priority)`,
      [
        workspaceId,
        token,
        entityIds === undefined ? 1 : 0,
        now.toISOString(),
        ...(entityIds === undefined
          ? [workspaceId]
          : [workspaceId, JSON.stringify(entityIds), workspaceId])
      ]
    );
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const due = this.all<Omit<StaleEntity, 'claim'>>(
      `SELECT workspace_id, entity_id, token, attempts FROM readiness_stale
       WHERE next_attempt_at <= ? ORDER BY priority, next_attempt_at, entity_id LIMIT ?`,
      [now.toISOString(), limit],
      row => row as Omit<StaleEntity, 'claim'>
    );
    for (const stale of due) {
      this.run(
        `UPDATE readiness_stale SET next_attempt_at = ?, claim = ?
         WHERE workspace_id = ? AND entity_id = ?`,
        [leaseUntil.toISOString(), claim, stale.workspace_id, stale.entity_id]
      );
    }
    return due.map(stale => ({ ...stale, claim }));
  }

  async holdsStale(stale: StaleEntity) {
    return this.get(`SELECT 1 FROM readiness_stale WHERE ${HELD}`, heldParams(stale)) !== null;
  }

  async clearStale(stale: StaleEntity) {
    this.run(`DELETE FROM readiness_stale WHERE ${HELD}`, heldParams(stale));
  }

  async retryStale(stale: StaleEntity, at: Date) {
    this.run(`UPDATE readiness_stale SET next_attempt_at = ?, attempts = ? WHERE ${HELD}`, [
      at.toISOString(),
      stale.attempts,
      ...heldParams(stale)
    ]);
  }
}
