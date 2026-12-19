import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { GlossaryDatabase, GlossaryTermDb } from './glossaryDatabase';

const toTerm = (row: Record<string, unknown>): GlossaryTermDb => ({
  ...(row as unknown as GlossaryTermDb),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

export class SqliteGlossaryDatabase extends SqliteDatabaseBase implements GlossaryDatabase {
  async listTerms(workspaceId: string, locales?: readonly string[]) {
    return this.all(
      `SELECT * FROM glossary_term WHERE workspace_id = ?
       ${locales === undefined ? '' : 'AND locale IN (SELECT value FROM json_each(?))'}
       ORDER BY lower(term), locale`,
      locales === undefined ? [workspaceId] : [workspaceId, JSON.stringify(locales)],
      toTerm
    );
  }

  async getTerm(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM glossary_term WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      toTerm
    );
  }

  async insertTerm(term: GlossaryTermDb) {
    this.run(
      `INSERT INTO glossary_term
         (id, workspace_id, locale, term, translation, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        term.id,
        term.workspace_id,
        term.locale,
        term.term,
        term.translation,
        term.created_at.toISOString(),
        term.updated_at.toISOString()
      ]
    );
  }

  async updateTerm(term: GlossaryTermDb) {
    this.run(
      `UPDATE glossary_term SET locale = ?, term = ?, translation = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        term.locale,
        term.term,
        term.translation,
        term.updated_at.toISOString(),
        term.workspace_id,
        term.id
      ]
    );
  }

  async deleteTerm(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM glossary_term WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes === 1
    );
  }

  async deleteTermsOfLocale(workspaceId: string, locale: string) {
    this.run('DELETE FROM glossary_term WHERE workspace_id = ? AND locale = ?', [
      workspaceId,
      locale
    ]);
  }
}
