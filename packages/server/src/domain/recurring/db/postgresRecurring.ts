import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { RecurringDatabase, RecurringDefinitionDb, RecurringRunDb } from './recurringDatabase';

export class PostgresRecurringDatabase extends PostgresDatabaseBase implements RecurringDatabase {
  async listDefinitions(workspaceId: string, { publicationId }: { publicationId?: string }) {
    const rows = await this.sql<RecurringDefinitionDb[]>`
      SELECT * FROM recurring_definition WHERE workspace_id = ${workspaceId}
        ${publicationId === undefined ? this.sql`` : this.sql`AND publication_id = ${publicationId}`}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  private async definition(id: string, lock: boolean) {
    const rows = await this.sql<RecurringDefinitionDb[]>`
      SELECT * FROM recurring_definition WHERE id = ${id}
      ${lock ? this.sql`FOR UPDATE` : this.sql``}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getDefinition(id: string) {
    return this.definition(id, false);
  }

  async getDefinitionForUpdate(id: string) {
    return this.definition(id, true);
  }

  async createDefinition(definition: RecurringDefinitionDb) {
    await this.sql`
      INSERT INTO recurring_definition ${this.sql(definition)}
    `.catch(normalizePostgresError);
  }

  async updateDefinition(definition: RecurringDefinitionDb) {
    await this.sql`
      UPDATE recurring_definition SET run_unchanged = ${definition.run_unchanged}, owner_id = ${definition.owner_id},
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
    const result = await this.sql`
      DELETE FROM recurring_run WHERE created_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }
}
