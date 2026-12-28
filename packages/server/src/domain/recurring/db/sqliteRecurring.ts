import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { RecurringDatabase, RecurringDefinitionDb, RecurringRunDb } from './recurringDatabase';

const mapDefinition = (row: Record<string, unknown>) =>
  ({
    ...row,
    run_unchanged: row['run_unchanged'] === 1,
    created_at: new Date(row['created_at'] as string),
    updated_at: new Date(row['updated_at'] as string)
  }) as RecurringDefinitionDb;

const mapRun = (row: Record<string, unknown>): RecurringRunDb => ({
  ...(row as RecurringRunDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteRecurringDatabase extends SqliteDatabaseBase implements RecurringDatabase {
  async listDefinitions(workspaceId: string, { publicationId }: { publicationId?: string }) {
    return this.all(
      `SELECT * FROM recurring_definition WHERE workspace_id = ?
         ${publicationId === undefined ? '' : 'AND publication_id = ?'}
       ORDER BY created_at, id`,
      publicationId === undefined ? [workspaceId] : [workspaceId, publicationId],
      mapDefinition
    );
  }

  async getDefinition(id: string) {
    return this.get('SELECT * FROM recurring_definition WHERE id = ?', [id], mapDefinition);
  }

  // A transaction has the only connection that writes, so there is nothing to lock
  async getDefinitionForUpdate(id: string) {
    return this.getDefinition(id);
  }

  async createDefinition(definition: RecurringDefinitionDb) {
    this.run(
      `INSERT INTO recurring_definition (id, workspace_id, publication_id, run_unchanged,
         owner_id, pause_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        definition.id,
        definition.workspace_id,
        definition.publication_id,
        definition.run_unchanged ? 1 : 0,
        definition.owner_id,
        definition.pause_reason,
        definition.created_at.toISOString(),
        definition.updated_at.toISOString()
      ]
    );
  }

  async updateDefinition(definition: RecurringDefinitionDb) {
    this.run(
      `UPDATE recurring_definition SET run_unchanged = ?, owner_id = ?, pause_reason = ?,
         updated_at = ? WHERE id = ?`,
      [
        definition.run_unchanged ? 1 : 0,
        definition.owner_id,
        definition.pause_reason,
        definition.updated_at.toISOString(),
        definition.id
      ]
    );
  }

  async deleteDefinition(id: string) {
    this.run('DELETE FROM recurring_definition WHERE id = ?', [id]);
  }

  async createRun(run: RecurringRunDb) {
    return (
      this.run(
        `INSERT INTO recurring_run (id, definition_id, job_run_id, outcome, reason,
           version_number, matched, sent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (job_run_id) DO NOTHING`,
        [
          run.id,
          run.definition_id,
          run.job_run_id,
          run.outcome,
          run.reason,
          run.version_number,
          run.matched,
          run.sent,
          run.created_at.toISOString()
        ]
      ).changes === 1
    );
  }

  async getRunByJob(jobRunId: string) {
    return this.get('SELECT * FROM recurring_run WHERE job_run_id = ?', [jobRunId], mapRun);
  }

  async listRuns(definitionId: string, limit: number, offset: number) {
    const items = this.all(
      `SELECT * FROM recurring_run WHERE definition_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [definitionId, limit, offset],
      mapRun
    );
    const count = this.get<{ total: number }>(
      'SELECT COUNT(*) AS total FROM recurring_run WHERE definition_id = ?',
      [definitionId]
    );
    return { items, total: count?.total ?? 0 };
  }

  async deleteRunsBefore(before: Date) {
    return this.run('DELETE FROM recurring_run WHERE created_at < ?', [before.toISOString()])
      .changes;
  }
}
