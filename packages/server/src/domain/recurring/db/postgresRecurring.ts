import { readReleaseSelection } from '../../filters/storedFilters';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { RecurringDatabase, RecurringDefinitionDb, RecurringRunDb } from './recurringDatabase';

type DefinitionRow = Omit<RecurringDefinitionDb, 'selection' | 'targets'> & {
  selection: string | null;
  targets: string | null;
};

const selectionOf = (stored: string | null) =>
  stored === null ? null : readReleaseSelection(JSON.parse(stored));

const mapDefinition = (row: DefinitionRow) =>
  ({
    ...row,
    selection: selectionOf(row.selection),
    targets: JSON.parse(row.targets ?? 'null')
  }) as RecurringDefinitionDb;

const json = (value: unknown) => (value === null ? null : JSON.stringify(value));

export class PostgresRecurringDatabase extends PostgresDatabaseBase implements RecurringDatabase {
  async listDefinitions(
    workspaceId: string,
    { channel, publicationId }: { channel?: string; publicationId?: string }
  ) {
    const rows = await this.sql<DefinitionRow[]>`
      SELECT * FROM recurring_definition WHERE workspace_id = ${workspaceId}
        ${channel === undefined ? this.sql`` : this.sql`AND channel_code = ${channel}`}
        ${publicationId === undefined ? this.sql`` : this.sql`AND publication_id = ${publicationId}`}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapDefinition);
  }

  private async definition(id: string, lock: boolean) {
    const rows = await this.sql<DefinitionRow[]>`
      SELECT * FROM recurring_definition WHERE id = ${id}
      ${lock ? this.sql`FOR UPDATE` : this.sql``}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapDefinition(rows[0]);
  }

  async getDefinition(id: string) {
    return this.definition(id, false);
  }

  async getDefinitionForUpdate(id: string) {
    return this.definition(id, true);
  }

  async createDefinition(definition: RecurringDefinitionDb) {
    await this.sql`
      INSERT INTO recurring_definition (id, workspace_id, channel_code, name, locale, selection,
        targets, publication_id, run_unchanged, owner_id, pause_reason, created_at, updated_at)
      VALUES (${definition.id}, ${definition.workspace_id}, ${definition.channel_code},
        ${definition.name}, ${definition.locale}, ${json(definition.selection)},
        ${json(definition.targets)}, ${definition.publication_id}, ${definition.run_unchanged},
        ${definition.owner_id}, ${definition.pause_reason}, ${definition.created_at},
        ${definition.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateDefinition(definition: RecurringDefinitionDb) {
    await this.sql`
      UPDATE recurring_definition SET name = ${definition.name}, locale = ${definition.locale},
        selection = ${json(definition.selection)}, targets = ${json(definition.targets)},
        run_unchanged = ${definition.run_unchanged}, owner_id = ${definition.owner_id},
        pause_reason = ${definition.pause_reason}, updated_at = ${definition.updated_at}
      WHERE id = ${definition.id}
    `.catch(normalizePostgresError);
  }

  async deleteDefinition(id: string) {
    await this.sql`DELETE FROM recurring_definition WHERE id = ${id}`.catch(normalizePostgresError);
  }

  async createRun(run: RecurringRunDb) {
    const result = await this.sql`
      INSERT INTO recurring_run ${this.sql(run)} ON CONFLICT (job_run_id) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getRunByJob(jobRunId: string) {
    const rows = await this.sql<RecurringRunDb[]>`
      SELECT * FROM recurring_run WHERE job_run_id = ${jobRunId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunByRelease(releaseId: string) {
    const rows = await this.sql<RecurringRunDb[]>`
      SELECT * FROM recurring_run WHERE release_id = ${releaseId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async latestRelease(definitionId: string, published = false) {
    const rows = await this.sql<RecurringRunDb[]>`
      SELECT r.* FROM recurring_run r JOIN channel_release c ON c.id = r.release_id
      WHERE r.definition_id = ${definitionId}
        ${published ? this.sql`AND c.published_at IS NOT NULL` : this.sql``}
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listRuns(definitionId: string, limit: number, offset: number) {
    const items = await this.sql<RecurringRunDb[]>`
      SELECT * FROM recurring_run WHERE definition_id = ${definitionId}
      ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    const [count] = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM recurring_run WHERE definition_id = ${definitionId}
    `.catch(normalizePostgresError);
    return { items: [...items], total: count?.total ?? 0 };
  }

  async deleteRunsBefore(before: Date) {
    const newest = (published: boolean) => this.sql`
      SELECT n.id FROM recurring_run n JOIN channel_release c ON c.id = n.release_id
      WHERE n.definition_id = recurring_run.definition_id
        ${published ? this.sql`AND c.published_at IS NOT NULL` : this.sql``}
      ORDER BY n.created_at DESC, n.id DESC LIMIT 1`;
    const result = await this.sql`
      DELETE FROM recurring_run WHERE created_at < ${before}
        AND id NOT IN (${newest(false)}) AND id NOT IN (${newest(true)})
    `.catch(normalizePostgresError);
    return result.count;
  }
}
