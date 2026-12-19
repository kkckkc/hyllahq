import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { GlossaryDatabase, GlossaryTermDb } from './glossaryDatabase';

export class PostgresGlossaryDatabase extends PostgresDatabaseBase implements GlossaryDatabase {
  async listTerms(workspaceId: string, locales?: readonly string[]) {
    const rows = await this.sql<GlossaryTermDb[]>`
      SELECT * FROM glossary_term WHERE workspace_id = ${workspaceId}
        ${locales === undefined ? this.sql`` : this.sql`AND locale IN ${this.sql([...locales])}`}
      ORDER BY lower(term), locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async getTerm(workspaceId: string, id: string) {
    const rows = await this.sql<GlossaryTermDb[]>`
      SELECT * FROM glossary_term WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async insertTerm(term: GlossaryTermDb) {
    await this.sql`
      INSERT INTO glossary_term
        (id, workspace_id, locale, term, translation, created_at, updated_at)
      VALUES (${term.id}, ${term.workspace_id}, ${term.locale}, ${term.term},
        ${term.translation}, ${term.created_at}, ${term.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateTerm(term: GlossaryTermDb) {
    await this.sql`
      UPDATE glossary_term SET locale = ${term.locale}, term = ${term.term},
        translation = ${term.translation}, updated_at = ${term.updated_at}
      WHERE workspace_id = ${term.workspace_id} AND id = ${term.id}
    `.catch(normalizePostgresError);
  }

  async deleteTerm(workspaceId: string, id: string) {
    const result = await this.sql`
      DELETE FROM glossary_term WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteTermsOfLocale(workspaceId: string, locale: string) {
    await this.sql`
      DELETE FROM glossary_term WHERE workspace_id = ${workspaceId} AND locale = ${locale}
    `.catch(normalizePostgresError);
  }
}
