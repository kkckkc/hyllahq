import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'migrations');
const at = '2026-01-01T00:00:00.000Z';

describe('145_model_labels migration (SQLite)', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    db.exec('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    const earlier = readdirSync(dir)
      .filter(file => file.endsWith('.sqlite.sql') && file < '145')
      .sort();
    for (const file of earlier) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(
        file.replace('.sqlite.sql', ''),
        at
      );
    }
  });

  afterEach(() => db.close());

  it('guesses the language of the names there are', () => {
    const add = (workspace: string, code: string, fallback: string | null, enabled: 0 | 1) =>
      db
        .prepare(
          `INSERT INTO locale (workspace_id, code, label, fallback_code, enabled, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(workspace, code, code, fallback, enabled, at);
    // English, whatever comes first
    add('a', 'da', null, 1);
    add('a', 'en', 'da', 1);
    // The base language when English is switched off
    add('b', 'en', null, 0);
    add('b', 'nb', 'sv', 1);
    add('b', 'sv', null, 1);
    // One that is switched off when there is nothing else
    add('c', 'fi', null, 0);

    // Only this migration: later ones check foreign keys, which the fixtures do not satisfy
    db.exec(readFileSync(join(dir, '145_model_labels.sqlite.sql'), 'utf8'));

    expect(
      db
        .prepare(
          'SELECT workspace_id, code FROM locale WHERE is_model_language ORDER BY workspace_id'
        )
        .all()
    ).toEqual([
      { workspace_id: 'a', code: 'en' },
      { workspace_id: 'b', code: 'sv' },
      { workspace_id: 'c', code: 'fi' }
    ]);
    expect(() =>
      db.exec("UPDATE locale SET is_model_language = TRUE WHERE workspace_id = 'a'")
    ).toThrow(/UNIQUE/);
  });
});
