import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { JobFileDb, JobFileKind, JobFilesDatabase } from './jobFilesDatabase';

const mapFile = (row: Record<string, unknown>): JobFileDb => ({
  ...(row as JobFileDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteJobFilesDatabase extends SqliteDatabaseBase implements JobFilesDatabase {
  async createFile(file: JobFileDb) {
    this.run(
      `INSERT INTO job_file (id, workspace_id, run_id, kind, name, content_type, size, created_by,
         created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        file.id,
        file.workspace_id,
        file.run_id,
        file.kind,
        file.name,
        file.content_type,
        file.size,
        file.created_by,
        file.created_at.toISOString()
      ]
    );
  }

  async getFile(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM job_file WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapFile
    );
  }

  async getRunFile(runId: string, kind: JobFileKind) {
    return this.get(
      'SELECT * FROM job_file WHERE run_id = ? AND kind = ? ORDER BY created_at LIMIT 1',
      [runId, kind],
      mapFile
    );
  }

  async attachToRun(id: string, runId: string) {
    return (
      this.run('UPDATE job_file SET run_id = ? WHERE id = ? AND run_id IS NULL', [runId, id])
        .changes === 1
    );
  }

  async appendPart(fileId: string, seq: number, data: Uint8Array) {
    this.run('INSERT INTO job_file_part (file_id, seq, data) VALUES (?, ?, ?)', [
      fileId,
      seq,
      Buffer.from(data)
    ]);
    this.run('UPDATE job_file SET size = size + ? WHERE id = ?', [data.byteLength, fileId]);
  }

  async readPart(fileId: string, seq: number) {
    const row = this.get<{ data: Buffer }>(
      'SELECT data FROM job_file_part WHERE file_id = ? AND seq = ?',
      [fileId, seq]
    );
    return row === null ? null : new Uint8Array(row.data);
  }

  async deleteUnclaimedBefore(before: Date) {
    return this.run('DELETE FROM job_file WHERE run_id IS NULL AND created_at < ?', [
      before.toISOString()
    ]).changes;
  }
}
