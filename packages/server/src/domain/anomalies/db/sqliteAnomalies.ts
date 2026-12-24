import { AI_ANOMALY_KIND } from '@hyllahq/api-types/anomaliesContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AnomaliesDatabase,
  AnomalyAiCheckDb,
  AnomalyDb,
  AnomalyDismissalDb,
  AnomalyFilter,
  ListedAnomalyDb
} from './anomaliesDatabase';

const toAnomaly = (row: Record<string, unknown>): ListedAnomalyDb => ({
  ...(row as Omit<ListedAnomalyDb, 'value' | 'detail' | 'detected_at'>),
  value: JSON.parse(row['value'] as string) as unknown,
  detail: JSON.parse(row['detail'] as string) as ListedAnomalyDb['detail'],
  detected_at: new Date(row['detected_at'] as string)
});

export class SqliteAnomaliesDatabase extends SqliteDatabaseBase implements AnomaliesDatabase {
  private insert(workspaceId: string, anomalies: readonly AnomalyDb[]) {
    for (const anomaly of anomalies) {
      this.run(
        `INSERT INTO anomaly (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
           kind, currency, value, value_hash, detail, related_attribute_id, detected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          anomaly.id,
          workspaceId,
          anomaly.entity_id,
          anomaly.attribute_id,
          anomaly.locale,
          anomaly.catalog,
          anomaly.channel,
          anomaly.kind,
          anomaly.currency,
          JSON.stringify(anomaly.value),
          anomaly.value_hash,
          JSON.stringify(anomaly.detail),
          anomaly.related_attribute_id,
          anomaly.detected_at.toISOString()
        ]
      );
    }
  }

  async replaceAll(workspaceId: string, anomalies: readonly AnomalyDb[]) {
    this.run('DELETE FROM anomaly WHERE workspace_id = ? AND kind <> ?', [
      workspaceId,
      AI_ANOMALY_KIND
    ]);
    this.insert(workspaceId, anomalies);
  }

  async list(workspaceId: string, filter: AnomalyFilter) {
    const conditions = [
      'a.workspace_id = ?',
      "e.status <> 'archived'",
      `${filter.dismissed ? '' : 'NOT '}EXISTS (SELECT 1 FROM anomaly_dismissal d
         WHERE d.workspace_id = a.workspace_id AND d.anomaly_id = a.id
           AND d.value_hash = a.value_hash)`
    ];
    const params: unknown[] = [workspaceId];
    if (filter.kind !== undefined) {
      conditions.push('a.kind = ?');
      params.push(filter.kind);
    }
    if (filter.entity_type_id !== undefined) {
      conditions.push('e.entity_type_id = ?');
      params.push(filter.entity_type_id);
    }
    if (filter.attribute_id !== undefined) {
      conditions.push('a.attribute_id = ?');
      params.push(filter.attribute_id);
    }
    if (filter.ids !== undefined) {
      conditions.push('a.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(filter.ids));
    }
    return this.all(
      `SELECT a.*, e.entity_type_id FROM anomaly a
       JOIN entity e ON e.workspace_id = a.workspace_id AND e.id = a.entity_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY e.entity_type_id, a.attribute_id, a.entity_id, a.id`,
      params,
      toAnomaly
    );
  }

  async deleteForValue(workspaceId: string, entityId: string, attributeId: string) {
    this.run(
      `DELETE FROM anomaly_ai_check WHERE workspace_id = ? AND entity_id = ? AND EXISTS (
         SELECT 1 FROM anomaly a WHERE a.workspace_id = anomaly_ai_check.workspace_id
           AND a.entity_id = anomaly_ai_check.entity_id AND a.kind = ?
           AND (a.attribute_id = ? OR a.related_attribute_id = ?))`,
      [workspaceId, entityId, AI_ANOMALY_KIND, attributeId, attributeId]
    );
    this.run(
      `DELETE FROM anomaly WHERE workspace_id = ? AND entity_id = ?
         AND (attribute_id = ? OR related_attribute_id = ?)`,
      [workspaceId, entityId, attributeId, attributeId]
    );
  }

  async dismiss(dismissals: readonly AnomalyDismissalDb[]) {
    for (const dismissal of dismissals) {
      this.run(
        `INSERT INTO anomaly_dismissal (workspace_id, anomaly_id, value_hash, entity_id,
           attribute_id, dismissed_by, dismissed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, anomaly_id) DO UPDATE SET
           value_hash = excluded.value_hash, dismissed_by = excluded.dismissed_by,
           dismissed_at = excluded.dismissed_at`,
        [
          dismissal.workspace_id,
          dismissal.anomaly_id,
          dismissal.value_hash,
          dismissal.entity_id,
          dismissal.attribute_id,
          dismissal.dismissed_by,
          dismissal.dismissed_at.toISOString()
        ]
      );
    }
  }

  async restore(workspaceId: string, ids: readonly string[]) {
    this.run(
      `DELETE FROM anomaly_dismissal
       WHERE workspace_id = ? AND anomaly_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, JSON.stringify(ids)]
    );
  }

  async getScan(workspaceId: string) {
    return this.get(
      'SELECT scanned_at, run_id, ai_waiting FROM anomaly_scan WHERE workspace_id = ?',
      [workspaceId],
      row => ({
        scanned_at: row['scanned_at'] === null ? null : new Date(row['scanned_at'] as string),
        run_id: row['run_id'] as string | null,
        ai_waiting: row['ai_waiting'] as number | null
      })
    );
  }

  async setScanned(workspaceId: string, at: Date) {
    this.run(
      `INSERT INTO anomaly_scan (workspace_id, scanned_at) VALUES (?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET scanned_at = excluded.scanned_at`,
      [workspaceId, at.toISOString()]
    );
  }

  async setScanRun(workspaceId: string, runId: string) {
    this.run(
      `INSERT INTO anomaly_scan (workspace_id, run_id) VALUES (?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET run_id = excluded.run_id`,
      [workspaceId, runId]
    );
  }

  async listAiChecks(workspaceId: string) {
    return this.all(
      'SELECT entity_id, content_hash FROM anomaly_ai_check WHERE workspace_id = ?',
      [workspaceId],
      row => ({
        entity_id: row['entity_id'] as string,
        content_hash: row['content_hash'] as string
      })
    );
  }

  async saveAiChecks(
    workspaceId: string,
    checks: readonly AnomalyAiCheckDb[],
    findings: readonly AnomalyDb[],
    at: Date
  ) {
    await this.forgetAiChecks(
      workspaceId,
      checks.map(check => check.entity_id)
    );
    for (const check of checks) {
      this.run(
        `INSERT INTO anomaly_ai_check (workspace_id, entity_id, content_hash, checked_at)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, check.entity_id, check.content_hash, at.toISOString()]
      );
    }
    this.insert(workspaceId, findings);
  }

  async forgetAiChecks(workspaceId: string, entityIds: readonly string[]) {
    const ids = JSON.stringify(entityIds);
    this.run(
      `DELETE FROM anomaly WHERE workspace_id = ? AND kind = ?
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, AI_ANOMALY_KIND, ids]
    );
    this.run(
      `DELETE FROM anomaly_ai_check
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))`,
      [workspaceId, ids]
    );
  }

  async setAiWaiting(workspaceId: string, waiting: number) {
    this.run(
      `INSERT INTO anomaly_scan (workspace_id, ai_waiting) VALUES (?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET ai_waiting = excluded.ai_waiting`,
      [workspaceId, waiting]
    );
  }
}
