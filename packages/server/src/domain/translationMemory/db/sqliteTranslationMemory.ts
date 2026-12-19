import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  MemoryEntryDb,
  MemoryQuery,
  TranslatedValueKey,
  TranslationMemoryDatabase
} from './translationMemoryDatabase';

const COLUMNS = `workspace_id, entity_id, attribute_id, locale, catalog, channel, source_locale,
  source_text, source_normalized, source_length, target_text, origin, updated_at`;

/** The most runs of three characters of a text the index is searched for. */
const MAX_SEARCH_TRIGRAMS = 100;

const toEntry = (row: Record<string, unknown>): MemoryEntryDb => ({
  ...(row as unknown as MemoryEntryDb),
  updated_at: new Date(row['updated_at'] as string)
});

const paramsOf = (entry: MemoryEntryDb) => [
  entry.workspace_id,
  entry.entity_id,
  entry.attribute_id,
  entry.locale,
  entry.catalog,
  entry.channel,
  entry.source_locale,
  entry.source_text,
  entry.source_normalized,
  entry.source_length,
  entry.target_text,
  entry.origin,
  entry.updated_at.toISOString()
];

/**
 * A full text query for entries sharing any run of three characters with the text, taken evenly
 * from a long one; null when the text is too short for the trigram index.
 */
const anyTrigram = (text: string) => {
  const characters = [...text];
  const all = [
    ...new Set(characters.slice(2).map((_, at) => characters.slice(at, at + 3).join('')))
  ];
  const step = Math.max(1, all.length / MAX_SEARCH_TRIGRAMS);
  const picked = [];
  for (let at = 0; at < all.length; at += step) picked.push(all[Math.floor(at)]!);
  return picked.length === 0
    ? null
    : picked.map(trigram => `"${trigram.replaceAll('"', '""')}"`).join(' OR ');
};

export class SqliteTranslationMemoryDatabase
  extends SqliteDatabaseBase
  implements TranslationMemoryDatabase
{
  async remember(entry: MemoryEntryDb) {
    this.run(
      `INSERT INTO translation_memory (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel) DO UPDATE SET
         source_locale = excluded.source_locale, source_text = excluded.source_text,
         source_normalized = excluded.source_normalized, source_length = excluded.source_length,
         target_text = excluded.target_text, origin = excluded.origin,
         updated_at = excluded.updated_at`,
      paramsOf(entry)
    );
  }

  async rememberIfNew(entry: MemoryEntryDb) {
    this.run(
      `INSERT INTO translation_memory (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, attribute_id, locale, catalog, channel) DO NOTHING`,
      paramsOf(entry)
    );
  }

  async candidates(query: MemoryQuery) {
    const pair = [
      query.workspaceId,
      query.locale,
      query.sourceLocale,
      query.minLength,
      query.maxLength
    ];
    const where = `m.workspace_id = ? AND m.locale = ? AND m.source_locale = ?
      AND m.source_length BETWEEN ? AND ?`;
    const identical = this.all(
      `SELECT ${COLUMNS} FROM translation_memory m WHERE ${where} AND m.source_normalized = ?
       ORDER BY m.updated_at DESC LIMIT ?`,
      [...pair, query.text, query.limit],
      toEntry
    );
    const match = anyTrigram(query.text);
    if (match === null) return identical;
    const similar = this.all(
      `SELECT ${COLUMNS.replaceAll(/(\w+)/g, 'm.$1')} FROM translation_memory_text
       JOIN translation_memory m ON m.id = translation_memory_text.rowid
       WHERE translation_memory_text MATCH ? AND ${where} AND m.source_normalized <> ?
       ORDER BY translation_memory_text.rank LIMIT ?`,
      [match, ...pair, query.text, query.limit],
      toEntry
    );
    return [...identical, ...similar];
  }

  async deleteLocale(workspaceId: string, locale: string) {
    this.run(
      'DELETE FROM translation_memory WHERE workspace_id = ? AND (locale = ? OR source_locale = ?)',
      [workspaceId, locale, locale]
    );
  }

  async pendingBackfills() {
    return this.all(
      'SELECT workspace_id FROM translation_memory_backfill ORDER BY workspace_id',
      [],
      row => row['workspace_id'] as string
    );
  }

  async completeBackfill(workspaceId: string) {
    this.run('DELETE FROM translation_memory_backfill WHERE workspace_id = ?', [workspaceId]);
  }

  async listTranslatedValues(workspaceId: string, after: TranslatedValueKey | null, limit: number) {
    const key = 'entity_id, attribute_id, locale, catalog, channel, source';
    return this.all(
      `SELECT ${key} FROM value_candidate
       WHERE workspace_id = ? AND state = 'active' AND source_locale IS NOT NULL
         ${after === null ? '' : `AND (${key}) > (?, ?, ?, ?, ?, ?)`}
       ORDER BY ${key} LIMIT ?`,
      [
        workspaceId,
        ...(after === null
          ? []
          : [
              after.entity_id,
              after.attribute_id,
              after.locale,
              after.catalog,
              after.channel,
              after.source
            ]),
        limit
      ],
      row => row as unknown as TranslatedValueKey
    );
  }
}
