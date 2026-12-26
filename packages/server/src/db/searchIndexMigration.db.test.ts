import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ValueCandidateDb } from '../domain/values/db/valuesDatabase';
import { searchValuesOf } from '../domain/values/searchValues';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

type Value = {
  entity: string;
  attribute: string;
  value: unknown;
  number?: number;
  locale?: string;
  source?: string;
  state?: string;
};

/** A root with a variant; `erp` lost to the hand edit, and one value is only proposed. */
const values: Value[] = [
  { entity: 'root', attribute: 'name', value: 'Oak chair', locale: 'en' },
  { entity: 'root', attribute: 'name', value: 'Old name', locale: 'en', source: 'erp' },
  { entity: 'root', attribute: 'sizes', value: ['s', 'm'] },
  { entity: 'root', attribute: 'weight', value: { amount: 2, unit: 'kg' }, number: 2000 },
  { entity: 'root', attribute: 'sold', value: true },
  { entity: 'root', attribute: 'price', value: [{ currency: 'EUR', amount: 1 }] },
  { entity: 'root', attribute: 'story', value: 'long '.repeat(100) },
  { entity: 'root', attribute: 'note', value: 'maybe', state: 'proposed' },
  { entity: 'variant', attribute: 'count', value: 3, number: 3 }
];

describe('049_search_index migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '049')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
    // Only the columns the backfill reads matter here
    db.pragma('foreign_keys = OFF');
    for (const [id, parent] of [
      ['root', null],
      ['variant', 'root']
    ]) {
      db.prepare(`INSERT INTO entity (id, workspace_id, entity_type_id, family_id, parent_id,
        status, created_at, updated_at) VALUES (?, 'default', 't', 'f', ?, 'draft', ?, ?)`).run(
        id,
        parent,
        at,
        at
      );
    }
  });

  afterEach(() => db.close());

  it('indexes what the value service would have written', () => {
    const candidates = values.map(
      ({ entity, attribute, value, number, locale, source, state }) => ({
        entity_id: entity,
        attribute_id: attribute,
        locale: locale ?? '',
        channel: '',
        source: source ?? 'ui',
        state: state ?? 'active',
        value,
        number: number ?? null
      })
    );
    const resolved: Record<string, Record<string, Record<string, unknown>>> = {};
    for (const candidate of candidates) {
      db.prepare(`INSERT INTO value_candidate (workspace_id, entity_id, attribute_id, locale,
        channel, source, state, value, number, updated_at)
        VALUES ('default', ?, ?, ?, '', ?, ?, ?, ?, ?)`).run(
        candidate.entity_id,
        candidate.attribute_id,
        candidate.locale,
        candidate.source,
        candidate.state,
        JSON.stringify(candidate.value),
        candidate.number,
        at
      );
      if (candidate.state !== 'active' || candidate.source !== 'ui') continue;
      resolved[candidate.entity_id] ??= {};
      resolved[candidate.entity_id]![candidate.attribute_id] = {
        [`${candidate.locale}|`]: candidate.value
      };
    }
    for (const [entity, projection] of Object.entries(resolved)) {
      db.prepare("INSERT INTO entity_resolved VALUES ('default', ?, ?)").run(
        entity,
        JSON.stringify(projection)
      );
    }

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '049_search_index.sqlite.sql'), 'utf8'));

    const sortKey = (row: object) => JSON.stringify(row);
    const stored = db
      .prepare(`SELECT entity_id, root_id, attribute_id, locale, channel, value_key, text, number
        FROM search_value`)
      .all() as object[];
    const written = ['root', 'variant'].flatMap(entity =>
      searchValuesOf(entity, candidates as unknown as ValueCandidateDb[], () => ({
        sources: ['ui', '*']
      }))
        // A row that only tells there is a value came later, with 131_search_value_presence
        .filter(row => row.value_key !== null || row.text !== null || row.number !== null)
        .map(row => ({ entity_id: entity, root_id: 'root', ...row }))
    );
    expect(stored.map(sortKey).toSorted()).toEqual(
      written
        .map(({ entity_id, root_id, attribute_id, locale, channel, value_key, text, number }) =>
          sortKey({
            entity_id,
            root_id,
            attribute_id,
            locale,
            channel,
            value_key,
            text,
            number
          })
        )
        .toSorted()
    );
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM search_text WHERE search_text MATCH 'oak'").get()
    ).toEqual({ n: 1 });
  });
});
