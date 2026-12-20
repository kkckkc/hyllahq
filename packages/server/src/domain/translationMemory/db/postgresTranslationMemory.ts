import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  MemoryEntryDb,
  MemoryQuery,
  TranslatedValueKey,
  TranslationMemoryDatabase
} from './translationMemoryDatabase';

export class PostgresTranslationMemoryDatabase
  extends PostgresDatabaseBase
  implements TranslationMemoryDatabase
{
  private insert(entry: MemoryEntryDb) {
    return this.sql`
      INSERT INTO translation_memory (workspace_id, entity_id, attribute_id, locale, catalog, channel,
        source_locale, source_text, source_normalized, source_length, target_text, origin,
        updated_at)
      VALUES (${entry.workspace_id}, ${entry.entity_id}, ${entry.attribute_id}, ${entry.locale},
        ${entry.catalog}, ${entry.channel}, ${entry.source_locale}, ${entry.source_text},
        ${entry.source_normalized}, ${entry.source_length}, ${entry.target_text},
        ${entry.origin}, ${entry.updated_at})
    `;
  }

  async remember(entry: MemoryEntryDb) {
    await this.sql`
      ${this.insert(entry)}
      ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel) DO UPDATE SET
        source_locale = excluded.source_locale, source_text = excluded.source_text,
        source_normalized = excluded.source_normalized, source_length = excluded.source_length,
        target_text = excluded.target_text, origin = excluded.origin,
        updated_at = excluded.updated_at
    `.catch(normalizePostgresError);
  }

  async rememberIfNew(entry: MemoryEntryDb) {
    await this.sql`
      ${this.insert(entry)}
      ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel) DO NOTHING
    `.catch(normalizePostgresError);
  }

  async candidates(query: MemoryQuery) {
    const rows = await this.sql<MemoryEntryDb[]>`
      SELECT * FROM translation_memory
      WHERE workspace_id = ${query.workspaceId} AND locale = ${query.locale}
        AND source_locale = ${query.sourceLocale}
        AND source_length BETWEEN ${query.minLength} AND ${query.maxLength}
        AND (source_normalized = ${query.text} OR source_normalized % ${query.text})
      ORDER BY similarity(source_normalized, ${query.text}) DESC, updated_at DESC
      LIMIT ${query.limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async deleteLocale(workspaceId: string, locale: string) {
    await this.sql`
      DELETE FROM translation_memory
      WHERE workspace_id = ${workspaceId} AND (locale = ${locale} OR source_locale = ${locale})
    `.catch(normalizePostgresError);
  }

  async pendingBackfills() {
    const rows = await this.sql<{ workspace_id: string }[]>`
      SELECT workspace_id FROM translation_memory_backfill ORDER BY workspace_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.workspace_id);
  }

  async completeBackfill(workspaceId: string) {
    await this.sql`
      DELETE FROM translation_memory_backfill WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
  }

  async listTranslatedValues(workspaceId: string, after: TranslatedValueKey | null, limit: number) {
    const from =
      after === null
        ? this.sql``
        : this.sql`AND (entity_id, attribute_id, locale, catalog, channel, source) >
            (${after.entity_id}, ${after.attribute_id}, ${after.locale}, ${after.catalog},
              ${after.channel}, ${after.source})`;
    const rows = await this.sql<TranslatedValueKey[]>`
      SELECT entity_id, attribute_id, locale, catalog, channel, source FROM value_candidate
      WHERE workspace_id = ${workspaceId} AND state = 'active' AND source_locale IS NOT NULL
        ${from}
      ORDER BY entity_id, attribute_id, locale, catalog, channel, source
      LIMIT ${limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }
}
