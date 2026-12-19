import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AnomaliesDatabase,
  AnomalyDb,
  AnomalyDismissalDb,
  AnomalyFilter,
  AnomalyScanDb,
  ListedAnomalyDb
} from './anomaliesDatabase';

type AnomalyRow = Omit<ListedAnomalyDb, 'value' | 'detail'> & { value: string; detail: string };

const toAnomaly = (row: AnomalyRow): ListedAnomalyDb => ({
  ...row,
  value: JSON.parse(row.value) as unknown,
  detail: JSON.parse(row.detail) as ListedAnomalyDb['detail']
});

/** Stays well within the parameters one statement may have. */
const BATCH = 1000;

export class PostgresAnomaliesDatabase extends PostgresDatabaseBase implements AnomaliesDatabase {
  async replaceAll(workspaceId: string, anomalies: readonly AnomalyDb[]) {
    await this.sql`DELETE FROM anomaly WHERE workspace_id = ${workspaceId}`.catch(
      normalizePostgresError
    );
    for (let start = 0; start < anomalies.length; start += BATCH) {
      const rows = anomalies.slice(start, start + BATCH).map(anomaly => ({
        ...anomaly,
        workspace_id: workspaceId,
        value: JSON.stringify(anomaly.value),
        detail: JSON.stringify(anomaly.detail)
      }));
      await this.sql`INSERT INTO anomaly ${this.sql(rows)}`.catch(normalizePostgresError);
    }
  }

  async list(workspaceId: string, filter: AnomalyFilter) {
    const dismissed = this.sql`EXISTS (SELECT 1 FROM anomaly_dismissal d
      WHERE d.workspace_id = a.workspace_id AND d.anomaly_id = a.id
        AND d.value_hash = a.value_hash)`;
    const rows = await this.sql<AnomalyRow[]>`
      SELECT a.*, e.entity_type_id FROM anomaly a
      JOIN entity e ON e.workspace_id = a.workspace_id AND e.id = a.entity_id
      WHERE a.workspace_id = ${workspaceId} AND e.status <> 'archived'
        AND ${filter.dismissed ? dismissed : this.sql`NOT ${dismissed}`}
        ${filter.kind === undefined ? this.sql`` : this.sql`AND a.kind = ${filter.kind}`}
        ${
          filter.entity_type_id === undefined
            ? this.sql``
            : this.sql`AND e.entity_type_id = ${filter.entity_type_id}`
        }
        ${
          filter.attribute_id === undefined
            ? this.sql``
            : this.sql`AND a.attribute_id = ${filter.attribute_id}`
        }
        ${filter.ids === undefined ? this.sql`` : this.sql`AND a.id = ANY(${[...filter.ids]})`}
      ORDER BY e.entity_type_id COLLATE "C", a.attribute_id COLLATE "C",
        a.entity_id COLLATE "C", a.id COLLATE "C"
    `.catch(normalizePostgresError);
    return rows.map(toAnomaly);
  }

  async deleteForValue(workspaceId: string, entityId: string, attributeId: string) {
    await this.sql`
      DELETE FROM anomaly WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
        AND attribute_id = ${attributeId}
    `.catch(normalizePostgresError);
  }

  async dismiss(dismissals: readonly AnomalyDismissalDb[]) {
    for (const dismissal of dismissals) {
      await this.sql`
        INSERT INTO anomaly_dismissal ${this.sql(dismissal)}
        ON CONFLICT (workspace_id, anomaly_id) DO UPDATE SET
          value_hash = excluded.value_hash, dismissed_by = excluded.dismissed_by,
          dismissed_at = excluded.dismissed_at
      `.catch(normalizePostgresError);
    }
  }

  async restore(workspaceId: string, ids: readonly string[]) {
    await this.sql`
      DELETE FROM anomaly_dismissal
      WHERE workspace_id = ${workspaceId} AND anomaly_id = ANY(${[...ids]})
    `.catch(normalizePostgresError);
  }

  async getScan(workspaceId: string) {
    const [row] = await this.sql<AnomalyScanDb[]>`
      SELECT scanned_at, run_id FROM anomaly_scan WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return row ? { scanned_at: row.scanned_at, run_id: row.run_id } : null;
  }

  async setScanned(workspaceId: string, at: Date) {
    await this.sql`
      INSERT INTO anomaly_scan (workspace_id, scanned_at) VALUES (${workspaceId}, ${at})
      ON CONFLICT (workspace_id) DO UPDATE SET scanned_at = excluded.scanned_at
    `.catch(normalizePostgresError);
  }

  async setScanRun(workspaceId: string, runId: string) {
    await this.sql`
      INSERT INTO anomaly_scan (workspace_id, run_id) VALUES (${workspaceId}, ${runId})
      ON CONFLICT (workspace_id) DO UPDATE SET run_id = excluded.run_id
    `.catch(normalizePostgresError);
  }
}
