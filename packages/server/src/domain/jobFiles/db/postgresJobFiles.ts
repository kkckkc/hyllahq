import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { JobFileDb, JobFileKind, JobFilesDatabase } from './jobFilesDatabase';

export class PostgresJobFilesDatabase extends PostgresDatabaseBase implements JobFilesDatabase {
  async createFile(file: JobFileDb) {
    await this.sql`INSERT INTO job_file ${this.sql(file)}`.catch(normalizePostgresError);
  }

  async getFile(workspaceId: string, id: string) {
    const rows = await this.sql<JobFileDb[]>`
      SELECT * FROM job_file WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunFile(runId: string, kind: JobFileKind) {
    const rows = await this.sql<JobFileDb[]>`
      SELECT * FROM job_file WHERE run_id = ${runId} AND kind = ${kind}
      ORDER BY created_at LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async attachToRun(id: string, runId: string) {
    const result = await this.sql`
      UPDATE job_file SET run_id = ${runId} WHERE id = ${id} AND run_id IS NULL
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async appendPart(fileId: string, seq: number, data: Uint8Array) {
    await this.sql`
      INSERT INTO job_file_part (file_id, seq, data) VALUES (${fileId}, ${seq}, ${Buffer.from(data)})
    `.catch(normalizePostgresError);
    await this.sql`
      UPDATE job_file SET size = size + ${data.byteLength} WHERE id = ${fileId}
    `.catch(normalizePostgresError);
  }

  async readPart(fileId: string, seq: number) {
    const rows = await this.sql<{ data: Buffer }[]>`
      SELECT data FROM job_file_part WHERE file_id = ${fileId} AND seq = ${seq}
    `.catch(normalizePostgresError);
    const row = rows[0];
    return row === undefined ? null : new Uint8Array(row.data);
  }

  async deleteUnclaimedBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM job_file WHERE run_id IS NULL AND created_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }
}
