import { readReleaseSelection } from '../../filters/storedFilters';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { RecurringDatabase, RecurringDefinitionDb, RecurringRunDb } from './recurringDatabase';

const selectionOf = (stored: string | null) =>
  stored === null ? null : readReleaseSelection(JSON.parse(stored));

const mapDefinition = (row: Record<string, unknown>) =>
  ({
    ...row,
    selection: selectionOf(row['selection'] as string | null),
    targets: JSON.parse((row['targets'] as string | null) ?? 'null'),
    run_unchanged: row['run_unchanged'] === 1,
    created_at: new Date(row['created_at'] as string),
    updated_at: new Date(row['updated_at'] as string)
  }) as RecurringDefinitionDb;

const mapRun = (row: Record<string, unknown>): RecurringRunDb => ({
  ...(row as RecurringRunDb),
  created_at: new Date(row['created_at'] as string)
});

const json = (value: unknown) => (value === null ? null : JSON.stringify(value));

export class SqliteRecurringDatabase extends SqliteDatabaseBase implements RecurringDatabase {
  async listDefinitions(
    workspaceId: string,
    { channel, publicationId }: { channel?: string; publicationId?: string }
  ) {
    return this.all(
      `SELECT * FROM recurring_definition WHERE workspace_id = ?
         ${channel === undefined ? '' : 'AND channel_code = ?'}
         ${publicationId === undefined ? '' : 'AND publication_id = ?'}
       ORDER BY created_at, id`,
      [workspaceId, channel, publicationId].filter(value => value !== undefined),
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
      `INSERT INTO recurring_definition (id, workspace_id, channel_code, name, locale, selection,
         targets, publication_id, run_unchanged, owner_id, pause_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        definition.id,
        definition.workspace_id,
        definition.channel_code,
        definition.name,
        definition.locale,
        json(definition.selection),
        json(definition.targets),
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
      `UPDATE recurring_definition SET name = ?, locale = ?, selection = ?, targets = ?,
         run_unchanged = ?, owner_id = ?, pause_reason = ?, updated_at = ? WHERE id = ?`,
      [
        definition.name,
        definition.locale,
        json(definition.selection),
        json(definition.targets),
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
        `INSERT INTO recurring_run (id, definition_id, job_run_id, outcome, reason, release_id,
           version_number, matched, sent, held_back, content_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (job_run_id) DO NOTHING`,
        [
          run.id,
          run.definition_id,
          run.job_run_id,
          run.outcome,
          run.reason,
          run.release_id,
          run.version_number,
          run.matched,
          run.sent,
          run.held_back,
          run.content_hash,
          run.created_at.toISOString()
        ]
      ).changes === 1
    );
  }

  async getRunByJob(jobRunId: string) {
    return this.get('SELECT * FROM recurring_run WHERE job_run_id = ?', [jobRunId], mapRun);
  }

  async getRunByRelease(releaseId: string) {
    return this.get('SELECT * FROM recurring_run WHERE release_id = ?', [releaseId], mapRun);
  }

  async latestRelease(definitionId: string, published = false) {
    return this.get(
      `SELECT r.* FROM recurring_run r JOIN channel_release c ON c.id = r.release_id
       WHERE r.definition_id = ? ${published ? 'AND c.published_at IS NOT NULL' : ''}
       ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
      [definitionId],
      mapRun
    );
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
    const newest = (published: string) => `SELECT n.id FROM recurring_run n
      JOIN channel_release c ON c.id = n.release_id
      WHERE n.definition_id = recurring_run.definition_id ${published}
      ORDER BY n.created_at DESC, n.id DESC LIMIT 1`;
    return this.run(
      `DELETE FROM recurring_run WHERE created_at < ?
         AND id NOT IN (${newest('')})
         AND id NOT IN (${newest('AND c.published_at IS NOT NULL')})`,
      [before.toISOString()]
    ).changes;
  }
}
