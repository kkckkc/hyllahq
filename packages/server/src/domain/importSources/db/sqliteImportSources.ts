import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ImportFingerprintDb,
  ImportSourceDb,
  ImportSourcesDatabase
} from './importSourcesDatabase';

const mapSource = (row: Record<string, unknown>): ImportSourceDb => ({
  ...(row as ImportSourceDb),
  columns: JSON.parse(row['columns'] as string),
  create_spec: row['create_spec'] == null ? null : JSON.parse(row['create_spec'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapFingerprint = (row: Record<string, unknown>): ImportFingerprintDb => ({
  ...(row as ImportFingerprintDb),
  updated_at: new Date(row['updated_at'] as string)
});

export class SqliteImportSourcesDatabase
  extends SqliteDatabaseBase
  implements ImportSourcesDatabase
{
  async listSources(workspaceId: string) {
    return this.all(
      'SELECT * FROM import_source WHERE workspace_id = ? ORDER BY name, code',
      [workspaceId],
      mapSource
    );
  }

  async getSource(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM import_source WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapSource
    );
  }

  async createSource(source: ImportSourceDb) {
    this.run(
      `INSERT INTO import_source (id, workspace_id, code, name, match_column, match_system,
         columns, create_spec, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        source.id,
        source.workspace_id,
        source.code,
        source.name,
        source.match_column,
        source.match_system,
        JSON.stringify(source.columns),
        source.create_spec === null ? null : JSON.stringify(source.create_spec),
        source.created_at.toISOString(),
        source.updated_at.toISOString()
      ]
    );
  }

  async updateSource(source: ImportSourceDb) {
    return (
      this.run(
        `UPDATE import_source SET name = ?, match_column = ?, match_system = ?, columns = ?,
           create_spec = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ?`,
        [
          source.name,
          source.match_column,
          source.match_system,
          JSON.stringify(source.columns),
          source.create_spec === null ? null : JSON.stringify(source.create_spec),
          source.updated_at.toISOString(),
          source.workspace_id,
          source.id
        ]
      ).changes === 1
    );
  }

  async deleteSource(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM import_source WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }

  async getFingerprint(workspaceId: string, source: string, recordKey: string) {
    return this.get(
      `SELECT * FROM import_fingerprint
       WHERE workspace_id = ? AND source = ? AND record_key = ?`,
      [workspaceId, source, recordKey],
      mapFingerprint
    );
  }

  async putFingerprint(fingerprint: ImportFingerprintDb) {
    this.run(
      `INSERT INTO import_fingerprint (workspace_id, source, record_key, entity_id, hash, run_id,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, source, record_key) DO UPDATE SET
         entity_id = excluded.entity_id, hash = excluded.hash, run_id = excluded.run_id,
         updated_at = excluded.updated_at`,
      [
        fingerprint.workspace_id,
        fingerprint.source,
        fingerprint.record_key,
        fingerprint.entity_id,
        fingerprint.hash,
        fingerprint.run_id,
        fingerprint.updated_at.toISOString()
      ]
    );
  }

  async moveFingerprints(workspaceId: string, from: string, to: string) {
    this.run(
      'UPDATE import_fingerprint SET entity_id = ? WHERE workspace_id = ? AND entity_id = ?',
      [to, workspaceId, from]
    );
  }

  async deleteFingerprints(workspaceId: string, source: string) {
    return this.run('DELETE FROM import_fingerprint WHERE workspace_id = ? AND source = ?', [
      workspaceId,
      source
    ]).changes;
  }
}
