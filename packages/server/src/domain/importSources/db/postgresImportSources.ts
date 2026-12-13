import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ImportFingerprintDb,
  ImportSourceDb,
  ImportSourcesDatabase
} from './importSourcesDatabase';

export class PostgresImportSourcesDatabase
  extends PostgresDatabaseBase
  implements ImportSourcesDatabase
{
  private json(value: unknown) {
    return this.sql.json(value as postgres.JSONValue);
  }

  async listSources(workspaceId: string) {
    return await this.sql<ImportSourceDb[]>`
      SELECT * FROM import_source WHERE workspace_id = ${workspaceId} ORDER BY name, code
    `.catch(normalizePostgresError);
  }

  async getSource(workspaceId: string, id: string) {
    const rows = await this.sql<ImportSourceDb[]>`
      SELECT * FROM import_source WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createSource(source: ImportSourceDb) {
    await this.sql`
      INSERT INTO import_source (id, workspace_id, code, name, match_column, match_system,
        columns, create_spec, created_at, updated_at)
      VALUES (${source.id}, ${source.workspace_id}, ${source.code}, ${source.name},
        ${source.match_column}, ${source.match_system}, ${this.json(source.columns)},
        ${source.create_spec === null ? null : this.json(source.create_spec)},
        ${source.created_at}, ${source.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateSource(source: ImportSourceDb) {
    const result = await this.sql`
      UPDATE import_source SET name = ${source.name}, match_column = ${source.match_column},
        match_system = ${source.match_system}, columns = ${this.json(source.columns)},
        create_spec = ${source.create_spec === null ? null : this.json(source.create_spec)},
        updated_at = ${source.updated_at}
      WHERE workspace_id = ${source.workspace_id} AND id = ${source.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteSource(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM import_source WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getFingerprint(workspaceId: string, source: string, recordKey: string) {
    const rows = await this.sql<ImportFingerprintDb[]>`
      SELECT * FROM import_fingerprint
      WHERE workspace_id = ${workspaceId} AND source = ${source} AND record_key = ${recordKey}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async putFingerprint(fingerprint: ImportFingerprintDb) {
    await this.sql`
      INSERT INTO import_fingerprint ${this.sql(fingerprint)}
      ON CONFLICT (workspace_id, source, record_key) DO UPDATE SET
        entity_id = excluded.entity_id, hash = excluded.hash, run_id = excluded.run_id,
        updated_at = excluded.updated_at
    `.catch(normalizePostgresError);
  }

  async moveFingerprints(workspaceId: string, from: string, to: string) {
    await this.sql`
      UPDATE import_fingerprint SET entity_id = ${to}
      WHERE workspace_id = ${workspaceId} AND entity_id = ${from}
    `.catch(normalizePostgresError);
  }

  async deleteFingerprints(workspaceId: string, source: string) {
    const result = await this.sql`
      DELETE FROM import_fingerprint WHERE workspace_id = ${workspaceId} AND source = ${source}
    `.catch(normalizePostgresError);
    return result.count;
  }
}
